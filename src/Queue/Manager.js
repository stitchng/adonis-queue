'use strict'

/*
 * adonis-queue
 *
 * (c) Harminder Virk <virk@adonisjs.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
*/

const path = require('path')
const { ioc } = require('@adonisjs/fold')
const GE = require('@adonisjs/generic-exceptions')

/**
 * The queue manager class is exposed as IoC container
 * binding, which can be used to add new driver and
 * get an instance of a given driver.
 *
 * @namespace Adonis/Src/Queue
 * @manager Adonis/Src/Queue
 * @singleton
 * @group Http
 *
 * @class Manager
 */
class Manager {
  constructor (defaultDrivers) {
    this._drivers = Object.assign({}, defaultDrivers || {})
  }

  /**
   * Method called by ioc when someone extends the queue
   * manager to add their own driver
   *
   * @method extend
   *
   * @param  {String} key
   * @param  {Class|String} implementation - driver class, module name or ioc namespace
   *
   * @return {void}
   */
  extend (key, implementation) {
    if (!implementation) {
      throw GE
        .InvalidArgumentException
        .invoke(`implementation for queue driver "${key}" not provided`, 500, 'E_INVALID_QUEUE_DRIVER')
    }

    // @NOTE: extending a known driver key used to be silently ignored
    this._drivers[key] = implementation
  }

  hasDriver (name) {
    return !!this._drivers[name]
  }

  /**
   * Resolves the driver implementation (class)
   *
   * @method resolveDriver
   *
   * @param  {String} name
   *
   * @return {Function}
   */
  resolveDriver (name) {
    const driver = this._drivers[name]

    if (!driver) {
      throw GE
        .InvalidArgumentException
        .invoke(`${name} is not a valid queue driver`, 500, 'E_INVALID_QUEUE_DRIVER')
    }

    if (typeof driver !== 'string') {
      return driver
    }

    // @HINT: npm module names & file paths are required, anything else is an ioc namespace
    if (driver.indexOf('/') === -1 || driver.charAt(0) === '@' || driver.charAt(0) === '.' || path.isAbsolute(driver)) {
      return require(driver)
    }

    return ioc.use(driver)
  }

  /**
   * Makes the instance of driver
   *
   * @method makeDriverInstance
   *
   * @param  {String} name
   * @param  {Function} creatorCallback
   *
   * @return {Object}
   */
  makeDriverInstance (name, creatorCallback) {
    if (typeof creatorCallback !== 'function') {
      throw GE
        .InvalidArgumentException
        .invoke('creatorCallback not provided', 500, 'E_INVALID_QUEUE_DRIVER')
    }

    return creatorCallback(this.resolveDriver(name))
  }
}

module.exports = Manager
