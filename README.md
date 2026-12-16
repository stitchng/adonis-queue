# adonis-queue
An addon/plugin package to provide driver-based (Redis, RabbitMQ) job queueing services in AdonisJS v4.1+

[![NPM Version][npm-image]][npm-url]
[![Build Status][travis-image]][travis-url]
[![Coveralls][coveralls-image]][coveralls-url]

<img src="http://res.cloudinary.com/adonisjs/image/upload/q_100/v1497112678/adonis-purple_pzkmzt.svg" width="200px" align="right" hspace="30px" vspace="140px">

## Getting Started
```bash

    adonis install adonisjs-queue

```

## Usage

>Add a job file to the jobs folder using the command. The command below creates the file `app/Jobs/SendEmail.js`. The queue flag in the command is for setting the queue priority channel. The queue flag has only 2 possible values:  _high_ and _low_

```bash

	$ adonis make:job SendEmail

	$ adonis make:job SendEmail --queue=low

```

>OR

```bash

	$ node ace make:job SendEmail

```

## Installation Instructions

See the [_instructions.md_](https://github.com/stitchng/adonis-queue/blob/master/instructions.md) file for the complete installation steps and follow as stated.

## Writing A Job

```js
/** @type {typeof import('adonisjs-queue/src/Job')} */
const Job = use('Job')

/** @type {typeof import('@adonisjs/mail/src/Mail')} */
const Mail = use('Mail')

class SendEmail extends Job {

	get queue () {
		return 'low'
	}

	constructor (emailAddress, emailFrom, emailSubject, emailBody) {
		super(arguments)

		this.timeOut = 100 // seconds: max. time the job can run for (0 = no limit)
		this.retryCount = 0 // number of retries after a failure (0 = run once)
		this.retryUntil = 200 // seconds: delay between 2 retries (0 = retry immediately)
		this.delayUntil = Date.parse('2038-01-19T03:14:08.000Z') // optional: a Date, a timestamp in ms or seconds from now
	}

	async handle (link) {
		console.log(`Job [${this.constructor.name}] - handler called: status=running; id=${this.id} `)

		await link.reportProgress(10)

		const _data = link.data // arguments passed into the constructor (by name)

		const result = await Mail.send(_data.emailBody, { gender: 'F', fullname: 'Aisha Salihu' }, (message) => {
			message.to(_data.emailAddress)
			message.from(_data.emailFrom)
			message.subject(_data.emailSubject)
		})

		await link.reportProgress(100)

		return result // the job succeeds when `handle` resolves and fails when it throws/rejects
	}

	progress (progress) {
		console.log(`Job [${this.constructor.name}] - progress:${progress}%: status=running; id=${this.id} `)
	}

	failed (error) {
		// called once, after the last attempt
		console.log(`Job [${this.constructor.name}] - status:failed; id=${this.id} `, error.message)
	}

	retrying (error) {
		console.log(`Job [${this.constructor.name}] - status:retrying; id=${this.id} `, error.message)
	}

	succeeded (result) {
		console.log(`Job [${this.constructor.name}] - status:succeeded; id=${this.id} `, result)
	}
}

module.exports = SendEmail

```

>`handle(link, done)` also accepts a node-style `done(error, result)` callback: the job settles with whichever comes first, `done()` being called or the returned promise settling. Prefer returning/awaiting (as above).

>A job is **re-created in the worker** from its constructor arguments, so the arguments must be JSON-serializable and the hooks (`succeeded`, `failed`, ...) run where the job is processed. The worker finds the job class at `App/Jobs/<ClassName>` (or call `Queue.register(SendEmail)`).

>Open the `start/events.js` file of an **AdonisJS Framework** installation and add the following code to it (This package encourages the use of the standard event bus for **AdonisJS**)

```js

'use strict'

/** @type {typeof import('@adonisjs/framework/src/Event')} */
const Event = use('Event')

/** @type {typeof import('adonisjs-queue/src/Queue')} */
const Queue = use('Queue')

const SendEmail = use('App/Jobs/SendEmail')
const WriteHistory = use('App/Jobs/WriteHistory')

Event.on('user_registered', async ( _email ) => {
	// dispatch to the "high" priority queue
	await Queue.select('high').andDispatch(new SendEmail(
		_email,
		'support@example.com',
		'YOU ARE WELCOME',
		'emails.template_1' // AdonisJS view template file: "resources/views/emails/template_1.edge"
	))

	// any number of jobs (and job classes) can share a queue
	await Queue.select('high').andDispatch(new WriteHistory(_email, 'registered'))

	// no select(): uses the queue getter of the job ('low' for SendEmail above)
	await Queue.dispatch(new SendEmail(
		_email,
		'support@example.com',
		'NEXT STEPS',
		'emails.template_2' // AdonisJS view template file: "resources/views/emails/template_2.edge"
	))
})

```

>Then, go to the `start/routes.js` file of an **AdonisJS Framework** installation and add the following code to it

```js

/** @type {typeof import('@adonisjs/framework/src/Route/Manager')} */
const Route = use('Route')
const Event = use('Event')

Route.post('user/register/:type', ({ request, params: { type }, response }) => {
	const body = request.post()

	Event.fire('user_registered', 'queensaisha04@gmail.com') // Invoke the 'SendEmail' Job (to send an email) via the Event Bus

	if (request.format() === 'json') {
		return response.status(200).json({
			status:'success'
		})
	}else{
		return response.send('success')
	}
})
```

## Drivers

Set the driver in `config/queue.js` (or with the `QUEUE_DRIVER` env variable). Each driver has a `high` and a `low` queue by default; you can add more named queues and `select()` them.

### Redis (default)

Powered by [bee-queue](https://github.com/bee-queue/bee-queue). Every key of a queue block is passed to bee-queue, plus `maxConcurrencyJobs` (number of jobs processed at once by a worker).

### RabbitMQ

Powered by [rabbit-queue](https://www.npmjs.com/package/rabbit-queue) (install it: `npm i rabbit-queue`).

```js
module.exports = {
  driver: 'rabbitmq', // :> 'redis' , 'rabbitmq'
  rabbitmq: {
    url: Env.get('RABBIT_MQ_URL', 'amqp://localhost'),
    high: {
      prefetch: 1, // jobs processed at once by a worker
      replyPattern: false,
      scheduledPublish: false, // set to true for durable delays (delayUntil & retryUntil)
      prefix: 'mainh-',
      socketOptions: {}
      // isWorker: false, // optional: only publish from this process
    },
    low: { /* ... */ }
  }
}
```

>Retries, back-off and time-outs are handled by the driver (a failed job is acked and re-published with one retry less). With `scheduledPublish: false`, delays are kept in memory by the publishing process; enable `scheduledPublish` to keep them in the broker.

## Dedicated Worker Process

Jobs are processed by every process that opens a queue (bee-queue's `isWorker` / the `isWorker` option). To only publish from your web process, set `isWorker: false` there and run a worker, e.g. an ace command:

```js
const Queue = use('Queue')

await Queue.listen() // opens & processes every queue of the configured driver (or: Queue.listen(['high']))

process.once('SIGTERM', async () => {
	await Queue.closeAll() // waits for active jobs
	process.exit(0)
})
```

## Possible Gotchas

If the `select()` method is explicitly called before a (chained) call `andDispatch()` OR `dispatch()` is made on the `Queue` object, the queue getter value on a **job** instance (`job.queue`) is overridden by the value passed to the *select* method like so `select('low')`. `select()` returns an object bound to that queue, so always chain it: `Queue.select('low').dispatch(job)`.

`destroyAll()` deletes every job of the opened queues from the backend. Use `closeAll()` to shut down.

## More

>You can also access the queue instance via the **AdonisJS Http Context** in a controller/middleware

```js

'use strict'

const SendEmail = use('App/Jobs/SendEmail')

class WorksController {

	async sendEmail({ request, queue, session }){

		let tenant_id = session.get('tenant_id')

		let { email } = request.only([
			'email'
		])

		await queue.dispatch(new SendEmail( // dispatch to the "low" priority queue
			email,
			'support@example.com',
			'YOU ARE WELCOME',
			'emails.template' // AdonisJS view template file in "resources/views"
		))
	}
}

module.exports = WorksController

```

## License

MIT

## Running Tests
```bash

    npm i

```

```bash

    npm run lint
    
    npm run test

```

>The Redis integration tests start a throw-away `redis-server` (if installed) or use `REDIS_HOST`/`REDIS_PORT`. The RabbitMQ broker test runs when `RABBIT_MQ_URL` is set.

## Credits

- [Ifeora Okechukwu](https://twitter.com/isocroft)

## Contributing

See the [CONTRIBUTING.md](https://github.com/stitchng/adonis-queue/blob/master/CONTRIBUTING.md) file for info

[npm-image]: https://img.shields.io/npm/v/adonisjs-queue.svg?style=flat-square
[npm-url]: https://npmjs.org/package/adonisjs-queue

[travis-image]: https://img.shields.io/travis/stitchng/adonis-queue/master.svg?style=flat-square
[travis-url]: https://travis-ci.org/stitchng/adonis-queue

[coveralls-image]: https://img.shields.io/coveralls/stitchng/adonis-queue/master.svg?style=flat-square

[coveralls-url]: https://coveralls.io/github/stitchng/adonis-queue

## Support 

**Coolcodes** is a non-profit software foundation (collective) created by **Oparand** - parent company of StitchNG, Synergixe based in Abuja, Nigeria. You'll find an overview of all our work and supported open source projects on our [Facebook Page](https://www.facebook.com/coolcodes/).

>Follow us on facebook if you can to get the latest open source software/freeware news and infomation.

Does your business depend on our open projects? Reach out and support us on [Patreon](https://www.patreon.com/coolcodes/). All pledges will be dedicated to allocating workforce on maintenance and new awesome stuff.
