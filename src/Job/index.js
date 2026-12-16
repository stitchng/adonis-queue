'use strict'

const debug = require('debug')('adonisjs:queue:job')

/**
 * Splits a parameter list on top-level commas only, so that default
 * values such as `opts = { a: 1, b: 2 }` do not break the split.
 *
 * @param {String} list
 *
 * @return {Array<String>}
 */
const splitParams = function (list) {
  const parts = []
  let depth = 0
  let current = ''

  for (let i = 0; i < list.length; i++) {
    const ch = list.charAt(i)

    if (ch === '(' || ch === '[' || ch === '{') {
      depth++
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth--
    }

    if (ch === ',' && depth === 0) {
      parts.push(current)
      current = ''
    } else {
      current += ch
    }
  }

  parts.push(current)
  return parts
}

/**
 * Returns the parameter list (raw source) of the closest constructor
 * found while walking up the class chain (stopping at the base Job).
 *
 * @param {Function} Klass
 * @param {Function} StopAt
 *
 * @return {String}
 */
const findConstructorParams = function (Klass, StopAt) {
  let Current = Klass

  while (typeof Current === 'function' && Current !== StopAt && Current !== Function.prototype) {
    const source = Function.prototype.toString.call(Current)

    // @NOTE: native class syntax - `constructor (a, b)` (with or without a space; issue: standard-style
    //        code has a space before the parenthesis, which the old `indexOf('constructor(')` missed)
    let match = /\bconstructor\s*\(([^)]*)\)/.exec(source)

    if (!match && source.indexOf('class') !== 0) {
      // @NOTE: babel-transpiled class - `function SendEmail (a, b) { ... }`
      match = /^function\s*[^(]*\(([^)]*)\)/.exec(source)
    }

    if (match) {
      return match[1]
    }

    Current = Object.getPrototypeOf(Current)
  }

  return ''
}

/**
 * Returns the names of the (simple) constructor arguments of a job class
 *
 * @param {Function} Klass
 *
 * @return {Array<String>}
 */
const getConstructorArgs = function (Klass) {
  const params = findConstructorParams(Klass, Job)

  return splitParams(params.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''))
    .map(function (param) {
      return param.split('=')[0].trim()
    })
    .filter(function (param) {
      // @HINT: rest parameters & destructured parameters cannot be mapped to a single name
      return /^[A-Za-z_$][\w$]*$/.test(param)
    })
}

class Job {
  constructor (derivedArgs) {
    this.id = null

    var _queue = null
    var _derivedArgs = derivedArgs || []

    this.setQueueTarget = function ($queue) {
      _queue = $queue
    }

    this.getQueueTarget = function () {
      return _queue
    }

    /**
     * Maps the arguments passed to the job constructor onto their
     * parameter names. The names are attached to the job instance (as
     * before) and a plain (serializable) object is returned, which is
     * what gets sent to the queue backend as the job payload.
     *
     * @param {Job} derived
     *
     * @return {Object}
     */
    this.makeArg = function (derived) {
      const target = derived || this
      const names = getConstructorArgs(target.constructor)
      const payload = {}

      names.forEach(function (name, index) {
        payload[name] = _derivedArgs[index]
        target[name] = _derivedArgs[index]
      })

      return payload
    }
  }

  static set logger (newLogger) {
    this.prototype._logger = newLogger
  }

  static getConstructorArgs (Klass) {
    return getConstructorArgs(Klass || this)
  }

  _log (level, message) {
    const logger = this._logger

    if (logger && typeof logger[level] === 'function') {
      logger[level](message)
      return
    }

    debug(message)
  }

  async handle () {
    this._log('info', '@@adonisjs/Queue: job handler invoked')
  }

  progress (progress) {
    this._log('debug', `@@adonisjs/Queue: job progress ${progress}`)
  }

  succeeded () {
    this._log('debug', '@@adonisjs/Queue: job succeeded')
  }

  failed (error) {
    this._log('error', `@@adonisjs/Queue: job failed: ${error && error.message}`)
  }

  retrying () {
    this._log('info', '@@adonisjs/Queue: retrying job handler invocation')
  }

  async detach () {
    const queue = this.getQueueTarget()

    if (queue && typeof queue.removeJob === 'function' && this.id !== null) {
      this._log('info', '@@adonisjs/Queue: removing job from queue...')
      return queue.removeJob(this.id)
    }

    return queue
  }
}

module.exports = Job
