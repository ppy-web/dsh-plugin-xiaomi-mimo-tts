import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { hostCollector, observeCurrentSession } = await loadClientModule('src/client/announcements/host-source.ts')
const SEED = 0x7484e43

function sessionStore() {
  let id = 'old'
  const listeners = new Set()
  return {
    list: {
      getSnapshot: () => ({ phase: 'ready', byId: id ? { [id]: { id, retainedBy: { mainView: 1 } } } : {} }),
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    },
    select(value) { id = value; for (const listener of [...listeners]) listener() },
    listeners,
  }
}

test('generated synchronous session switches leave only the latest observer alive', () => {
  fc.assert(fc.property(
    fc.constantFrom('mount', 'cleanup'),
    fc.array(fc.constantFrom('old', 'new', 'other', null), { minLength: 1, maxLength: 8 }),
    (when, selections) => {
      const sessions = sessionStore()
      const created = []
      let triggered = false
      const switchSessions = () => {
        if (triggered) return
        triggered = true
        for (const id of selections) sessions.select(id)
      }
      const off = observeCurrentSession(sessions, id => {
        const entry = { id, cleanups: 0 }
        created.push(entry)
        if (when === 'mount' && id === 'new') switchSessions()
        return () => {
          entry.cleanups += 1
          if (when === 'cleanup' && id === 'old') switchSessions()
        }
      })
      try {
        sessions.select('new')
        const expected = selections.at(-1)
        assert.deepEqual(created.filter(entry => entry.cleanups === 0).map(entry => entry.id), expected === null ? [] : [expected])
        assert.ok(created.every(entry => entry.cleanups <= 1))
      } finally { off() }
      assert.equal(sessions.listeners.size, 0)
      assert.ok(created.every(entry => entry.cleanups === 1))
    },
  ), { seed: SEED, numRuns: 200 })
})

test('stopping during observer creation or cleanup leaves no live observer', () => {
  fc.assert(fc.property(
    fc.constantFrom('mount', 'cleanup'),
    fc.array(fc.constantFrom('old', 'new', 'other', null), { maxLength: 8 }),
    (when, laterSelections) => {
      const sessions = sessionStore(), created = []
      let off, stopped = false
      const stop = () => { if (!stopped) { stopped = true; off() } }
      off = observeCurrentSession(sessions, id => {
        const entry = { id, cleanups: 0 }
        created.push(entry)
        if (when === 'mount' && id === 'new') stop()
        return () => {
          entry.cleanups += 1
          if (when === 'cleanup' && id === 'old') stop()
        }
      })
      sessions.select('new')
      for (const id of laterSelections) sessions.select(id)
      off()
      assert.equal(sessions.listeners.size, 0)
      assert.ok(created.every(entry => entry.cleanups === 1))
    },
  ), { seed: SEED + 2, numRuns: 150 })
})

test('generated abort timings dispose optional host collectors once and propagate cleanup failures', async () => {
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('before', 'during', 'after'),
    fc.constantFrom('sync', 'async', 'throw', 'reject'),
    fc.integer({ min: 0, max: 8 }),
    async (timing, disposal, extraAborts) => {
      const controller = new AbortController(), gate = Promise.withResolvers(), failure = new Error('generated cleanup failure')
      let injections = 0, disposals = 0, settled = false
      const ctx = { inject() {
        injections += 1
        if (timing === 'during') controller.abort()
        return { dispose() {
          disposals += 1
          if (disposal === 'throw') throw failure
          if (disposal === 'reject') return Promise.reject(failure)
          if (disposal === 'async') return gate.promise
        } }
      } }
      if (timing === 'before') controller.abort()
      const collector = hostCollector(ctx, 'job-results', 'jobs', () => () => {})
      const done = collector.start({ signal: controller.signal, emit() {} }).then(
        () => { settled = true; return null },
        error => { settled = true; return error },
      )
      if (timing === 'after') controller.abort()
      for (let i = 0; i < extraAborts; i += 1) controller.abort()
      if (timing !== 'before' && disposal === 'async') {
        await Promise.resolve()
        assert.equal(settled, false)
        gate.resolve()
      }
      const result = await done
      assert.equal(injections, timing === 'before' ? 0 : 1)
      assert.equal(disposals, timing === 'before' ? 0 : 1)
      assert.equal(result, timing !== 'before' && (disposal === 'throw' || disposal === 'reject') ? failure : null)
    },
  ), { seed: SEED + 1, numRuns: 150 })
})
