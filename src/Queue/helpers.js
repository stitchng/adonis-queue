'use strict'

const crypto = require('crypto')
const debug = require('debug')('adonisjs:queue')

// @INFO: any number bigger than this is treated as an absolute epoch timestamp (in ms) by `delayUntil`
//        (10 ^ 11 ms is roughly March 1973, while 10 ^ 11 seconds is more than 3000 years)
const ABSOLUTE_TIMESTAMP_THRESHOLD = 1e11

const toNonNegativeNumber = function (value, fallback) {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value

  if (typeof number !== 'number' || !isFinite(number) || number < 0) {
    return fallback
  }

  return number
}

/**
 * Turns the (documented) job properties into driver options.
 *
 * `timeOut`, `retryUntil` are in SECONDS (as documented in the README and job template).
 * `delayUntil` is either a Date, an absolute epoch timestamp in ms (e.g. `Date.parse(...)`)
 * or a relative delay in SECONDS.
 *
 * @param {Job} job
 * @param {Number} now
 *
 * @return {{ timeout: Number, retries: Number, backoff: Number, delayUntil: Number }}
 */
const normalizeJobOptions = function (job, now) {
  now = typeof now === 'number' ? now : Date.now()

  // @NOTE: issue #9 - values were documented as seconds but forwarded as milliseconds
  //        (a `timeOut` of 50 became 50ms, so every e-mail job "timed out" & was retried)
  const timeout = Math.round(toNonNegativeNumber(job.timeOut, 0) * 1000)

  // @NOTE: issue #9 - a `retryCount` of 0 used to be replaced with 2 (`job.retryCount || 2`)
  const retries = Math.floor(toNonNegativeNumber(job.retryCount, 0))

  const backoff = Math.round(toNonNegativeNumber(job.retryUntil, 0) * 1000)

  let delayUntil = 0
  const delay = job.delayUntil

  if (delay instanceof Date) {
    delayUntil = isNaN(delay.getTime()) ? 0 : delay.getTime()
  } else {
    const value = toNonNegativeNumber(delay, 0)

    if (value >= ABSOLUTE_TIMESTAMP_THRESHOLD) {
      delayUntil = Math.round(value)
    } else if (value > 0) {
      delayUntil = now + Math.round(value * 1000)
    }
  }

  if (delayUntil <= now) {
    delayUntil = 0
  }

  return { timeout, retries, backoff, delayUntil }
}

const toError = function (error) {
  if (error instanceof Error) {
    return error
  }

  if (error && typeof error === 'object' && typeof error.message === 'string') {
    const wrapped = new Error(error.message)
    Object.assign(wrapped, error)
    return wrapped
  }

  return new Error(String(error))
}

/**
 * Invokes `job.handle(link, done)` and settles with whichever comes
 * first: the `done` callback being called OR the returned promise
 * settling. Synchronous handlers that do not accept `done` settle with
 * their return value.
 *
 * @param {Job} job
 * @param {Object} link
 *
 * @return {Promise}
 */
const runHandle = function (job, link) {
  return new Promise(function (resolve, reject) {
    let settled = false

    const settle = function (error, result) {
      if (settled) {
        return
      }

      settled = true

      if (error) {
        reject(toError(error))
      } else {
        resolve(result)
      }
    }

    const done = function (error, result) {
      settle(error || null, result)
    }

    let returned

    try {
      returned = job.handle(link, done)
    } catch (error) {
      settle(error)
      return
    }

    if (returned && typeof returned.then === 'function') {
      returned.then(function (result) {
        settle(null, result)
      }, function (error) {
        settle(error || new Error('Job handler rejected'))
      })
    } else if (job.handle.length < 2) {
      settle(null, returned)
    }
    // @HINT: otherwise, it's a callback-style handler which settles when it calls `done`
  })
}

/**
 * Rejects if the promise does not settle within `ms` milliseconds
 *
 * @param {Promise} promise
 * @param {Number} ms
 * @param {String} message
 *
 * @return {Promise}
 */
const withTimeout = function (promise, ms, message) {
  if (!ms || ms <= 0) {
    return promise
  }

  return new Promise(function (resolve, reject) {
    const timer = setTimeout(function () {
      reject(new Error(message || `Operation timed out (${ms} ms)`))
    }, ms)

    promise.then(function (result) {
      clearTimeout(timer)
      resolve(result)
    }, function (error) {
      clearTimeout(timer)
      reject(error)
    })
  })
}

/**
 * Calls a job hook (succeeded, failed, retrying, progress) without
 * letting an exception thrown inside the hook crash the worker.
 *
 * @param {Job} job
 * @param {String} hook
 *
 * @return {void}
 */
const invokeHook = function (job, hook) {
  const args = Array.prototype.slice.call(arguments, 2)

  if (!job || typeof job[hook] !== 'function') {
    return
  }

  const report = function (error) {
    debug('hook "%s" of job "%s" threw: %s', hook, job.constructor && job.constructor.name, error && error.message)
  }

  try {
    const returned = job[hook].apply(job, args)

    if (returned && typeof returned.catch === 'function') {
      returned.catch(report)
    }
  } catch (error) {
    report(error)
  }
}

const uniqueId = function () {
  return crypto.randomBytes(16).toString('hex')
}

module.exports = {
  ABSOLUTE_TIMESTAMP_THRESHOLD,
  normalizeJobOptions,
  runHandle,
  withTimeout,
  invokeHook,
  toError,
  uniqueId
}
