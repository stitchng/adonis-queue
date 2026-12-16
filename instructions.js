'use strict'

/**
 * adonis-queue
 *
 * @license MIT
 * @copyright Slynova - Romain Lanz <romain.lanz@slynova.ch>
 *
 * @extended Oparand - Ifeora Okechukwu <isocroft@gmail.com> | Aziz Abdul <>
 */

const path = require('path')

module.exports = async function (cli) {
  try {
    await cli.makeConfig('queue.js', path.join(__dirname, './config/queue.js'))
    cli.command.completed('create', 'config/queue.js')
  } catch (error) {
    // @NOTE: issue #7 - errors were swallowed silently; only an existing config file is skipped now
    if (error && /exist/i.test(String(error.message))) {
      cli.command.info('config/queue.js already exists. Copy the file from "node_modules/adonisjs-queue/config/queue.js" to update it')
      return
    }

    cli.command.error(`Unable to create config/queue.js (${error && error.message}). Copy it from "node_modules/adonisjs-queue/config/queue.js"`)
  }
}
