'use strict'

const Job = require('../../../src/Job/index.js')
const tracker = require('../tracker')

class ProcessBackup extends Job {
  constructor (backupName, tag) {
    super(arguments)

    this.timeOut = 10
  }

  get queue () {
    return 'low'
  }

  async handle (link) {
    tracker.record(this, 'handle', link.data)
    return `backup:${link.data.backupName}`
  }

  succeeded (result) {
    tracker.record(this, 'succeeded', result)
  }

  failed (error) {
    tracker.record(this, 'failed', error.message)
  }
}

module.exports = ProcessBackup
