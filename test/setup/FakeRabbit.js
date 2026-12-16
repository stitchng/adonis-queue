'use strict'

const { EventEmitter } = require('events')

// @INFO: in-memory stand-in for rabbit-queue's `Rabbit` class (same public API subset)
class FakeRabbit extends EventEmitter {
  constructor (url, options) {
    super()

    this.url = url
    this.options = options
    this.handlers = {}
    this.created = []
    this.published = []
    this.delayed = []
    this.acks = 0
    this.closed = false
    this.destroyed = []
    this.connected = Promise.resolve()
    this.publishChannel = {
      checkQueue: (name) => Promise.resolve({ queue: name, messageCount: 7, consumerCount: 1 })
    }

    FakeRabbit.instances.push(this)
    setImmediate(() => this.emit('connected'))
  }

  updateName (name) {
    return this.options.prefix ? `${this.options.prefix}_${name}` : name
  }

  createQueue (name, options, handler) {
    this.created.push({ name: name, options: options, withHandler: typeof handler === 'function' })

    if (handler) {
      this.handlers[name] = handler
    }

    return Promise.resolve({ name: name })
  }

  _deliver (name, obj, properties) {
    const handler = this.handlers[name]

    if (!handler) {
      return
    }

    setImmediate(() => {
      handler({ content: Buffer.from(JSON.stringify(obj)), properties: properties }, () => { this.acks++ })
    })
  }

  publish (name, obj, properties) {
    this.published.push({ name: name, obj: obj, properties: properties })
    this._deliver(name, obj, properties)
    return Promise.resolve()
  }

  publishWithDelay (name, obj, properties) {
    if (!this.options.scheduledPublish) {
      return Promise.reject(new Error('scheduledPublish is not enabled'))
    }

    this.delayed.push({ name: name, obj: obj, properties: properties })
    setTimeout(() => this._deliver(name, obj, properties), parseInt(properties.expiration, 10))
    return Promise.resolve()
  }

  destroyQueue (name) {
    this.destroyed.push(name)
    return Promise.resolve()
  }

  close () {
    this.closed = true
    return Promise.resolve()
  }
}

FakeRabbit.instances = []

module.exports = FakeRabbit
