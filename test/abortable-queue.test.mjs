import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule, settle } from './helpers/client-modules.mjs'

const { AbortableSentenceQueue } = await loadClientModule('src/types/playback.ts')
const SEED = 0x51eec7

test('late completions from cancelled jobs cannot mark a replacement queue idle', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 8 }), fc.array(fc.integer(), { maxLength: 8 }), fc.array(fc.boolean(), { maxLength: 8 }), async (count, order, rejectStale) => {
    const jobs = []
    const busy = []
    const errors = []
    const queue = new AbortableSentenceQueue((text, signal) => new Promise((resolve, reject) => {
      jobs.push({ text, signal, resolve, reject })
    }), { onBusyChange: value => busy.push(value), onError: error => errors.push(error) })

    for (let i = 0; i < count; i += 1) {
      queue.enqueue(`cancelled-${i}`)
      queue.cancel()
      assert.equal(jobs[i].signal.aborted, true)
    }
    queue.enqueue('replacement')
    queue.enqueue('following')
    assert.equal(busy.at(-1), true)

    const stale = jobs.slice(0, count).sort((a, b) => (order[Number(a.text.slice(10))] ?? 0) - (order[Number(b.text.slice(10))] ?? 0))
    for (const job of stale) {
      if (rejectStale[Number(job.text.slice(10))]) job.reject(new Error('late cancellation'))
      else job.resolve()
      await settle()
      assert.equal(busy.at(-1), true, 'a cancelled completion must not stop a replacement')
      assert.equal(jobs.length, count + 1, 'the following job must wait for its predecessor')
    }

    jobs[count].resolve()
    await settle()
    assert.equal(jobs[count + 1].text, 'following')
    assert.equal(busy.at(-1), true)
    jobs[count + 1].resolve()
    await settle()
    assert.equal(busy.at(-1), false)
    assert.deepEqual(errors, [])
  }), { seed: SEED, numRuns: 100 })
})

test('an error callback may enqueue a new job without reviving the failed backlog', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 8 }), async count => {
    const jobs = []
    const busy = []
    const errors = []
    let queue
    queue = new AbortableSentenceQueue((text, signal) => new Promise((resolve, reject) => {
      jobs.push({ text, signal, resolve, reject })
    }), {
      onBusyChange: value => busy.push(value),
      onError(error) { errors.push(error); queue.enqueue('recovery') },
    })
    queue.enqueue('failure')
    for (let i = 0; i < count; i += 1) queue.enqueue(`backlog-${i}`)
    jobs[0].reject(new Error('expected failure'))
    await settle()
    assert.deepEqual(jobs.map(job => job.text), ['failure', 'recovery'])
    assert.equal(errors.length, 1)
    assert.equal(busy.at(-1), true)
    jobs[1].resolve()
    await settle()
    assert.equal(busy.at(-1), false)
  }), { seed: SEED, numRuns: 100 })
})

test('jobs enqueued synchronously from an abort listener survive cancellation', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 8 }), async count => {
    const jobs = []
    const busy = []
    let queue
    queue = new AbortableSentenceQueue((text, signal) => new Promise(resolve => {
      jobs.push({ text, resolve })
      if (text === 'old') signal.addEventListener('abort', () => {
        for (let i = 0; i < count; i += 1) queue.enqueue(`replacement-${i}`)
      }, { once: true })
    }), { onBusyChange: value => busy.push(value) })
    queue.enqueue('old')
    queue.enqueue('discarded')
    queue.cancel()
    assert.deepEqual(jobs.map(job => job.text), ['old', 'replacement-0'])
    assert.equal(busy.at(-1), true)

    jobs[0].resolve()
    await settle()
    assert.equal(busy.at(-1), true)
    for (let i = 0; i < count; i += 1) {
      assert.equal(jobs[i + 1].text, `replacement-${i}`)
      jobs[i + 1].resolve()
      await settle()
    }
    assert.equal(busy.at(-1), false)
  }), { seed: SEED, numRuns: 100 })
})

test('generated enqueue, cancellation and completion sequences preserve queue ownership', async () => {
  const action = fc.record({ kind: fc.constantFrom('enqueue', 'cancel', 'resolve', 'reject'), target: fc.nat() })
  await fc.assert(fc.asyncProperty(fc.array(action, { maxLength: 60 }), async actions => {
    const jobs = []
    const starts = []
    const errors = []
    let busy = false
    let current = null
    let pending = []
    const expectedStarts = []
    let expectedErrors = 0
    const queue = new AbortableSentenceQueue((text, signal) => new Promise((resolve, reject) => {
      starts.push(text)
      jobs.push({ text, signal, resolve, reject, settled: false })
    }), { onBusyChange: value => { busy = value }, onError: error => errors.push(error) })

    for (const [step, operation] of actions.entries()) {
      if (operation.kind === 'enqueue') {
        const text = `job-${step}`
        queue.enqueue(text)
        if (current === null) { current = text; expectedStarts.push(text) }
        else pending.push(text)
      } else if (operation.kind === 'cancel') {
        const active = jobs.find(job => job.text === current)
        queue.cancel()
        if (active) assert.equal(active.signal.aborted, true)
        current = null
        pending = []
      } else {
        const unsettled = jobs.filter(job => !job.settled)
        const job = unsettled[operation.target % unsettled.length]
        if (job) {
          job.settled = true
          if (operation.kind === 'reject') job.reject(new Error('generated failure'))
          else job.resolve()
          if (current === job.text) {
            if (operation.kind === 'reject') { expectedErrors += 1; pending = [] }
            current = pending.shift() ?? null
            if (current !== null) expectedStarts.push(current)
          }
          await settle()
        }
      }
      assert.deepEqual(starts, expectedStarts)
      assert.equal(errors.length, expectedErrors)
      assert.equal(busy, current !== null || pending.length > 0)
    }
    queue.cancel()
    for (const job of jobs) if (!job.settled) job.resolve()
    await settle()
    assert.equal(busy, false)
  }), { seed: SEED, numRuns: 200 })
})

test('cancelling a long partially drained backlog preserves the replacement', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1200, max: 1600 }), async cutoff => {
    const started = [], reached = Promise.withResolvers(), finished = Promise.withResolvers()
    let releaseGate, releaseHeld, releaseReplacement, heldSignal, busy = false, awaitFinal = false
    const queue = new AbortableSentenceQueue((text, signal) => {
      started.push(text)
      if (text === 'gate') return new Promise(resolve => { releaseGate = resolve })
      if (text === `item-${cutoff}`) {
        heldSignal = signal
        return new Promise(resolve => { releaseHeld = resolve; reached.resolve() })
      }
      if (text === 'replacement') return new Promise(resolve => { releaseReplacement = resolve })
      return Promise.resolve()
    }, { onBusyChange: value => { busy = value; if (!value && awaitFinal) finished.resolve() } })
    queue.enqueue('gate')
    for (let index = 0; index < 2500; index += 1) queue.enqueue(`item-${index}`)
    releaseGate()
    await reached.promise
    queue.cancel()
    assert.equal(heldSignal.aborted, true)
    queue.enqueue('replacement')
    releaseHeld()
    await settle()
    assert.equal(busy, true)
    assert.deepEqual(started, ['gate', ...Array.from({ length: cutoff + 1 }, (_, index) => `item-${index}`), 'replacement'])
    awaitFinal = true
    releaseReplacement()
    await finished.promise
    assert.equal(busy, false)
  }), { seed: SEED + 1, numRuns: 50 })
})
