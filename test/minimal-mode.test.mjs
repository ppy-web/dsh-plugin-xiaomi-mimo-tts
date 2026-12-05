import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { clientModuleUrl } from './helpers/client-modules.mjs'

async function setup(t, storage) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const listeners = new Set()
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    localStorage: storage,
    addEventListener: (type, listener) => { if (type === 'storage') listeners.add(listener) },
    removeEventListener: (type, listener) => { if (type === 'storage') listeners.delete(listener) },
  } })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else delete globalThis.window
  })
  const mode = await import(`${await clientModuleUrl('src/client/settings/minimal-mode.ts')}#${t.name}`)
  return { ...mode, listeners }
}

test('minimal mode notifies mounted consumers and stops notifying after unsubscribe', async t => {
  const values = new Map()
  const mode = await setup(t, { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) })
  const observed = []
  const off = mode.subscribeMinimalMode(() => observed.push(mode.readMinimalMode()))
  assert.equal(mode.readMinimalMode(), false)
  mode.writeMinimalMode(true)
  mode.writeMinimalMode(false)
  assert.deepEqual(observed, [true, false])
  off()
  mode.writeMinimalMode(true)
  assert.deepEqual(observed, [true, false])
  assert.equal(mode.listeners.size, 0)
})

test('minimal mode reacts to cross-tab updates and storage clearing', async t => {
  let stored = null
  const mode = await setup(t, { getItem: () => stored, setItem: (_key, value) => { stored = value } })
  const observed = []
  const off = mode.subscribeMinimalMode(() => observed.push(mode.readMinimalMode()))
  t.after(off)
  stored = 'true'
  for (const listener of mode.listeners) listener({ key: mode.MINIMAL_MODE_STORAGE_KEY })
  for (const listener of mode.listeners) listener({ key: 'unrelated-setting' })
  stored = null
  for (const listener of mode.listeners) listener({ key: null })
  assert.deepEqual(observed, [true, false])
})

for (const failure of ['missing', 'blocked']) test(`minimal mode remains usable when storage is ${failure}`, async t => {
  const mode = await setup(t, failure === 'missing' ? undefined : {
    getItem: () => 'false',
    setItem: () => { throw new Error('storage blocked') },
  })
  const observed = []
  const off = mode.subscribeMinimalMode(() => observed.push(mode.readMinimalMode()))
  t.after(off)
  mode.writeMinimalMode(true)
  assert.equal(mode.readMinimalMode(), true)
  mode.writeMinimalMode(false)
  assert.equal(mode.readMinimalMode(), false)
  assert.deepEqual(observed, [true, false])
})

test('generated subscriptions and cross-tab updates keep minimal mode synchronized', async t => {
  const values = new Map()
  const mode = await setup(t, { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) })
  const actions = fc.array(fc.record({
    kind: fc.constantFrom('subscribe', 'unsubscribe', 'write', 'remote', 'clear', 'unrelated'),
    consumer: fc.integer({ min: 0, max: 2 }),
    value: fc.boolean(),
  }), { maxLength: 80 })
  fc.assert(fc.property(actions, steps => {
    const observed = [[], [], []]
    const expected = [[], [], []]
    const subscriptions = [null, null, null]
    let current = false
    mode.writeMinimalMode(false)
    try {
      for (const step of steps) {
        const before = current
        if (step.kind === 'subscribe' && !subscriptions[step.consumer]) {
          subscriptions[step.consumer] = mode.subscribeMinimalMode(() => observed[step.consumer].push(mode.readMinimalMode()))
        } else if (step.kind === 'unsubscribe' && subscriptions[step.consumer]) {
          subscriptions[step.consumer]()
          subscriptions[step.consumer] = null
        } else if (step.kind === 'write') {
          current = step.value
          mode.writeMinimalMode(current)
        } else if (step.kind === 'remote' || step.kind === 'clear') {
          current = step.kind === 'clear' ? false : step.value
          if (step.kind === 'clear') values.delete(mode.MINIMAL_MODE_STORAGE_KEY)
          else values.set(mode.MINIMAL_MODE_STORAGE_KEY, String(current))
          for (const listener of mode.listeners) listener({ key: step.kind === 'clear' ? null : mode.MINIMAL_MODE_STORAGE_KEY })
        } else if (step.kind === 'unrelated') {
          for (const listener of mode.listeners) listener({ key: 'another-setting' })
        }
        if (current !== before) {
          for (let i = 0; i < subscriptions.length; i++) if (subscriptions[i]) expected[i].push(current)
        }
        assert.equal(mode.readMinimalMode(), current)
        assert.deepEqual(observed, expected)
        assert.equal(mode.listeners.size, subscriptions.some(Boolean) ? 1 : 0)
      }
    } finally {
      for (const unsubscribe of subscriptions) unsubscribe?.()
    }
    assert.equal(mode.listeners.size, 0)
  }), { seed: 0x29ecb85, numRuns: 250 })
})

test('generated blocked writes keep minimal mode usable until storage recovers', async t => {
  const values = new Map()
  let blocked = false
  const mode = await setup(t, {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { if (blocked) throw new Error('storage blocked'); values.set(key, value) },
  })
  const actions = fc.array(fc.oneof(
    fc.record({ kind: fc.constant('write'), block: fc.boolean(), value: fc.boolean() }),
    fc.record({ kind: fc.constant('storage'), value: fc.boolean() }),
  ), { maxLength: 60 })
  fc.assert(fc.property(actions, steps => {
    blocked = false
    mode.writeMinimalMode(false)
    const observed = []
    const expected = []
    const unsubscribe = mode.subscribeMinimalMode(() => observed.push(mode.readMinimalMode()))
    let current = false
    let inFallback = false
    try {
      for (const step of steps) {
        if (step.kind === 'write') {
          blocked = step.block
          mode.writeMinimalMode(step.value)
          inFallback = step.block
          if (current !== step.value) expected.push(step.value)
          current = step.value
        } else {
          values.set(mode.MINIMAL_MODE_STORAGE_KEY, String(step.value))
          for (const listener of [...mode.listeners]) listener({ key: mode.MINIMAL_MODE_STORAGE_KEY })
          if (!inFallback) {
            if (current !== step.value) expected.push(step.value)
            current = step.value
          }
        }
        assert.equal(mode.readMinimalMode(), current)
        assert.deepEqual(observed, expected)
      }
    } finally { unsubscribe() }
    assert.equal(mode.readMinimalMode(), current)
    assert.equal(mode.listeners.size, 0)
  }), { seed: 0x29ecb86, numRuns: 250 })
})
