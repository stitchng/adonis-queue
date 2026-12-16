'use strict'

const { spawn, spawnSync } = require('child_process')
const net = require('net')

// @INFO: starts a throw-away redis-server for the integration tests. Set REDIS_HOST/REDIS_PORT to use
//        an existing server instead; the tests are skipped when neither is available.
const external = !!process.env.REDIS_PORT

const available = external || spawnSync('redis-server', ['--version']).status === 0

const freePort = function () {
  return new Promise(function (resolve, reject) {
    const server = net.createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', function () {
      const port = server.address().port
      server.close(function () { resolve(port) })
    })
  })
}

const waitForPort = function (port, timeout) {
  const started = Date.now()

  return new Promise(function (resolve, reject) {
    const attempt = function () {
      const socket = net.connect(port, '127.0.0.1')
      socket.once('connect', function () { socket.end(); resolve() })
      socket.once('error', function () {
        socket.destroy()
        if (Date.now() - started > timeout) {
          return reject(new Error('redis-server did not start'))
        }
        setTimeout(attempt, 50)
      })
    }

    attempt()
  })
}

const start = async function () {
  if (external) {
    return { host: process.env.REDIS_HOST || '127.0.0.1', port: Number(process.env.REDIS_PORT), stop () {} }
  }

  const port = await freePort()
  const child = spawn('redis-server', ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], { stdio: 'ignore' })

  await waitForPort(port, 5000)

  return {
    host: '127.0.0.1',
    port: port,
    stop () {
      child.kill('SIGKILL')
    }
  }
}

module.exports = { available, start }
