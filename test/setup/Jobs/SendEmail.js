'use strict'

const Job = require('../../../src/Job/index.js')
const tracker = require('../tracker')

// @NOTE: mirrors the job from issue #9 (written in the README style, with a `done` parameter)
class SendEmail extends Job {
  constructor (emailAddress, emailFrom, emailSubject, emailBody, tag) {
    super(arguments)

    this.timeOut = 2 // seconds (was treated as ms before)
    this.retryCount = 0
    this.retryUntil = 1
  }

  async handle (link, done) {
    await link.reportProgress(10)

    // simulate a slow-ish mail transport (way above the 2ms the old code allowed)
    await new Promise((resolve) => setTimeout(resolve, 150))

    tracker.record(this, 'handle', link.data)
    await link.reportProgress(100)

    return { sentTo: link.data.emailAddress }
  }

  progress (progress) {
    tracker.record(this, 'progress', progress)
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

module.exports = SendEmail
