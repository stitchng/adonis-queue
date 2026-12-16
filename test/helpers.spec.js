'use strict'

const test = require('japa')
const { normalizeJobOptions, runHandle, withTimeout, invokeHook, toError } = require('../src/Queue/helpers')

const NOW = 1700000000000

test.group('helpers - normalizeJobOptions (issue #9)', () => {
  test('timeOut & retryUntil are seconds, converted to milliseconds', (assert) => {
    const options = normalizeJobOptions({ timeOut: 50, retryCount: 1, retryUntil: 200 }, NOW)

    assert.equal(options.timeout, 50000)
    assert.equal(options.backoff, 200000)
    assert.equal(options.retries, 1)
  })

  test('retryCount of 0 stays 0 (was replaced with 2)', (assert) => {
    assert.equal(normalizeJobOptions({ retryCount: 0 }, NOW).retries, 0)
  })

  test('missing / invalid values fall back to safe defaults', (assert) => {
    assert.deepEqual(normalizeJobOptions({}, NOW), { timeout: 0, retries: 0, backoff: 0, delayUntil: 0 })
    assert.deepEqual(
      normalizeJobOptions({ timeOut: -1, retryCount: 'abc', retryUntil: NaN, delayUntil: 'nope' }, NOW),
      { timeout: 0, retries: 0, backoff: 0, delayUntil: 0 }
    )
    assert.equal(normalizeJobOptions({ retryCount: '3' }, NOW).retries, 3)
    assert.equal(normalizeJobOptions({ retryCount: 2.7 }, NOW).retries, 2)
    assert.equal(normalizeJobOptions({ timeOut: 0.25 }, NOW).timeout, 250)
  })

  test('delayUntil accepts a Date, an epoch timestamp (ms) or relative seconds', (assert) => {
    assert.equal(normalizeJobOptions({ delayUntil: new Date(NOW + 5000) }, NOW).delayUntil, NOW + 5000)
    assert.equal(normalizeJobOptions({ delayUntil: Date.parse('2038-01-19T03:14:08.000Z') }, NOW).delayUntil, Date.parse('2038-01-19T03:14:08.000Z'))
    assert.equal(normalizeJobOptions({ delayUntil: 30 }, NOW).delayUntil, NOW + 30000)
    assert.equal(normalizeJobOptions({ delayUntil: NOW - 1000 }, NOW).delayUntil, 0, 'past timestamps mean no delay')
    assert.equal(normalizeJobOptions({ delayUntil: new Date('invalid') }, NOW).delayUntil, 0)
  })
})

test.group('helpers - runHandle', () => {
  test('resolves with the value of an async handler', async (assert) => {
    const result = await runHandle({ async handle (link) { return link.data * 2 } }, { data: 21 })
    assert.equal(result, 42)
  })

  test('rejects when an async handler rejects / a sync handler throws', async (assert) => {
    assert.plan(2)

    try {
      await runHandle({ async handle () { throw new Error('async boom') } }, {})
    } catch (error) {
      assert.equal(error.message, 'async boom')
    }

    try {
      await runHandle({ handle () { throw new Error('sync boom') } }, {})
    } catch (error) {
      assert.equal(error.message, 'sync boom')
    }
  })

  test('settles via done() for callback-style handlers', async (assert) => {
    const job = {
      handle (link, done) { setTimeout(() => done(null, 'cb'), 10) }
    }

    assert.equal(await runHandle(job, {}), 'cb')
  })

  test('the first of done() and the returned promise wins (done in finally, issue #9)', async (assert) => {
    const job = {
      async handle (link, done) {
        try {
          return 'returned'
        } finally {
          done(null, 'from done')
        }
      }
    }

    assert.equal(await runHandle(job, {}), 'from done')
  })

  test('done(error) rejects even when the handler is async', async (assert) => {
    assert.plan(1)
    const job = { async handle (link, done) { done('plain string error') } }

    try {
      await runHandle(job, {})
    } catch (error) {
      assert.equal(error.message, 'plain string error')
    }
  })

  test('sync handlers without done resolve with their return value', async (assert) => {
    assert.equal(await runHandle({ handle () { return 'sync' } }, {}), 'sync')
  })
})

test.group('helpers - misc', () => {
  test('withTimeout rejects slow promises and passes fast ones', async (assert) => {
    assert.plan(3)
    assert.equal(await withTimeout(Promise.resolve('fast'), 50), 'fast')
    assert.equal(await withTimeout(Promise.resolve('no limit'), 0), 'no limit')

    try {
      await withTimeout(new Promise((resolve) => setTimeout(resolve, 200)), 20, 'too slow')
    } catch (error) {
      assert.equal(error.message, 'too slow')
    }
  })

  test('invokeHook swallows sync & async errors thrown by hooks', async (assert) => {
    const calls = []
    const job = {
      succeeded (result) { calls.push(result); throw new Error('hook error') },
      async failed () { throw new Error('async hook error') }
    }

    assert.doesNotThrow(() => invokeHook(job, 'succeeded', 'ok'))
    assert.doesNotThrow(() => invokeHook(job, 'failed', new Error('x')))
    assert.doesNotThrow(() => invokeHook(job, 'missing'))
    assert.doesNotThrow(() => invokeHook(null, 'succeeded'))
    assert.deepEqual(calls, ['ok'])
  })

  test('toError normalizes non-errors', (assert) => {
    const err = new Error('e')
    assert.strictEqual(toError(err), err)
    assert.equal(toError('str').message, 'str')
    assert.equal(toError({ message: 'obj', code: 'E_X' }).code, 'E_X')
  })
})
