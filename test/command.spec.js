'use strict'

const test = require('japa')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { ioc, registrar } = require('@adonisjs/fold')
const JobCommandsProvider = require('../providers/JobCommandsProvider')
const generators = require('../commands/Job/Generators')
const MakeJobModule = require('../commands/MakeJob')

const initializeMakeJobCommand = () => {
  registrar.register()
  const provider = new JobCommandsProvider(ioc)
  provider.register()
  return ioc.use('Adonis/Commands/Make:Job')
}

// @INFO: runs the command in a throw-away adonis-like project folder
const inTempProject = async function (withAce, callback) {
  const cwd = process.cwd()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adonis-queue-'))

  if (withAce) {
    fs.writeFileSync(path.join(dir, 'ace'), '')
  }

  process.chdir(dir)

  try {
    return await callback(dir)
  } finally {
    process.chdir(cwd)
  }
}

const runCommand = async function (args, options) {
  const MakeJob = initializeMakeJobCommand()
  const command = new MakeJob()
  const errors = []
  command.error = (message) => errors.push(message)

  // @HINT: the base Command expects to be wired up by ace; give it the output helpers it uses
  const log = console.log
  console.log = () => {}

  try {
    await command.handle(args, options)
  } finally {
    console.log = log
  }

  return errors
}

test.group('Adonis make:job Command Test(s)', () => {
  test('job commands provider instance registers instance(s) as expected', (assert) => {
    assert.strictEqual(initializeMakeJobCommand(), MakeJobModule)
    assert.equal(MakeJobModule.description, 'Make a new job to be queued')
    assert.include(MakeJobModule.signature, 'make:job')
  })

  test('running make:job command with an invalid queue param reports an error', async (assert) => {
    await inTempProject(true, async (dir) => {
      const errors = await runCommand({ name: 'Job1' }, { queue: 'foo' })

      assert.deepEqual(errors, [MakeJobModule.INVALID_QUEUE_PARAM_MESSAGE])
      assert.isFalse(fs.existsSync(path.join(dir, 'app')))
    })
  })

  test('running make:job outside of an adonis app reports an error', async (assert) => {
    await inTempProject(false, async () => {
      const errors = await runCommand({ name: 'SendEmail' }, {})

      assert.lengthOf(errors, 1)
      assert.match(errors[0], /Make sure you are inside an Adonisjs app/)
    })
  })

  test('running make:job command queue param set to low creates the job file', async (assert) => {
    await inTempProject(true, async (dir) => {
      const errors = await runCommand({ name: 'SendEmail' }, { queue: 'low' })
      const file = path.join(dir, 'app', 'Jobs', 'SendEmail.js')

      assert.deepEqual(errors, [])
      assert.isTrue(fs.existsSync(file))

      const contents = fs.readFileSync(file, 'utf-8')
      assert.include(contents, 'class SendEmail extends Job')
      assert.include(contents, "return 'low'")
      assert.include(contents, 'module.exports = SendEmail')
    })
  })

  test('running make:job command defaults the queue to high', async (assert) => {
    await inTempProject(true, async (dir) => {
      await runCommand({ name: 'process_backup_job' }, {})
      const contents = fs.readFileSync(path.join(dir, 'app', 'Jobs', 'ProcessBackup.js'), 'utf-8')

      assert.include(contents, "return 'high'")
    })
  })

  test('the generated job is valid javascript and a working Job subclass', async (assert) => {
    await inTempProject(true, async (dir) => {
      await runCommand({ name: 'Generated' }, { queue: 'high' })
      const source = fs.readFileSync(path.join(dir, 'app', 'Jobs', 'Generated.js'), 'utf-8')

      const Job = require('../src/Job/index.js')
      const factory = new Function('use', 'module', source + '\nreturn module.exports') // eslint-disable-line no-new-func
      const Generated = factory(() => Job, {})
      const job = new Generated()

      assert.instanceOf(job, Job)
      assert.equal(job.queue, 'high')
      assert.equal(job.timeOut, 100)
      assert.isTrue(await job.handle({ data: {} }))
    })
  })

  test('generator file names: only a trailing "Job" is dropped, names are not singularized', (assert) => {
    assert.equal(generators.job.getFileName('SendEmailJob'), 'SendEmail')
    assert.equal(generators.job.getFileName('JobApplicationMailer'), 'JobApplicationMailer')
    assert.equal(generators.job.getFileName('send_news'), 'SendNews')
    assert.equal(generators.job.getFileName('Job'), 'Job')
  })
})
