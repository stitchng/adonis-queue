'use strict'

const test = require('japa')
const Job = require('../src/Job/index.js')
const ProcessBackup = require('./setup/Jobs/ProcessBackup.js')

test.group('Job', () => {
  test('makeArg() maps constructor arguments when the constructor has a space before "(" (standard style)', (assert) => {
    const job = new ProcessBackup('new backup', 'tag-1')
    const payload = job.makeArg(job)

    assert.deepEqual(payload, { backupName: 'new backup', tag: 'tag-1' })
    assert.equal(job.backupName, 'new backup')
    assert.equal(job.tag, 'tag-1')
  })

  test('makeArg() returns a plain, serializable object (not the job instance)', (assert) => {
    const job = new ProcessBackup('nightly')
    const payload = job.makeArg(job)

    assert.notStrictEqual(payload, job)
    assert.deepEqual(JSON.parse(JSON.stringify(payload)), { backupName: 'nightly' })
  })

  test('getConstructorArgs() handles defaults, comments, rest params & babel style', (assert) => {
    class WithDefaults extends Job {
      constructor (a, b = { x: 1, y: [1, 2] }, /* comment */ c = 'd,e', ...rest) {
        super(arguments)
      }
    }

    class NoOwnConstructor extends WithDefaults {}

    // babel-transpiled shape
    function Transpiled (first, second) { Job.call(this, arguments) }
    Object.setPrototypeOf(Transpiled, Job)

    assert.deepEqual(Job.getConstructorArgs(WithDefaults), ['a', 'b', 'c'])
    assert.deepEqual(Job.getConstructorArgs(NoOwnConstructor), ['a', 'b', 'c'])
    assert.deepEqual(Job.getConstructorArgs(Transpiled), ['first', 'second'])
    assert.deepEqual(Job.getConstructorArgs(Job), [])
  })

  test('a job without constructor arguments yields an empty payload', (assert) => {
    class Bare extends Job {}
    const job = new Bare()

    assert.deepEqual(job.makeArg(job), {})
  })

  test('default hooks do not throw (they used to throw "Method Invocation Invalid")', (assert) => {
    class Bare extends Job {}
    const job = new Bare()

    assert.doesNotThrow(() => job.progress(50))
    assert.doesNotThrow(() => job.succeeded('x'))
    assert.doesNotThrow(() => job.failed(new Error('x')))
    assert.doesNotThrow(() => job.retrying(new Error('x')))
  })

  test('default hooks use the logger when one is set', (assert) => {
    const lines = []
    class Logged extends Job {}
    const job = new Logged()
    job._logger = { info: (m) => lines.push(['info', m]), error: (m) => lines.push(['error', m]), debug: (m) => lines.push(['debug', m]) }

    job.retrying()
    job.failed(new Error('kaput'))

    assert.equal(lines[0][0], 'info')
    assert.equal(lines[1][0], 'error')
    assert.include(lines[1][1], 'kaput')
  })

  test('detach() removes the job from its queue target', async (assert) => {
    const job = new ProcessBackup('x')
    const removed = []

    job.id = '42'
    job.setQueueTarget({ removeJob: (id) => { removed.push(id); return Promise.resolve(true) } })

    await job.detach()
    assert.deepEqual(removed, ['42'])
  })

  test('detach() resolves without a queue target', async (assert) => {
    const job = new ProcessBackup('x')
    assert.isNull(await job.detach())
  })
})
