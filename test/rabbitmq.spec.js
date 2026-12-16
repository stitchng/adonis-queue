'use strict'

const test = require('japa')
const { Config } = require('@adonisjs/sink')
const Manager = require('../src/Queue/Manager.js')
const Queue = require('../src/Queue/index.js')
const RabbitMQDriver = require('../src/Queue/Drivers/RabbitMQ.js')
const FakeRabbit = require('./setup/FakeRabbit.js')
const tracker = require('./setup/tracker.js')
const ProcessBackup = require('./setup/Jobs/ProcessBackup.js')
const SendEmail = require('./setup/Jobs/SendEmail.js')
const FlakyJob = require('./setup/Jobs/FlakyJob.js')
const CallbackJob = require('./setup/Jobs/CallbackJob.js')
const SlowJob = require('./setup/Jobs/SlowJob.js')

// @INFO: the config block given for rabbitmq support
const rabbitConfig = function (overrides) {
  return {
    url: 'amqp://fake-host',
    high: Object.assign({ prefetch: 1, replyPattern: false, scheduledPublish: false, prefix: 'mainh-', socketOptions: {} }, overrides || {}),
    low: Object.assign({ prefetch: 1, replyPattern: false, scheduledPublish: false, prefix: 'mainl-', socketOptions: {} }, overrides || {})
  }
}

// @HINT: the real driver class, with the fake `Rabbit` injected
class FakeRabbitDriver extends RabbitMQDriver {
  constructor (name, config, options) {
    super(name, config, Object.assign({}, options, { Rabbit: FakeRabbit }))
  }
}

const makeQueue = function (overrides) {
  const config = new Config()
  config.set('queue.driver', 'rabbitmq')
  config.set('queue.rabbitmq', rabbitConfig(overrides))

  return new Queue(new Manager({ rabbitmq: FakeRabbitDriver }), config)
}

const rabbitOf = (queue, name) => queue._queuesPool[`rabbitmq:${name || 'high'}`].rabbit

test.group('RabbitMQ driver (rabbit-queue API, in-memory broker)', (group) => {
  group.beforeEach(() => {
    tracker.reset()
    FakeRabbit.instances = []
  })

  test('connects with the url + options from config/queue.js and consumes its queue once', async (assert) => {
    const queue = makeQueue()
    await queue.select('high').ready()

    const rabbit = rabbitOf(queue)
    assert.equal(rabbit.url, 'amqp://fake-host')
    assert.deepEqual(rabbit.options, { prefetch: 1, replyPattern: false, scheduledPublish: false, prefix: 'mainh-', socketOptions: {} })
    assert.deepEqual(rabbit.created, [{ name: 'high', options: { durable: true }, withHandler: true }])

    queue.select('high')
    assert.lengthOf(FakeRabbit.instances, 1)
  })

  test('dispatch publishes a JSON envelope and the job is handled', async (assert) => {
    const queue = makeQueue()
    const job = await queue.dispatch(new ProcessBackup('weekly', 'r1'))

    const rabbit = rabbitOf(queue, 'low')
    assert.equal(rabbit.published[0].name, 'low')
    assert.equal(rabbit.published[0].obj.name, 'ProcessBackup')
    assert.deepEqual(rabbit.published[0].obj.data, { backupName: 'weekly', tag: 'r1' })
    assert.equal(rabbit.published[0].properties.correlationId, job.id)

    const [done] = await tracker.waitFor((e) => e.event === 'succeeded' && e.tag === 'r1')
    assert.equal(done.payload, 'backup:weekly')
    assert.equal(done.id, job.id)
    assert.equal(rabbit.acks, 1)
  })

  test('several job classes on one queue', async (assert) => {
    const queue = makeQueue()

    await queue.select('high').dispatch(new SendEmail('a@x.y', 'f', 's', 'b', 'm1'))
    await queue.select('high').dispatch(new ProcessBackup('b', 'm2'))
    await queue.select('high').dispatch(new CallbackJob(false, 'm3'))

    for (const tag of ['m1', 'm2', 'm3']) {
      await tracker.waitFor((e) => e.event === 'succeeded' && e.tag === tag)
    }

    assert.equal(rabbitOf(queue).acks, 3)
    assert.deepEqual(tracker.filter((e) => e.tag === 'm1' && e.event === 'progress').map((e) => e.payload), [10, 100])
  })

  test('retries are re-published until the job succeeds; failed() only after the last attempt', async (assert) => {
    const queue = makeQueue()

    await queue.dispatch(new FlakyJob(1, 'recover', 2))
    await queue.dispatch(new FlakyJob(9, 'give-up', 1))

    await tracker.waitFor((e) => e.event === 'succeeded' && e.tag === 'recover')
    await tracker.waitFor((e) => e.event === 'failed' && e.tag === 'give-up')

    assert.deepEqual(tracker.filter((e) => e.tag === 'recover').map((e) => e.event), ['handle', 'retrying', 'handle', 'succeeded'])
    assert.deepEqual(tracker.filter((e) => e.tag === 'give-up').map((e) => e.event), ['handle', 'retrying', 'handle', 'failed'])

    const attempts = rabbitOf(queue).published.filter((p) => p.obj.data.tag === 'recover').map((p) => [p.obj.attempt, p.obj.options.retries])
    assert.deepEqual(attempts, [[1, 2], [2, 1]])
  })

  test('retryCount 0: one attempt, one failed() (issue #9 behaviour on rabbitmq too)', async (assert) => {
    const queue = makeQueue()

    await queue.dispatch(new FlakyJob(3, 'once', 0))
    await tracker.waitFor((e) => e.event === 'failed' && e.tag === 'once')
    await tracker.sleep(50)

    assert.deepEqual(tracker.filter((e) => e.tag === 'once').map((e) => e.event), ['handle', 'failed'])
  })

  test('timeOut (seconds) is enforced by the driver', async (assert) => {
    const queue = makeQueue()

    await queue.dispatch(new SlowJob(1000, 'slow'))
    const [failed] = await tracker.waitFor((e) => e.event === 'failed' && e.tag === 'slow')

    assert.match(failed.payload, /timed out \(200 ms\)/)
  }).timeout(5000)

  test('delays use publishWithDelay when scheduledPublish is enabled', async (assert) => {
    const queue = makeQueue({ scheduledPublish: true })
    const job = new ProcessBackup('later', 'sched')
    job.delayUntil = 0.3

    await queue.dispatch(job)
    const rabbit = rabbitOf(queue, 'low')

    assert.lengthOf(rabbit.published, 0)
    assert.lengthOf(rabbit.delayed, 1)
    assert.closeTo(Number(rabbit.delayed[0].properties.expiration), 300, 50)

    await tracker.waitFor((e) => e.event === 'succeeded' && e.tag === 'sched')
  })

  test('delays & back-off fall back to an in-process timer without scheduledPublish', async (assert) => {
    const queue = makeQueue()
    const job = new FlakyJob(1, 'backoff', 1)
    job.retryUntil = 0.2

    const started = Date.now()
    await queue.dispatch(job)
    await tracker.waitFor((e) => e.event === 'succeeded' && e.tag === 'backoff')

    assert.isAtLeast(Date.now() - started, 180)
    assert.lengthOf(rabbitOf(queue).delayed, 0)
  })

  test('close() clears pending delayed publishes and closes the connection', async (assert) => {
    const queue = makeQueue()
    const job = new ProcessBackup('never', 'cancelled')
    job.delayUntil = 0.2

    await queue.dispatch(job)
    const rabbit = rabbitOf(queue, 'low')
    await queue.closeAll()
    await tracker.sleep(300)

    assert.isTrue(rabbit.closed)
    assert.lengthOf(rabbit.published, 0)
  })

  test('undecodable messages & unknown jobs are acked (dropped) without crashing', async (assert) => {
    const queue = makeQueue()
    await queue.select('high').ready()
    const rabbit = rabbitOf(queue)

    rabbit.handlers.high({ content: Buffer.from('not json') }, () => { rabbit.acks++ })
    await rabbit.publish('high', { id: 'x', name: 'DoesNotExist', data: {}, attempt: 1, options: {} }, {})
    await tracker.sleep(50)

    assert.equal(rabbit.acks, 2)
  })

  test('producer-only config (isWorker: false) asserts the queue without consuming', async (assert) => {
    const queue = makeQueue({ isWorker: false })
    await queue.dispatch(new SendEmail('a@b.c'))

    const rabbit = rabbitOf(queue)
    assert.deepEqual(rabbit.created, [{ name: 'high', options: { durable: true }, withHandler: false }])
    assert.lengthOf(rabbit.published, 1)
  })

  test('health status, removeJob & destroy', async (assert) => {
    const queue = makeQueue()
    const health = await queue.select('high').getHealthStatus()
    const connection = queue.connection('high')

    assert.deepEqual(health, { waiting: 7, consumers: 1 })
    assert.isFalse(await connection.removeJob('any'))

    await queue.destroyAll()
    assert.deepEqual(connection.rabbit.destroyed, ['high'])
    assert.isTrue(connection.rabbit.closed)
  })

  test('decode() parses buffers and strings', (assert) => {
    assert.deepEqual(RabbitMQDriver.decode({ content: Buffer.from('{"a":1}') }), { a: 1 })
    assert.deepEqual(RabbitMQDriver.decode({ content: '{"b":2}' }), { b: 2 })
  })

  test('a helpful error is thrown when rabbit-queue is not installed', (assert) => {
    const Module = require('module')
    const original = Module._load

    Module._load = function (request) {
      if (request === 'rabbit-queue') {
        const error = new Error('Cannot find module')
        error.code = 'MODULE_NOT_FOUND'
        throw error
      }
      return original.apply(this, arguments)
    }

    try {
      assert.throws(() => new RabbitMQDriver('high', {}), /npm i rabbit-queue/)
    } finally {
      Module._load = original
    }
  })
})

// @INFO: runs against a real broker only when RABBIT_MQ_URL is set, e.g.
//        RABBIT_MQ_URL=amqp://guest:guest@localhost:5672 npm test
const brokerTest = process.env.RABBIT_MQ_URL ? test : test.skip

test.group('RabbitMQ driver - integration (real broker)', (group) => {
  let queue = null

  group.beforeEach(() => {
    tracker.reset()
  })

  group.afterEach(async () => {
    if (queue) {
      await queue.destroyAll()
      queue = null
    }
  })

  const makeRealQueue = function () {
    const config = new Config()
    const suffix = Date.now()
    config.set('queue.driver', 'rabbitmq')
    config.set('queue.rabbitmq', {
      url: process.env.RABBIT_MQ_URL,
      high: { prefetch: 1, replyPattern: false, scheduledPublish: true, prefix: `test${suffix}h`, socketOptions: {} },
      low: { prefetch: 1, replyPattern: false, scheduledPublish: true, prefix: `test${suffix}l`, socketOptions: {} }
    })

    return new Queue(new Manager({ rabbitmq: RabbitMQDriver }), config)
  }

  brokerTest('jobs round-trip through the broker, with retries', async (assert) => {
    queue = makeRealQueue()

    await queue.dispatch(new ProcessBackup('real', 'real-1'))
    await queue.dispatch(new FlakyJob(1, 'real-2', 1))

    await tracker.waitFor((e) => e.event === 'succeeded' && e.tag === 'real-1', 15000)
    await tracker.waitFor((e) => e.event === 'succeeded' && e.tag === 'real-2', 15000)

    assert.deepEqual(tracker.filter((e) => e.tag === 'real-2').map((e) => e.event), ['handle', 'retrying', 'handle', 'succeeded'])
  }).timeout(30000)
})
