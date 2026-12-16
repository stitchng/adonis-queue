'use strict'

const debug = require('debug')('adonisjs:queue')
const Job = require('../Job/index.js')
const { normalizeJobOptions, runHandle, invokeHook } = require('./helpers')

const DEFAULT_QUEUE = 'high'

const isJob = function (job) {
  return !!job &&
    typeof job === 'object' &&
    typeof job.handle === 'function' &&
    typeof job.makeArg === 'function' &&
    typeof job.setQueueTarget === 'function' &&
    typeof job.constructor === 'function'
}

/**
 * The object returned by `Queue.select(name)`. It is bound to the
 * selected queue, so concurrent requests can never "steal" each
 * other's selection (the selection used to be kept as shared state on
 * the singleton).
 */
class QueueSelection {
  constructor (queue, name, driver) {
    this.queue = queue
    this.name = name
    this.driver = driver
  }

  dispatch (job) {
    return this.andDispatch(job)
  }

  andDispatch (job) {
    return this.queue._dispatch(job, this.name, this.driver)
  }

  getHealthStatus () {
    return this.queue.connection(this.name, this.driver).checkHealth()
  }

  ready () {
    return this.queue.connection(this.name, this.driver).ready()
  }
}

class Queue {
  /**
   * @param {Manager} qManager
   * @param {Config} Config
   * @param {Object} [options]
   * @param {Function} [options.resolver] - resolves a job class from its name (e.g. via the ioc container)
   * @param {Object} [options.logger]
   */
  constructor (qManager, Config, options) {
    options = options || {}

    this.manager = qManager
    this.Config = Config
    this.logger = options.logger || null
    this.resolver = typeof options.resolver === 'function' ? options.resolver : null

    this._queuesPool = {}
    this._jobs = new Map()

    // @NOTE: issue #12 - this class used to register itself as THE `HttpException` handler of the
    //        app and call `destroy()` on all queues whenever any http exception (e.g. a 404) was
    //        handled. `destroy()` deletes every job from redis, and the app's own error handling
    //        was hijacked too. Shutting down is now explicit: see `closeAll()`.
  }

  getSetDriver () {
    return this.Config.get('queue.driver') || 'redis'
  }

  getDriverUrl (driver) {
    return this.Config.get(`queue.${driver || this.getSetDriver()}.url`)
  }

  getByName (name, driver) {
    return this.Config.get(`queue.${driver || this.getSetDriver()}.${name}`)
  }

  /**
   * Makes job classes known to the worker (needed only when the worker
   * cannot resolve them by itself from `App/Jobs/<ClassName>`)
   *
   * @param {...Function} jobClasses
   *
   * @return {Queue}
   */
  register () {
    Array.prototype.slice.call(arguments).forEach((JobClass) => {
      if (Array.isArray(JobClass)) {
        return this.register.apply(this, JobClass)
      }

      if (typeof JobClass !== 'function') {
        throw new TypeError('@@adonisjs/Queue: only job classes can be registered')
      }

      this._jobs.set(this._jobKey(JobClass), JobClass)
    })

    return this
  }

  _jobKey (JobClass) {
    return JobClass.jobName || JobClass.name
  }

  /**
   * Returns (creating it, if needed) the driver instance for a queue.
   * One driver instance (connection) exists per queue for the lifetime
   * of the app, and it starts processing jobs as soon as it is created.
   *
   * @param {String} [name]
   * @param {String} [driver]
   *
   * @return {Object}
   */
  connection (name, driver) {
    name = name || DEFAULT_QUEUE
    driver = driver || this.getSetDriver()

    const key = `${driver}:${name}`
    let connection = this._queuesPool[key]

    if (!connection) {
      const config = this.getByName(name, driver)

      if (!config || typeof config !== 'object') {
        throw new Error(`@@adonisjs/Queue: no config found for queue "${name}" at "queue.${driver}.${name}" (config/queue.js)`)
      }

      connection = this.manager.makeDriverInstance(driver, (DriverClass) => {
        return new DriverClass(name, config, {
          url: this.getDriverUrl(driver),
          logger: this.logger
        })
      })

      this._queuesPool[key] = connection

      // @NOTE: issue #11 & #12 - the worker is started exactly once per queue (not on every dispatch)
      //        and a dedicated worker process that never dispatches also processes jobs
      if (typeof connection.process === 'function') {
        connection.process(this._makeWorker())
      }
    }

    return connection
  }

  select (name, driver) {
    name = name || DEFAULT_QUEUE
    driver = driver || this.getSetDriver()

    this.connection(name, driver)
    return new QueueSelection(this, name, driver)
  }

  /**
   * Opens (and starts processing) the given queues. Handy in a
   * dedicated worker process: `await use('Queue').listen()`
   *
   * @param {Array<String>} [names] - defaults to all queues in config
   *
   * @return {Promise}
   */
  listen (names) {
    const driver = this.getSetDriver()

    if (!names || !names.length) {
      const config = this.Config.get(`queue.${driver}`) || {}
      names = Object.keys(config).filter((key) => key !== 'url' && config[key] && typeof config[key] === 'object')
    }

    return Promise.all(names.map((name) => this.select(name, driver).ready()))
  }

  dispatch (job) {
    return this.andDispatch(job)
  }

  andDispatch (job) {
    return this._dispatch(job, null, null)
  }

  async _dispatch (job, name, driver) {
    if (!isJob(job)) {
      throw new TypeError('@@adonisjs/Queue: [argument] instance not of type [#Job]')
    }

    // @INFO: an explicit `select(name)` takes precedence over the queue getter of the job
    name = name || job.queue || DEFAULT_QUEUE

    const connection = this.connection(name, driver)
    const JobClass = job.constructor
    const jobName = this._jobKey(JobClass)

    if (!this._jobs.has(jobName)) {
      this._jobs.set(jobName, JobClass)
    }

    const envelope = {
      name: jobName,
      data: job.makeArg(job)
    }

    const { id } = await connection.dispatch(envelope, normalizeJobOptions(job))

    job.id = id
    job.setQueueTarget(connection)

    return job
  }

  _resolveJobClass (name) {
    if (this._jobs.has(name)) {
      return this._jobs.get(name)
    }

    if (this.resolver) {
      const JobClass = this.resolver(name)

      if (typeof JobClass === 'function') {
        this._jobs.set(name, JobClass)
        return JobClass
      }
    }

    return null
  }

  /**
   * Re-creates a job instance from its payload, so that a job can be
   * processed by any worker (process), not only by the one that
   * dispatched it.
   */
  _rehydrate (envelope) {
    if (!envelope || typeof envelope.name !== 'string') {
      throw new Error('@@adonisjs/Queue: invalid job payload (was it dispatched by an older version of adonisjs-queue?)')
    }

    const JobClass = this._resolveJobClass(envelope.name)

    if (!JobClass) {
      throw new Error(`@@adonisjs/Queue: unknown job "${envelope.name}" - make sure it lives at "App/Jobs/${envelope.name}" or register it with Queue.register(...)`)
    }

    const data = envelope.data || {}
    const args = Job.getConstructorArgs(JobClass).map((arg) => data[arg])

    return new JobClass(...args)
  }

  _makeWorker () {
    return {
      prepare: (envelope, link, connection) => {
        const job = this._rehydrate(envelope)

        if (typeof job.makeArg === 'function') {
          job.makeArg(job)
        }

        job.id = link.id
        if (typeof job.setQueueTarget === 'function') {
          job.setQueueTarget(connection)
        }

        return job
      },
      run: (job, link) => runHandle(job, link),
      hook: invokeHook
    }
  }

  async getHealthStatus (name) {
    return this.connection(name).checkHealth()
  }

  /**
   * Gracefully closes all queues (waits for active jobs). Call it on
   * shutdown, e.g. `process.on('SIGTERM', () => use('Queue').closeAll())`
   *
   * @param {Number} [timeout] - in ms
   *
   * @return {Promise}
   */
  async closeAll (timeout) {
    const keys = Object.keys(this._queuesPool)

    for (const key of keys) {
      const connection = this._queuesPool[key]
      delete this._queuesPool[key]

      try {
        await connection.close(timeout || 30000)
      } catch (error) {
        debug('failed to close queue %s: %s', key, error.message)
      }
    }
  }

  /**
   * @CHECK: deletes ALL the jobs of every opened queue from the backend
   */
  async destroyAll () {
    const keys = Object.keys(this._queuesPool)

    for (const key of keys) {
      const connection = this._queuesPool[key]
      delete this._queuesPool[key]
      await connection.destroy()
    }
  }

  async close (queue) {
    if (!queue) {
      throw new Error('@@adonisjs/Queue: no Queue provided/available (from pool) for operation')
    }

    return queue.close()
  }

  async destroy (queue) {
    if (!queue) {
      throw new Error('@@adonisjs/Queue: no Queue provided/available (from pool) for operation')
    }

    return queue.destroy()
  }
}

Queue.QueueSelection = QueueSelection

module.exports = Queue
