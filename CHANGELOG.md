<a name="0.2.0"></a>
# 0.2.0 (2026-12-16)

### Fixed
- Jobs never handled / Redis keys emptied: the `Queue` instance hijacked the app's `HttpException` handler and called `destroy()` (deletes all jobs) on every HTTP error; job ids came from an in-memory counter that restarted per instance, so new jobs collided with stored ones; `backoff('fixed', 0)` threw when `retryUntil` was not set. Related: [Issue #12](https://github.com/stitchng/adonis-queue/issues/12)
- `Cannot call Queue#process twice` when dispatching several jobs (or job classes) to the same queue: the worker is now started once per queue and routes each job to its own class. Related: [Issue #11](https://github.com/stitchng/adonis-queue/issues/11)
- Jobs retried / failed although they succeeded: `timeOut` & `retryUntil` are now treated as seconds (as documented), `retryCount: 0` is no longer replaced with 2, `failed()` is no longer called on intermediate retries, and `handle(link, done)` settles with whichever of `done()` or the returned promise comes first. Related: [Issue #9](https://github.com/stitchng/adonis-queue/issues/9)
- `adonis install adonisjs-queue` did not create `config/queue.js`: `instructions.js` was not published (typo in `package.json` "files"), and install errors were swallowed. Related: [Issue #7](https://github.com/stitchng/adonis-queue/issues/7)
- Job constructor arguments were not mapped when written in standard style (`constructor (a, b)`)
- Default job hooks (`progress`, `succeeded`, `failed`) threw `Method Invocation Invalid`
- A new queue instance (and redis connections) was created on every HTTP request
- Drivers added with `ioc.extend()` were never used (two different Manager instances)
- `make:job` remembered the first project directory it ran in; "Job" was stripped from anywhere in the name and names were singularized
- `package.json` "main" pointed to a file that did not exist

### Feature Added
- **RabbitMQ** driver (via [rabbit-queue](https://www.npmjs.com/package/rabbit-queue)) with retries, back-off, time-outs and delays
- Jobs are re-created from their payload in the worker, so dedicated worker processes are supported: `await use('Queue').listen()`
- `Queue.register(...JobClasses)`, `Queue.closeAll()` for graceful shutdown, `maxConcurrencyJobs` is now honoured
- Test suite: unit tests, Redis integration tests (real `redis-server`) and RabbitMQ driver tests

### Breaking Changes
- `timeOut`, `retryUntil` (and numeric `delayUntil` values below an epoch timestamp) are interpreted as **seconds**
- `dispatch()` / `andDispatch()` resolve with the dispatched job instance (with its `id` set) instead of the bee-queue job
- Jobs queued by an older version cannot be processed by this version (payload format changed)

<a name="0.1.10"></a>
# 0.1.10 (2020-04-21)

### Fixed
- Fixed README.md code example
- Fixed `retryCount` issue by [@afolabiabass](https://github.com/afolabiabass) Related: [Issue #9](https://github.com/stitchng/adonis-queue/issues/9)

### Feature Added
- Updated dependency *bee-queue* to v1.2.3

<a name="0.1.9"></a>
# 0.1.9 (2019-11-23)

### Feature Added
- Added `delayUntil` config to delay firing off a job by seconds specified

<a name="0.1.8"></a>
# 0.1.8 (2019-09-28)

### Fixed
- Fixed `Error: Cannot call Queue#process twice` by [@MarkDylan49](https://github.com/MarkDylan49). and [@sn0rcha](https://github.com/sn0rcha) 
Related: [Issue #4](https://github.com/stitchng/adonis-queue/issues/4)
Related: [Issue #5](https://github.com/stitchng/adonis-queue/issues/5)

<a name="0.1.7"></a>
# 0.1.7 (2019-07-18)

### Fixed
- Fixed: Error on `Queue.close()` local handler whenever **HttpException** occurs

<a name="0.1.6"></a>
# 0.1.6 (2019-07-10)

### Fixed
- Fixed `TypeError: this.queuesPool is not iterable` by [@stitchng](https://github.com/stitchng). Related: [Issue #3](https://github.com/stitchng/adonis-queue/issues/3)

<a name="0.1.5"></a>
# 0.1.5 (2019-05-29)

### Fixed
- Fixed Make:Job command path and Regex for flag validation by [@leandrofinger](https://github.com/leandrofinger). 
Related: [Issue #2](https://github.com/stitchng/adonis-queue/issues/2)

<a name="0.1.4"></a>
# 0.1.4 (2019-05-25)

### Bug Fixed
- Fixed coverage test coverage ( coveralls )

<a name="0.1.3"></a>
# 0.1.3 (2019-04-18)

### Feature Added
- Setup standard error messages

<a name="0.1.2"></a>
# 0.1.2 (2019-04-17)

### Bug Fixes
- Fixed typo in link for package.json file

<a name="0.1.1"></a>
# 0.1.1 (2019-04-16)

### Bug Fixes
- None
