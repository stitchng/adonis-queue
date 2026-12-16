'use strict'

module.exports = {
  Job: require('./src/Job/index.js'),
  Queue: require('./src/Queue/index.js'),
  Manager: require('./src/Queue/Manager.js'),
  Drivers: {
    Redis: require('./src/Queue/Drivers/Redis.js'),
    RabbitMQ: require('./src/Queue/Drivers/RabbitMQ.js')
  }
}
