'use strict'

const Job = require('../../../src/Job/index.js')
const tracker = require('../tracker')

// @INFO: old-school callback style handler: settles only through `done`
class CallbackJob extends Job {
  constructor (shouldFail, tag) {
    super(arguments)
  }

  handle (link, done) {
    tracker.record(this, 'handle', link.data)

    setTimeout(function () {
      if (link.data.shouldFail) {
        done(new Error('callback failure'))
      } else {
        done(null, 'callback result')
      }
    }, 30)
  }

  succeeded (result) {
    tracker.record(this, 'succeeded', result)
  }

  failed (error) {
    tracker.record(this, 'failed', error.message)
  }
}

module.exports = CallbackJob
