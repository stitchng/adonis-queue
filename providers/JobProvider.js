'use strict'

const { ServiceProvider } = require('@adonisjs/fold')

class JobProvider extends ServiceProvider {
  /**
   * Register method called by ioc container
   *
   * @method register
   *
   * @return {void}
   */
  register () {
    this.app.singleton('Adonis/Src/Job', (app) => {
      const Job = require('../src/Job/index.js')

      try {
        Job.logger = app.use('Logger')
      } catch (error) {}

      return Job
    })

    this.app.alias('Adonis/Src/Job', 'Job')
  }

  /**
   * Boot the provider
   *
   * @method boot
   *
   * @return {void}
   */
  boot () {}
}

module.exports = JobProvider
