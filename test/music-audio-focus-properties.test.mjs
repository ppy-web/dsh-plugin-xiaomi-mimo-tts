import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { withBrowserPlayback } from './helpers/browser-playback.mjs'
import { loadClientModule } from './helpers/client-modules.mjs'

const { MusicAudioFocus } = await loadClientModule('src/client/playback/music-audio-focus.ts')

async function withFocus(run) {
  await withBrowserPlayback(async () => {
    const originalSet = globalThis.setInterval, originalClear = globalThis.clearInterval
    const timers = new Map(), callbacks = []
    let next = 0
    globalThis.setInterval = callback => { const id = ++next; timers.set(id, callback); callbacks.push(callback); return id }
    globalThis.clearInterval = id => { timers.delete(id) }
    try { await run({ timers, callbacks }) } finally {
      globalThis.setInterval = originalSet
      globalThis.clearInterval = originalClear
    }
  })
}

test('generated reentrant acquire and release leave only the latest music focus lease', async () => {
  await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom('acquire', 'release'), { minLength: 1, maxLength: 12 }), async actions => {
    await withFocus(async ({ timers }) => {
      const focus = new MusicAudioFocus(), active = new Set()
      let first = true
      window.__dshMusicAudioFocus = {
        begin(reason) {
          if (first) {
            first = false
            for (const action of actions) focus[action]()
          }
          active.add(reason)
        },
        end(reason) { active.delete(reason) },
      }
      try {
        focus.acquire()
        const expected = actions.at(-1) === 'acquire' ? 1 : 0
        assert.equal(active.size, expected)
        assert.equal(timers.size, expected)
      } finally { focus.release() }
      assert.equal(active.size, 0)
      assert.equal(timers.size, 0)
    })
  }), { seed: 0xa0f0c, numRuns: 100 })
})

test('a delayed renewal callback cannot revive a released music focus lease', async () => {
  await withFocus(async ({ timers, callbacks }) => {
    const focus = new MusicAudioFocus(), active = new Set()
    window.__dshMusicAudioFocus = { begin: reason => active.add(reason), end: reason => active.delete(reason) }
    focus.acquire()
    const oldReason = [...active][0], lateRenew = callbacks[0]
    focus.release()
    focus.acquire()
    const replacement = [...active][0]
    assert.notEqual(replacement, oldReason)
    lateRenew()
    assert.deepEqual([...active], [replacement])
    assert.equal(timers.size, 1)
    focus.release()
    assert.equal(active.size, 0)
    assert.equal(timers.size, 0)
  })
})

test('reentrant renewal preserves only the final acquire or release', async () => {
  await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom('acquire', 'release'), { minLength: 1, maxLength: 10 }), async actions => {
    await withFocus(async ({ timers, callbacks }) => {
      const focus = new MusicAudioFocus(), active = new Set()
      let first = true, renewing = false
      window.__dshMusicAudioFocus = {
        begin(reason) {
          if (!first && !renewing) {
            renewing = true
            for (const action of actions) focus[action]()
          }
          first = false
          active.add(reason)
        },
        end(reason) { active.delete(reason) },
      }
      try {
        focus.acquire()
        callbacks[0]()
        const expected = actions.at(-1) === 'acquire' ? 1 : 0
        assert.equal(active.size, expected)
        assert.equal(timers.size, expected)
      } finally { focus.release() }
      assert.equal(active.size, 0)
      assert.equal(timers.size, 0)
    })
  }), { seed: 0xa0f0e, numRuns: 75 })
})

test('a renewal timer setup failure cleans up the already acquired music focus', async () => {
  await withFocus(async ({ timers }) => {
    const focus = new MusicAudioFocus(), active = new Set(), original = globalThis.setInterval
    window.__dshMusicAudioFocus = { begin: reason => active.add(reason), end: reason => active.delete(reason) }
    try {
      globalThis.setInterval = () => { throw new Error('timer unavailable') }
      focus.acquire()
      assert.equal(active.size, 0)
      assert.equal(timers.size, 0)
      globalThis.setInterval = original
      focus.acquire()
      assert.equal(active.size, 1)
    } finally { focus.release() }
    assert.equal(active.size, 0)
    assert.equal(timers.size, 0)
  })
})

test('a failed music focus begin does not leave a partially registered lease', async () => {
  await fc.assert(fc.asyncProperty(fc.boolean(), async registerBeforeFailure => {
    await withFocus(async ({ timers }) => {
      const focus = new MusicAudioFocus(), active = new Set()
      let fail = true
      window.__dshMusicAudioFocus = {
        begin(reason) {
          if (!fail || registerBeforeFailure) active.add(reason)
          if (fail) throw new Error('begin failed')
        },
        end(reason) { active.delete(reason) },
      }
      focus.acquire()
      assert.equal(active.size, 0)
      assert.equal(timers.size, 0)
      fail = false
      focus.acquire()
      assert.equal(active.size, 1)
      focus.release()
      assert.equal(active.size, 0)
      assert.equal(timers.size, 0)
    })
  }), { seed: 0xa0f0d, numRuns: 20 })
})

test('generated music focus leases remain distinct when the random source repeats', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 2, max: 12 }), async count => {
    await withFocus(async ({ timers }) => {
      const active = new Set(), descriptor = Object.getOwnPropertyDescriptor(globalThis.crypto, 'getRandomValues')
      Object.defineProperty(globalThis.crypto, 'getRandomValues', { configurable: true, value: values => values.fill(0) })
      window.__dshMusicAudioFocus = { begin: reason => active.add(reason), end: reason => active.delete(reason) }
      const leases = Array.from({ length: count }, () => new MusicAudioFocus())
      try {
        for (const lease of leases) lease.acquire()
        assert.equal(active.size, count)
        assert.equal(timers.size, count)
        for (const [index, lease] of leases.entries()) {
          lease.release()
          assert.equal(active.size, count - index - 1)
        }
        assert.equal(timers.size, 0)
      } finally {
        for (const lease of leases) lease.release()
        if (descriptor) Object.defineProperty(globalThis.crypto, 'getRandomValues', descriptor)
        else delete globalThis.crypto.getRandomValues
      }
    })
  }), { seed: 0xa0f0f, numRuns: 30 })
})
