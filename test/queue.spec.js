'use strict'

const test = require('japa')
const { Config } = require('@adonisjs/sink')
const Manager = require('../src/Queue/Manager.js')
const Queue = require('../src/Queue/index.js')
const Job = require('../src/Job/index.js')
const FakeDriver = require('./setup/FakeDriver.js')
const tracker = require('./setup/tracker.js')
const ProcessBackup = require('./setup/Jobs/ProcessBackup.js')
const SendEmail = require('./setup/Jobs/SendEmail.js')
const CallbackJob = require('./setup/Jobs/CallbackJob.js')
const SlowJob = require('./setup/Jobs/SlowJob.js')

const makeQueue = function (options) {
  const config = new Config()
  config.set('queue.driver', 'fake')
  config.set('queue.fake', { url: 'fake://', high: { a: 1 }, low: { b: 2 }, emails: {} })

  return new Queue(new Manager({ fake: FakeDriver }), config, options)
}

const driverOf = (queue, name) => queue._queuesPool[`fake:${name || 'high'}`]

test.group('Queue facade (fake driver)', (group) => {
  group.beforeEach(() => {
    tracker.reset()
    FakeDriver.instances = []
  })

  test('dispatch() uses the queue getter of the job; default is "high"', async (assert) => {
    const queue = makeQueue()

    class NoQueueJob extends Job {}

    await queue.dispatch(new ProcessBackup('b1'))
    await queue.dispatch(new NoQueueJob())

    assert.lengthOf(driverOf(queue, 'low').dispatched, 1)
    assert.lengthOf(driverOf(queue, 'high').dispatched, 1)
    assert.deepEqual(driverOf(queue, 'low').dispatched[0].envelope, { name: 'ProcessBackup', data: { backupName: 'b1' } })
  })

  test('select(name) overrides the job queue and passes the driver its config + url', async (assert) => {
    const queue = makeQueue()

    await queue.select('emails').andDispatch(new ProcessBackup('b1'))

    const driver = driverOf(queue, 'emails')
    assert.lengthOf(driver.dispatched, 1)
    assert.equal(driver.options.url, 'fake://')
    assert.deepEqual(driver.config, {})
    assert.isUndefined(driverOf(queue, 'low'))
  })

  test('selections do not leak between concurrent dispatches (shared singleton)', async (assert) => {
    const queue = makeQueue()

    const low = queue.select('low')
    await queue.dispatch(new SendEmail('a@b.c')) // no select: must go to job default ("high")
    await low.andDispatch(new SendEmail('d@e.f'))

    assert.equal(driverOf(queue, 'high').dispatched[0].envelope.data.emailAddress, 'a@b.c')
    assert.equal(driverOf(queue, 'low').dispatched[0].envelope.data.emailAddress, 'd@e.f')
  })

  test('issue #11: several job classes on one queue, process() is started once per queue', async (assert) => {
    const queue = makeQueue()

    await queue.select('high').dispatch(new ProcessBackup('b1', 't1'))
    await queue.select('high').dispatch(new SendEmail('x@y.z', 'f', 's', 'b', 't2'))
    await queue.select('high').dispatch(new ProcessBackup('b2', 't3'))

    const driver = driverOf(queue, 'high')
    assert.equal(driver.processCalls, 1)
    assert.lengthOf(FakeDriver.instances, 1, 'one connection per queue')

    await driver.drain()

    const succeeded = tracker.filter((e) => e.event === 'succeeded')
    assert.deepEqual(succeeded.map((e) => e.tag), ['t1', 't2', 't3'])
    assert.deepEqual(succeeded.map((e) => e.job), ['ProcessBackup', 'SendEmail', 'ProcessBackup'])
    assert.equal(succeeded[0].payload, 'backup:b1')
  })

  test('dispatch() resolves with the job, its id and queue target set', async (assert) => {
    const queue = makeQueue()
    const job = new ProcessBackup('b1')

    const returned = await queue.dispatch(job)

    assert.strictEqual(returned, job)
    assert.isString(job.id)
    assert.strictEqual(job.getQueueTarget(), driverOf(queue, 'low'))

    await job.detach()
    assert.equal(driverOf(queue, 'low').removed, job.id)
  })

  test('dispatch() rejects immediately for things that are not jobs', async (assert) => {
    assert.plan(2)
    const queue = makeQueue()

    try {
      await queue.dispatch({ handle () {} })
    } catch (error) {
      assert.instanceOf(error, TypeError)
      assert.match(error.message, /not of type \[#Job\]/)
    }
  })

  test('job options are normalized (seconds -> ms) before reaching the driver', async (assert) => {
    const queue = makeQueue()
    await queue.dispatch(new SendEmail('a@b.c'))

    const { options } = driverOf(queue, 'high').dispatched[0]
    assert.deepEqual(options, { timeout: 2000, retries: 0, backoff: 1000, delayUntil: 0 })
  })

  test('callback style handlers and failures reach the right hooks', async (assert) => {
    const queue = makeQueue()

    await queue.dispatch(new CallbackJob(false, 'ok'))
    await queue.dispatch(new CallbackJob(true, 'ko'))
    await queue.dispatch(new SlowJob(500, 'slow'))
    await driverOf(queue).drain()

    assert.equal(tracker.filter((e) => e.event === 'succeeded' && e.tag === 'ok')[0].payload, 'callback result')
    assert.equal(tracker.filter((e) => e.event === 'failed' && e.tag === 'ko')[0].payload, 'callback failure')
    assert.lengthOf(tracker.filter((e) => e.event === 'failed' && e.tag === 'slow'), 1)
  }).timeout(5000)

  test('a worker that never dispatched resolves job classes via the resolver / register()', async (assert) => {
    const producer = makeQueue()
    await producer.dispatch(new ProcessBackup('from-producer', 'p1'))
    await producer.dispatch(new SendEmail('to@x.y', 'f', 's', 'b', 'p2'))

    const resolved = []
    const worker = makeQueue({
      resolver (name) {
        resolved.push(name)
        return name === 'ProcessBackup' ? ProcessBackup : null
      }
    })
    worker.register(SendEmail)

    const workerDriver = worker.connection('low')
    workerDriver.dispatched = driverOf(producer, 'low').dispatched.splice(0)
    await workerDriver.drain()

    const highDriver = worker.connection('high')
    highDriver.dispatched = driverOf(producer, 'high').dispatched.splice(0)
    await highDriver.drain()

    assert.deepEqual(resolved, ['ProcessBackup'])
    assert.deepEqual(tracker.filter((e) => e.event === 'succeeded').map((e) => e.tag), ['p1', 'p2'])
  })

  test('unknown jobs / old payloads fail with a helpful error', (assert) => {
    const queue = makeQueue()

    assert.throws(() => queue._rehydrate({ name: 'Nope', data: {} }), /unknown job "Nope"/)
    assert.throws(() => queue._rehydrate({ backupName: 'old style payload' }), /invalid job payload/)
    assert.throws(() => queue.register('not a class'), /only job classes/)
  })

  test('missing queue config throws a clear error', (assert) => {
    const queue = makeQueue()
    assert.throws(() => queue.select('unknown'), /no config found for queue "unknown"/)
  })

  test('listen() opens every configured queue; closeAll() closes them', async (assert) => {
    const queue = makeQueue()

    await queue.listen()
    assert.sameMembers(Object.keys(queue._queuesPool), ['fake:high', 'fake:low', 'fake:emails'])

    const drivers = FakeDriver.instances.slice()
    await queue.closeAll()

    assert.deepEqual(Object.keys(queue._queuesPool), [])
    assert.isTrue(drivers.every((d) => d.closed))
  })

  test('getHealthStatus() & destroyAll()', async (assert) => {
    const queue = makeQueue()
    await queue.dispatch(new SendEmail('a@b.c'))

    assert.deepEqual(await queue.getHealthStatus('high'), { waiting: 1 })
    assert.deepEqual(await queue.select('high').getHealthStatus(), { waiting: 1 })

    const driver = driverOf(queue, 'high')
    await queue.destroyAll()
    assert.isTrue(driver.destroyed)
  })

  test('close()/destroy() validate their argument', async (assert) => {
    assert.plan(2)
    const queue = makeQueue()

    await queue.close().catch((e) => assert.match(e.message, /no Queue provided/))
    await queue.destroy().catch((e) => assert.match(e.message, /no Queue provided/))
  })
})
