'use strict'

/*
 * adonis-queue
 *
 * (c) Harminder Virk <virk@adonisjs.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
*/

const test = require('japa')
const { Config, Logger } = require('@adonisjs/sink')
const { ioc } = require('@adonisjs/fold')
const QueueManager = require('../src/Queue/Manager.js')
const QueueProvider = require('../providers/QueueProvider.js')
const JobProvider = require('../providers/JobProvider.js')
const Queue = require('../src/Queue/index.js')
const Job = require('../src/Job/index.js')
const RedisDriver = require('../src/Queue/Drivers/Redis.js')
const RabbitMQDriver = require('../src/Queue/Drivers/RabbitMQ.js')
const ProcessBackup = require('./setup/Jobs/ProcessBackup.js')

test.group('AdonisJS Queue, Job & Job Provider Test(s)', (group) => {
  const contexts = {}

  group.before(() => {
    ioc.singleton('Adonis/Src/Config', () => {
      const config = new Config()
      config.set('queue.driver', 'redis')
      config.set('queue.redis', { url: '_', high: { isWorker: false }, low: { isWorker: false } })
      config.set('queue.rabbitmq', { url: 'amqp://localhost', high: {}, low: {} })
      return config
    })

    ioc.singleton('Logger', () => new Logger())

    const makeContext = (name) => {
      contexts[name] = {
        getters: {},
        getter (getterName, callback, singleton) {
          this.getters[getterName] = { callback, singleton }
        }
      }
      return contexts[name]
    }

    ioc.singleton('Adonis/Src/HttpContext', () => makeContext('http'))
    ioc.singleton('Adonis/Addons/WsContext', () => makeContext('ws'))
    ioc.bind('App/Jobs/ProcessBackup', () => ProcessBackup)
  })

  test('queue provider instance registers instance(s) as expected', (assert) => {
    const provider = new QueueProvider(ioc)
    provider.register()

    assert.instanceOf(ioc.use('Adonis/Addon/Queue'), Queue)
    assert.instanceOf(ioc.use('Adonis/Src/Queue'), QueueManager)
    assert.strictEqual(ioc.use('Queue'), ioc.use('Adonis/Addon/Queue'), 'Queue is a singleton')
  })

  test('the manager knows the redis & rabbitmq drivers', (assert) => {
    const manager = ioc.use('Adonis/Src/Queue')

    assert.strictEqual(manager.resolveDriver('redis'), RedisDriver)
    assert.strictEqual(manager.resolveDriver('rabbitmq'), RabbitMQDriver)
  })

  test('drivers added with ioc.extend() reach the manager used by Queue', (assert) => {
    class SqsDriver {}
    ioc.extend('Adonis/Src/Queue', 'sqs', () => SqsDriver)
    ioc.executeExtendCalls()

    assert.strictEqual(ioc.use('Queue').manager.resolveDriver('sqs'), SqsDriver)
  })

  test('the queue resolves job classes from App/Jobs/<Name>', (assert) => {
    const queue = ioc.use('Queue')

    assert.strictEqual(queue._resolveJobClass('ProcessBackup'), ProcessBackup)
    assert.isNull(queue._resolveJobClass('NotThere'))
  })

  test('http & ws contexts share the singleton queue (no new instance/connection per request)', (assert) => {
    const provider = new QueueProvider(ioc)
    provider.boot()

    const http = contexts.http.getters.queue
    const ws = contexts.ws.getters.queue

    assert.isTrue(http.singleton)
    assert.strictEqual(http.callback(), ioc.use('Queue'))
    assert.strictEqual(ws.callback(), ioc.use('Queue'))
  })

  test('job provider instance registers instance(s) as expected', (assert) => {
    const provider = new JobProvider(ioc)
    provider.register()
    provider.boot()

    assert.strictEqual(ioc.use('Adonis/Src/Job'), Job)
    assert.strictEqual(ioc.use('Job'), Job)
    assert.instanceOf(Job.prototype._logger, Logger)
  })

  test('package index exposes the public classes', (assert) => {
    const pkg = require('../index.js')

    assert.strictEqual(pkg.Job, Job)
    assert.strictEqual(pkg.Queue, Queue)
    assert.strictEqual(pkg.Drivers.RabbitMQ, RabbitMQDriver)
  })
})
