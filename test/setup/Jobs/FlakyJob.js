'use strict'

const Job = require('../../../src/Job/index.js')
const tracker = require('../tracker')

// @INFO: fails until it has been attempted `failTimes + 1` times
class FlakyJob extends Job {
  constructor (failTimes, tag, retryCount) {
    super(arguments)

    this.retryCount = retryCount
    this.retryUntil = 0
  }

  async handle (link) {
    const attempts = tracker.filter((e) => e.event === 'handle' && e.tag === this.tag).length
    tracker.record(this, 'handle', link.data)

    if (attempts < link.data.failTimes) {
      throw new Error(`boom #${attempts + 1}`)
    }

    return 'ok'
  }

  succeeded (result) {
    tracker.record(this, 'succeeded', result)
  }

  failed (error) {
    tracker.record(this, 'failed', error.message)
  }

  retrying (error) {
    tracker.record(this, 'retrying', error.message)
  }
}

module.exports = FlakyJob
