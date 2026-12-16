'use strict'

const test = require('japa')
const { ioc } = require('@adonisjs/fold')
const Manager = require('../src/Queue/Manager.js')
const RedisDriver = require('../src/Queue/Drivers/Redis.js')

test.group('Queue Manager', () => {
  test('makes instances of class-based drivers', (assert) => {
    class Custom {}
    const manager = new Manager({ custom: Custom })

    const instance = manager.makeDriverInstance('custom', (Driver) => new Driver())
    assert.instanceOf(instance, Custom)
  })

  test('resolves module-name & ioc-namespace drivers', (assert) => {
    class FromIoc {}
    ioc.bind('Test/Queue/Drivers/FromIoc', () => FromIoc)

    const manager = new Manager({
      byModule: require.resolve('../src/Queue/Drivers/Redis.js'),
      byIoc: 'Test/Queue/Drivers/FromIoc'
    })

    assert.strictEqual(manager.resolveDriver('byModule'), RedisDriver)
    assert.strictEqual(manager.resolveDriver('byIoc'), FromIoc)
  })

  test('throws for unknown drivers & missing creator callbacks', (assert) => {
    const manager = new Manager({ custom: class {} })

    assert.throws(() => manager.makeDriverInstance('nope', () => {}), /nope is not a valid queue driver/)
    assert.throws(() => manager.makeDriverInstance('custom'), /creatorCallback not provided/)
  })

  test('extend() adds and overrides drivers', (assert) => {
    class A {}
    class B {}
    const manager = new Manager({ redis: A })

    manager.extend('redis', B)
    manager.extend('sqs', A)

    assert.strictEqual(manager.resolveDriver('redis'), B)
    assert.isTrue(manager.hasDriver('sqs'))
    assert.throws(() => manager.extend('empty'), /not provided/)
  })
})
