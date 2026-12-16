'use strict'

const debug = require('debug')('adonisjs:queue:rabbitmq')
const { withTimeout, uniqueId, toError } = require('../helpers')

const loadRabbit = function () {
  try {
    return require('rabbit-queue').Rabbit
  } catch (error) {
    if (error && error.code === 'MODULE_NOT_FOUND') {
      throw new Error('@@adonisjs/Queue: the "rabbitmq" driver requires the "rabbit-queue" package. Run: npm i rabbit-queue')
    }

    throw error
  }
}

const decode = function (msg) {
  if (!msg || !msg.content) {
    return msg
  }

  const content = Buffer.isBuffer(msg.content) ? msg.content.toString() : msg.content
  return typeof content === 'string' ? JSON.parse(content) : content
}

/**
 * RabbitMQ queue driver (powered by rabbit-queue)
 *
 * RabbitMQ has no native notion of job retries, back-off or time-outs,
 * so these are implemented here: a failed message is acked and
 * re-published with one retry less (after the back-off delay).
 *
 * @class RabbitMQDriver
 */
class RabbitMQDriver {
  /**
   * @param {String} name - name of the queue (e.g. 'high')
   * @param {Object} config - `queue.rabbitmq.<name>` config block
   * @param {Object} [options]
   * @param {String} [options.url] - `queue.rabbitmq.url`
   * @param {Function} [options.Rabbit] - rabbit-queue `Rabbit` class (injectable for tests)
   * @param {Object} [options.logger]
   */
  constructor (name, config, options) {
    config = config || {}
    options = options || {}

    const Rabbit = options.Rabbit || loadRabbit()

    this.name = name
    this.driver = 'rabbitmq'
    this.url = options.url || config.url || 'amqp://localhost'
    this.isWorker = config.isWorker !== false
    this.durable = config.durable !== false
    this.scheduledPublish = config.scheduledPublish === true
    this.logger = options.logger || null

    this._queue = null
    this._processing = false
    this._timers = new Set()
    this._closed = false

    this.rabbit = new Rabbit(this.url, {
      prefetch: typeof config.prefetch === 'number' ? config.prefetch : 1,
      replyPattern: config.replyPattern === true,
      scheduledPublish: this.scheduledPublish,
      prefix: config.prefix || '',
      socketOptions: config.socketOptions || {}
    })

    this.rabbit.on('connected', () => {
      // @INFO: also called on every re-connection (rabbit-queue re-subscribes queues by itself)
      this._log('info', `@@adonisjs/Queue: [RabbitMQ] Queue [${name}] now ready`)
    })

    this.rabbit.on('disconnected', (err) => {
      this._log('error', `@@adonisjs/Queue: [RabbitMQ] Queue [${name}] disconnected: ${err && err.message}`)
    })

    // @HINT: rabbit-queue reports through its own logger, an 'error' listener avoids crashes
    this.rabbit.on('error', (err) => {
      this._log('error', `@@adonisjs/Queue: [RabbitMQ] Queue [${name}] error: ${err && err.message}`)
    })
  }

  _log (level, message) {
    if (this.logger && typeof this.logger[level] === 'function') {
      this.logger[level](message)
      return
    }

    debug(message)
  }

  ready () {
    return Promise.resolve(this.rabbit.connected).then(() => this._ensureQueue())
  }

  /**
   * Asserts the queue exists, so that publishing never goes to a
   * non-existing queue (RabbitMQ silently drops such messages)
   */
  _ensureQueue (handler) {
    if (!this._queue || handler) {
      const options = { durable: this.durable }
      this._queue = handler
        ? this.rabbit.createQueue(this.name, options, handler)
        : this.rabbit.createQueue(this.name, options)
    }

    return this._queue
  }

  /**
   * Starts consuming jobs (once per queue)
   *
   * @param {{ prepare: Function, run: Function, hook: Function }} worker
   *
   * @return {Boolean}
   */
  process (worker) {
    if (!this.isWorker || this._processing) {
      return false
    }

    this._processing = true

    const subscribed = this._ensureQueue((msg, ack) => {
      this._onMessage(worker, msg, ack).catch((error) => {
        this._log('error', `@@adonisjs/Queue: [RabbitMQ] Queue [${this.name}] failed to process message: ${error.message}`)
      })
    })

    subscribed.catch((error) => {
      this._log('error', `@@adonisjs/Queue: [RabbitMQ] Queue [${this.name}] cannot consume: ${error && error.message}`)
    })

    return true
  }

  async _onMessage (worker, msg, ack) {
    let envelope

    try {
      envelope = decode(msg)
    } catch (error) {
      // @HINT: a message that is not JSON can never be processed, drop it
      this._log('error', `@@adonisjs/Queue: [RabbitMQ] Queue [${this.name}] dropped an undecodable message: ${error.message}`)
      ack()
      return
    }

    envelope = envelope || {}

    const options = envelope.options || {}
    const progress = { job: null }
    const link = {
      id: envelope.id,
      data: envelope.data || {},
      queueName: this.name,
      attempt: envelope.attempt || 1,
      options: options,
      message: msg,
      reportProgress (value) {
        link.progress = value
        worker.hook(progress.job, 'progress', value)
        return Promise.resolve(value)
      }
    }

    let job = null

    try {
      job = worker.prepare(envelope, link, this)
      progress.job = job

      const result = await withTimeout(
        worker.run(job, link),
        options.timeout,
        `Job ${envelope.id} timed out (${options.timeout} ms)`
      )

      worker.hook(job, 'succeeded', result)
    } catch (error) {
      const retries = options.retries || 0

      if (retries > 0) {
        const next = Object.assign({}, envelope, {
          attempt: (envelope.attempt || 1) + 1,
          options: Object.assign({}, options, { retries: retries - 1 })
        })

        worker.hook(job, 'retrying', toError(error))

        try {
          await this._publish(next, options.backoff || 0)
        } catch (publishError) {
          this._log('error', `@@adonisjs/Queue: [RabbitMQ] could not re-queue job ${envelope.id}: ${publishError.message}`)
        }
      } else if (job) {
        worker.hook(job, 'failed', toError(error))
      } else {
        this._log('error', `@@adonisjs/Queue: [RabbitMQ] Queue [${this.name}] job ${envelope.id} failed: ${error && error.message}`)
      }
    } finally {
      ack()
    }
  }

  async _publish (message, delay) {
    await this._ensureQueue()

    const properties = { correlationId: String(message.id), contentType: 'application/json' }

    if (delay > 0) {
      if (this.scheduledPublish) {
        return this.rabbit.publishWithDelay(this.name, message, Object.assign({ expiration: String(delay) }, properties))
      }

      // @SMELL: without `scheduledPublish` the delay is kept in memory (lost if this process exits).
      //         Enable `scheduledPublish` in config/queue.js for durable delays.
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this._timers.delete(timer)

          if (this._closed) {
            resolve()
            return
          }

          this.rabbit.publish(this.name, message, properties).then(resolve, (error) => {
            this._log('error', `@@adonisjs/Queue: [RabbitMQ] delayed publish of job ${message.id} failed: ${error.message}`)
            resolve()
          })
        }, delay)

        this._timers.add(timer)
        resolve()
      })
    }

    return this.rabbit.publish(this.name, message, properties)
  }

  /**
   * @param {{ name: String, data: Object }} envelope
   * @param {{ timeout: Number, retries: Number, backoff: Number, delayUntil: Number }} options
   *
   * @return {Promise<{ id: String }>}
   */
  async dispatch (envelope, options) {
    const id = uniqueId()
    const message = {
      id: id,
      name: envelope.name,
      data: envelope.data,
      attempt: 1,
      options: {
        timeout: options.timeout,
        retries: options.retries,
        backoff: options.backoff
      }
    }

    const delay = options.delayUntil > 0 ? Math.max(0, options.delayUntil - Date.now()) : 0

    await this._publish(message, delay)

    return { id: id }
  }

  removeJob () {
    // @INFO: RabbitMQ cannot remove a single (already published) message
    return Promise.resolve(false)
  }

  async checkHealth () {
    await this.ready()

    const channel = this.rabbit.publishChannel || this.rabbit.consumeChannel
    const queueName = typeof this.rabbit.updateName === 'function' ? this.rabbit.updateName(this.name) : this.name

    if (channel && typeof channel.checkQueue === 'function') {
      const info = await channel.checkQueue(queueName)
      return { waiting: info.messageCount, consumers: info.consumerCount }
    }

    return { waiting: null, consumers: null }
  }

  async close () {
    this._closed = true
    this._timers.forEach((timer) => clearTimeout(timer))
    this._timers.clear()

    return this.rabbit.close()
  }

  /**
   * @CHECK: this DELETES the queue (and its messages) from the broker
   */
  async destroy () {
    await this.rabbit.destroyQueue(this.name)
    return this.close()
  }
}

RabbitMQDriver.decode = decode

module.exports = RabbitMQDriver
