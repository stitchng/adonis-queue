'use strict'

const test = require('japa')
const { Config } = require('@adonisjs/sink')
const Manager = require('../src/Queue/Manager.js')
const Queue = require('../src/Queue/index.js')
const RedisDriver = require('../src/Queue/Drivers/Redis.js')
const redisServer = require('./setup/redis-server.js')
const tracker = require('./setup/tracker.js')
const ProcessBackup = require('./setup/Jobs/ProcessBackup.js')
const SendEmail = require('./setup/Jobs/SendEmail.js')
const FlakyJob = require('./setup/Jobs/FlakyJob.js')
const CallbackJob = require('./setup/Jobs/CallbackJob.js')
const SlowJob = require('./setup/Jobs/SlowJob.js')

const redisTest = redisServer.available ? test : test.skip

let server = null
let prefixCounter = 0

const queueConfig = function (prefix, overrides) {
  return Object.assign({
    prefix: prefix,
    stallInterval: 5000,
    nearTermWindow: 1200000,
    delayedDebounce: 50,
    redis: { host: server.host, port: server.port, db: 0 },
    isWorker: true,
    getEvents: true,
    sendEvents: true,
    storeJobs: true,
    ensureScripts: true,
    maxConcurrencyJobs: 2,
    activateDelayedJobs: true,
    removeOnSuccess: true,
    removeOnFailure: false,
    redisScanCount: 100
  }, overrides || {})
}

// @INFO: every test gets fresh key prefixes, so tests never see each other's jobs
const makeQueue = function (overrides, prefixes) {
  prefixes = prefixes || { high: `t${++prefixCounter}h-`, low: `t${prefixCounter}l-` }

  const config = new Config()
  config.set('queue.driver', 'redis')
  config.set('queue.redis', {
    url: '_',
    high: queueConfig(prefixes.high, overrides),
    low: queueConfig(prefixes.low, overrides)
  })

  const queue = new Queue(new Manager({ redis: RedisDriver }), config)
  queue.prefixes = prefixes
  return queue
}

const opened = []
const track = function (queue) {
  opened.push(queue)
  return queue
}

test.group('Redis driver - integration (bee-queue + real redis-server)', (group) => {
  group.before(async () => {
    if (redisServer.available) {
      server = await redisServer.start()
    }
  })

  group.beforeEach(() => {
    tracker.reset()
  })

  group.afterEach(async () => {
    while (opened.length) {
      await opened.pop().closeAll(2000)
    }
  })

  group.after(() => {
    if (server) {
      server.stop()
    }
  })

  redisTest('issue #12: dispatched jobs are actually handled', async (assert) => {
    const queue = track(makeQueue())

    const job = await queue.dispatch(new ProcessBackup('daily', 'a'))
    const [done] = await tracker.waitFor((e) => e.event === 'succeeded' && e.tag === 'a')

    assert.equal(done.payload, 'backup:daily')
    assert.equal(done.id, job.id, 'hook runs with the redis-generated id')
  }).timeout(10000)

  redisTest('issue #12: a new Queue instance (restart / new request) does not collide with stored job ids', async (assert) => {
    const prefixes = { high: 'restart-h-', low: 'restart-l-' }

    // 1st "boot": a failed job stays stored in redis (removeOnFailure: false)
    const first = makeQueue({}, prefixes)
    await first.dispatch(new FlakyJob(99, 'old', 0))
    await tracker.waitFor((e) => e.event === 'failed' && e.tag === 'old')
    await first.closeAll(2000)

    // 2nd "boot": the old counter restarted at 1 and the new job was silently dropped
    const second = track(makeQueue({}, prefixes))
    const job = await second.dispatch(new FlakyJob(0, 'new', 0))

    await tracker.waitFor((e) => e.event === 'succeeded' && e.tag === 'new')
    assert.notEqual(job.id, '1')
  }).timeout(10000)

  redisTest('issue #12: creating more Queue instances (one per request, as before) keeps the queued data', async (assert) => {
    const prefixes = { high: 'keep-h-', low: 'keep-l-' }
    const queue = track(makeQueue({ isWorker: false }, prefixes))

    await queue.dispatch(new SendEmail('a@b.c', 'f', 's', 'b', 'kept'))

    // @NOTE: the old per-request instances registered an `HttpException` handler that destroyed the queues
    const perRequest = track(makeQueue({ isWorker: false }, prefixes))
    await perRequest.select('high').ready()
    assert.isUndefined(perRequest.Exception)

    const health = await queue.getHealthStatus('high')
    assert.equal(health.waiting, 1, 'the job is still in redis')

    const worker = track(makeQueue({}, prefixes))
    worker.register(SendEmail)
    await worker.listen(['high'])
    await tracker.waitFor((e) => e.event === 'succeeded' && e.tag === 'kept')
  }).timeout(10000)

  redisTest('issue #11: multiple job classes on the same queue (no "Cannot call Queue#process twice")', async (assert) => {
    const queue = track(makeQueue())

    await Promise.all([
      queue.select('high').andDispatch(new SendEmail('approve@x.y', 'f', 'approve', 'b', 'approve')),
      queue.select('high').andDispatch(new SendEmail('reject@x.y', 'f', 'reject', 'b', 'reject')),
      queue.select('high').andDispatch(new ProcessBackup('log', 'history')),
      queue.select('high').andDispatch(new CallbackJob(false, 'cb'))
    ])

    for (const tag of ['approve', 'reject', 'history', 'cb']) {
      await tracker.waitFor((e) => e.event === 'succeeded' && e.tag === tag)
    }

    const approve = tracker.filter((e) => e.event === 'succeeded' && e.tag === 'approve')[0]
    assert.deepEqual(approve.payload, { sentTo: 'approve@x.y' }, 'each job got its own data')
  }).timeout(10000)

  redisTest('issue #9: a job slower than "timeOut" ms (but within seconds) succeeds once, without retry', async (assert) => {
    const queue = track(makeQueue())

    await queue.dispatch(new SendEmail('user@x.y', 'support@x.y', 'WELCOME', 'emails.welcome', 'mail'))
    await tracker.waitFor((e) => e.event === 'succeeded' && e.tag === 'mail')
    await tracker.sleep(200)

    const events = tracker.filter((e) => e.tag === 'mail').map((e) => e.event)
    assert.deepEqual(events, ['progress', 'handle', 'progress', 'succeeded'])
  }).timeout(10000)

  redisTest('issue #9: retryCount 0 means a single attempt and one failed() call', async (assert) => {
    const queue = track(makeQueue())

    await queue.dispatch(new FlakyJob(5, 'no-retry', 0))
    await tracker.waitFor((e) => e.event === 'failed' && e.tag === 'no-retry')
    await tracker.sleep(300)

    const events = tracker.filter((e) => e.tag === 'no-retry').map((e) => e.event)
    assert.deepEqual(events, ['handle', 'failed'])
  }).timeout(10000)

  redisTest('retries: retrying() per failed attempt, failed() only after the last one, succeeded() when it recovers', async (assert) => {
    const queue = track(makeQueue())

    await queue.dispatch(new FlakyJob(2, 'recovers', 3))
    await queue.dispatch(new FlakyJob(10, 'gives-up', 2))

    await tracker.waitFor((e) => e.event === 'succeeded' && e.tag === 'recovers')
    await tracker.waitFor((e) => e.event === 'failed' && e.tag === 'gives-up')
    await tracker.sleep(300)

    assert.deepEqual(
      tracker.filter((e) => e.tag === 'recovers').map((e) => e.event),
      ['handle', 'retrying', 'handle', 'retrying', 'handle', 'succeeded']
    )
    assert.deepEqual(
      tracker.filter((e) => e.tag === 'gives-up').map((e) => e.event),
      ['handle', 'retrying', 'handle', 'retrying', 'handle', 'failed']
    )
  }).timeout(15000)

  redisTest('timeOut (seconds) fails jobs that run too long', async (assert) => {
    const queue = track(makeQueue())

    await queue.dispatch(new SlowJob(1000, 'too-slow'))
    const [failed] = await tracker.waitFor((e) => e.event === 'failed' && e.tag === 'too-slow')

    assert.match(failed.payload, /timed out \(200 ms\)/)
  }).timeout(10000)

  redisTest('callback style handlers settle through done()', async (assert) => {
    const queue = track(makeQueue())

    await queue.dispatch(new CallbackJob(false, 'cb-ok'))
    await queue.dispatch(new CallbackJob(true, 'cb-ko'))

    const [ok] = await tracker.waitFor((e) => e.event === 'succeeded' && e.tag === 'cb-ok')
    const [ko] = await tracker.waitFor((e) => e.event === 'failed' && e.tag === 'cb-ko')

    assert.equal(ok.payload, 'callback result')
    assert.equal(ko.payload, 'callback failure')
  }).timeout(10000)

  redisTest('delayUntil (seconds) delays the job', async (assert) => {
    const queue = track(makeQueue())
    const job = new ProcessBackup('later', 'delayed')
    job.delayUntil = 0.6

    const started = Date.now()
    await queue.dispatch(job)
    await tracker.waitFor((e) => e.event === 'succeeded' && e.tag === 'delayed')

    assert.isAtLeast(Date.now() - started, 550)
  }).timeout(10000)

  redisTest('a producer-only process + a separate worker process (job class resolved by name)', async (assert) => {
    const prefixes = { high: 'split-h-', low: 'split-l-' }
    const producer = track(makeQueue({ isWorker: false }, prefixes))

    await producer.dispatch(new SendEmail('split@x.y', 'f', 's', 'b', 'split'))
    await tracker.sleep(300)
    assert.lengthOf(tracker.filter((e) => e.tag === 'split'), 0, 'nothing processed without a worker')

    const worker = track(makeQueue({}, prefixes))
    worker.register(SendEmail)
    await worker.listen()

    await tracker.waitFor((e) => e.event === 'succeeded' && e.tag === 'split')
  }).timeout(10000)

  redisTest('health status & detach()', async (assert) => {
    const queue = track(makeQueue({ isWorker: false }))
    const job = await queue.dispatch(new ProcessBackup('to-remove'))

    let health = await queue.select('low').getHealthStatus()
    assert.equal(health.waiting, 1)

    await job.detach()
    health = await queue.getHealthStatus('low')
    assert.equal(health.waiting, 0)
  }).timeout(10000)

  redisTest('the lua script cache is rebuilt when redis lost it (NOSCRIPT)', async (assert) => {
    const queue = track(makeQueue({ isWorker: false }))
    const connection = queue.connection('high')
    await connection.ready()

    await new Promise((resolve, reject) => connection.queue.client.script('flush', (e) => e ? reject(e) : resolve()))

    const job = await queue.dispatch(new SendEmail('a@b.c'))
    assert.isString(job.id)
  }).timeout(10000)
})
