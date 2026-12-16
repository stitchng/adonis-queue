'use strict'

const test = require('japa')
const fs = require('fs')
const path = require('path')
const instructions = require('../instructions.js')
const pkg = require('../package.json')

const makeCli = function (makeConfig) {
  const calls = { completed: [], info: [], error: [] }

  return {
    calls,
    makeConfig,
    command: {
      completed: (...args) => calls.completed.push(args),
      info: (message) => calls.info.push(message),
      error: (message) => calls.error.push(message)
    }
  }
}

test.group('adonis install instructions (issue #7)', () => {
  test('instructions.js & the config template are published with the npm package', (assert) => {
    assert.include(pkg.files, 'instructions.js', 'was misspelled "instruction.js", so `adonis install` never created config/queue.js')
    assert.include(pkg.files, 'instructions.md')
    assert.include(pkg.files, 'config')
    assert.isTrue(fs.existsSync(path.join(__dirname, '..', pkg.main)), 'package "main" exists')
  })

  test('creates config/queue.js from the bundled template', async (assert) => {
    const made = []
    const cli = makeCli(async (name, template) => made.push([name, template]))

    await instructions(cli)

    assert.deepEqual(made, [['queue.js', path.join(__dirname, '..', 'config', 'queue.js')]])
    assert.isTrue(fs.existsSync(made[0][1]))
    assert.deepEqual(cli.calls.completed, [['create', 'config/queue.js']])
  })

  test('an existing config/queue.js is reported, not overwritten', async (assert) => {
    const cli = makeCli(async () => { throw new Error('config/queue.js already exists') })

    await instructions(cli)

    assert.lengthOf(cli.calls.info, 1)
    assert.deepEqual(cli.calls.error, [])
  })

  test('other failures are reported instead of being swallowed', async (assert) => {
    const cli = makeCli(async () => { throw new Error('EACCES: permission denied') })

    await instructions(cli)

    assert.lengthOf(cli.calls.error, 1)
    assert.include(cli.calls.error[0], 'EACCES')
  })

  test('the config template defines both drivers with high & low queues', (assert) => {
    global.use = () => ({ get: (key, fallback) => fallback })

    try {
      delete require.cache[require.resolve('../config/queue.js')]
      const config = require('../config/queue.js')

      assert.equal(config.driver, 'redis')
      assert.hasAllKeys(config.redis, ['url', 'high', 'low'])
      assert.hasAllKeys(config.rabbitmq, ['url', 'high', 'low'])
      assert.equal(config.rabbitmq.url, 'amqp://localhost')
      assert.deepEqual(config.rabbitmq.high, { prefetch: 1, replyPattern: false, scheduledPublish: false, prefix: 'mainh-', socketOptions: {} })
    } finally {
      delete global.use
    }
  })
})
