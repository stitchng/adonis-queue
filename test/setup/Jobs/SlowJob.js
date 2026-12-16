'use strict'

const Job = require('../../../src/Job/index.js')
const tracker = require('../tracker')

class SlowJob extends Job {
  constructor (ms, tag) {
    super(arguments)

    this.timeOut = 0.2 // seconds
  }

  async handle (link) {
    tracker.record(this, 'handle', link.data)
    await new Promise((resolve) => setTimeout(resolve, link.data.ms))
    return 'finished'
  }

  succeeded (result) {
    tracker.record(this, 'succeeded', result)
  }

  failed (error) {
    tracker.record(this, 'failed', error.message)
  }
}

module.exports = SlowJob
