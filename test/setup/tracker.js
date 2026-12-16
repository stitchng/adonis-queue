'use strict'

// @INFO: jobs are re-created (rehydrated) by the worker,
//        so they report to this shared tracker.
const tracker = {
  events: [],

  record (job, event, payload) {
    tracker.events.push({
      job: job.constructor.name,
      id: job.id,
      event: event,
      payload: payload,
      tag: job.tag
    })
  },

  reset () {
    tracker.events = []
  },

  filter (predicate) {
    return tracker.events.filter(predicate)
  },

  waitFor (predicate, timeout) {
    timeout = timeout || 5000

    return new Promise(function (resolve, reject) {
      const started = Date.now()

      const check = function () {
        const found = tracker.events.filter(predicate)

        if (found.length) {
          return resolve(found)
        }

        if (Date.now() - started > timeout) {
          return reject(new Error('tracker.waitFor timed out; events: ' + JSON.stringify(tracker.events)))
        }

        setTimeout(check, 20)
      }

      check()
    })
  },

  sleep (ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms)
    })
  }
}

module.exports = tracker
