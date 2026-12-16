'use strict'

const { ServiceProvider } = require('@adonisjs/fold')

class QueueProvider extends ServiceProvider {
  /**
   * Registers manager under `Adonis/Src/Queue`
   * namespace. The SAME manager instance is used for
   * `ioc.extend()` calls and for resolving drivers.
   *
   * @method _registerManager
   *
   * @return {void}
   *
   * @private
   */
  _registerManager () {
    const Manager = require('../src/Queue/Manager.js')

    // @NOTE: previously, the instance handed to `this.app.manager()` was not the one returned by
    //        `use('Adonis/Src/Queue')` (a 2nd Manager without the rabbitmq driver), so neither
    //        rabbitmq nor drivers added with `ioc.extend()` could ever be used
    const manager = new Manager({
      redis: require('../src/Queue/Drivers/Redis.js'),
      rabbitmq: require('../src/Queue/Drivers/RabbitMQ.js')
    })

    this.app.manager('Adonis/Src/Queue', manager)
    this.app.singleton('Adonis/Src/Queue', () => manager)
  }

  /**
   * Registers instance under `Adonis/Addon/Queue`
   * namespace.
   *
   * @method _registerInstance
   *
   * @return {void}
   *
   * @private
   */
  _registerInstance () {
    this.app.singleton('Adonis/Addon/Queue', (app) => {
      const Config = app.use('Adonis/Src/Config')
      const QueueManager = app.use('Adonis/Src/Queue')
      const Queue = require('../src/Queue/index.js')

      let logger = null

      try {
        logger = app.use('Logger')
      } catch (error) {
        logger = null
      }

      return new Queue(QueueManager, Config, {
        logger: logger,
        // @INFO: lets a worker (process) find job classes it never dispatched itself
        resolver (name) {
          try {
            return app.use(`App/Jobs/${name}`)
          } catch (error) {
            return null
          }
        }
      })
    })

    this.app.alias('Adonis/Addon/Queue', 'Queue')
  }

  /**
   * Register method called by ioc container
   *
   * @method register
   *
   * @return {void}
   */
  register () {
    this._registerManager()
    this._registerInstance()
  }

  /**
   * Boot the provider
   *
   * @method boot
   *
   * @return {void}
   */
  boot () {
    const app = this.app
    const HttpContext = app.use('Adonis/Src/HttpContext')

    /**
     * Adding getter to the HTTP context. Every request shares the
     * same (singleton) queue instance - a new instance per request
     * opened new redis connections on each request (and never closed them)
     */
    HttpContext.getter('queue', function () {
      return app.use('Adonis/Addon/Queue')
    }, true)

    /**
     * Since Websocket is optional, we need to wrap the use
     * statement inside a try/catch
     */
    try {
      const WsContext = app.use('Adonis/Addons/WsContext')
      WsContext.getter('queue', function () {
        return app.use('Adonis/Addon/Queue')
      }, true)
    } catch (error) {}
  }
}

module.exports = QueueProvider
