'use strict'

const { withTimeout } = require('../../src/Queue/helpers')

let counter = 0

// @INFO: minimal in-memory driver used to test the Queue facade without a broker
class FakeDriver {
  constructor (name, config, options) {
    this.name = name
    this.config = config
    this.options = options
    this.driver = 'fake'
    this.dispatched = []
    this.processCalls = 0
    this.closed = false
    this.worker = null
    FakeDriver.instances.push(this)
  }

  ready () {
    return Promise.resolve(this)
  }

  process (worker) {
    this.processCalls++

    if (this.processCalls > 1) {
      throw new Error('Cannot call Queue#process twice')
    }

    this.worker = worker
    return true
  }

  async dispatch (envelope, options) {
    const id = String(++counter)
    this.dispatched.push({ id: id, envelope: JSON.parse(JSON.stringify(envelope)), options: options })
    return { id: id }
  }

  // @NOTE: runs every pending job once (like a worker would)
  async drain () {
    const pending = this.dispatched.splice(0)

    for (const item of pending) {
      const link = { id: item.id, data: item.envelope.data, reportProgress: () => Promise.resolve() }
      let job = null

      try {
        job = this.worker.prepare(item.envelope, link, this)
        const result = await withTimeout(this.worker.run(job, link), item.options.timeout)
        this.worker.hook(job, 'succeeded', result)
      } catch (error) {
        this.worker.hook(job, 'failed', error)
      }
    }
  }

  removeJob (id) {
    this.removed = id
    return Promise.resolve(true)
  }

  checkHealth () {
    return Promise.resolve({ waiting: this.dispatched.length })
  }

  close () {
    this.closed = true
    return Promise.resolve()
  }

  destroy () {
    this.destroyed = true
    return Promise.resolve()
  }
}

FakeDriver.instances = []

module.exports = FakeDriver
