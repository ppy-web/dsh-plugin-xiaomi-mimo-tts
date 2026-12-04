import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { ObservedTurns } = await loadClientModule('src/client/conversation/observed-turns.ts')

function source(initial) {
  let value = initial
  const listeners = new Set()
  return {
    listeners, getSnapshot: () => value,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    set(next) { value = next; for (const listener of [...listeners]) listener() },
  }
}

function fixture(initialTurn) {
  const list = source({ phase: 'ready', byId: { a: { id: 'a', retainedBy: { mainView: 1 } } } })
  const makeBinding = open => ({ session: source({ openState: 'open', running: false }), openTurn: source(open) })
  const first = makeBinding(initialTurn), second = makeBinding(undefined)
  const bindings = new Map([['a', first], ['b', second]])
  const infos = new Map(['a', 'b'].map(id => [id, source({ retainedFacets: { conversation: 1 } })]))
  const sessions = { list, binding: id => bindings.get(id), retainInfo: id => infos.get(id) }
  const ctx = { sessions, uiConversation: { binding: binding => ({ openTurn: binding.openTurn }) } }
  const turns = new ObservedTurns()
  const stop = turns.start(ctx)
  return { list, first, second, infos, bindings, makeBinding, turns, stop }
}

test('generated open-turn updates report only newly observed turns and survive coalesced renders', () => {
  const turn = fc.integer({ min: 0, max: 200 })
  fc.assert(fc.property(fc.option(turn, { nil: undefined }), fc.array(fc.option(turn, { nil: undefined }), { maxLength: 80 }), (initial, changes) => {
    const h = fixture(initial)
    try {
      let highest = initial, expected = null
      assert.deepEqual(h.turns.getSnapshot(), { sessionId: 'a', turn: null, duringRun: false })
      for (const next of changes) {
        h.first.openTurn.set(next)
        if (next !== undefined && (highest === undefined || next > highest)) { highest = next; expected = next }
        assert.deepEqual(h.turns.getSnapshot(), { sessionId: 'a', turn: expected, duringRun: false })
      }
    } finally { h.stop() }
    assert.equal(h.first.openTurn.listeners.size, 0)
    assert.equal(h.first.session.listeners.size, 0)
    assert.equal(h.infos.get('a').listeners.size, 0)
    assert.equal(h.list.listeners.size, 0)
  }), { seed: 0x2a31ce1, numRuns: 250 })
})

test('facet loss, session reload and replacement seed their current open turns as history', () => {
  const h = fixture(undefined)
  try {
    h.first.openTurn.set(2)
    assert.deepEqual(h.turns.getSnapshot(), { sessionId: 'a', turn: 2, duringRun: false })
    h.infos.get('a').set({ retainedFacets: {} })
    assert.deepEqual(h.turns.getSnapshot(), { sessionId: 'a', turn: null, duringRun: false })
    h.first.openTurn.set(5)
    h.infos.get('a').set({ retainedFacets: { conversation: 1 } })
    assert.deepEqual(h.turns.getSnapshot(), { sessionId: 'a', turn: null, duringRun: false })
    h.first.openTurn.set(undefined)
    h.first.openTurn.set(5)
    assert.equal(h.turns.getSnapshot().turn, null)
    h.first.openTurn.set(6)
    assert.equal(h.turns.getSnapshot().turn, 6)
    h.first.session.set({ openState: 'loading' })
    h.first.openTurn.set(8)
    h.first.session.set({ openState: 'open' })
    assert.equal(h.turns.getSnapshot().turn, null)
    h.first.openTurn.set(9)
    assert.equal(h.turns.getSnapshot().turn, 9)
    h.first.session.set({ openState: 'open', running: true })
    h.first.openTurn.set(10)
    h.first.session.set({ openState: 'open', running: false })
    assert.deepEqual(h.turns.getSnapshot(), { sessionId: 'a', turn: 10, duringRun: true })
    const late = [...h.first.openTurn.listeners]
    const replacement = h.makeBinding(30)
    h.bindings.set('a', replacement)
    h.infos.get('a').set({ retainedFacets: { conversation: 1 } })
    for (const listener of late) listener()
    assert.deepEqual(h.turns.getSnapshot(), { sessionId: 'a', turn: null, duringRun: false })
    replacement.openTurn.set(31)
    assert.equal(h.turns.getSnapshot().turn, 31)
    assert.equal(h.first.openTurn.listeners.size, 0)
  } finally { h.stop() }
})

test('switching main sessions rejects late notifications from the previous binding', () => {
  const h = fixture(undefined)
  try {
    h.first.openTurn.set(1)
    const late = [...h.first.openTurn.listeners]
    h.list.set({ phase: 'ready', byId: { b: { id: 'b', retainedBy: { mainView: 1 } } } })
    assert.deepEqual(h.turns.getSnapshot(), { sessionId: 'b', turn: null, duringRun: false })
    h.second.openTurn.set(3)
    for (const listener of late) listener()
    assert.deepEqual(h.turns.getSnapshot(), { sessionId: 'b', turn: 3, duringRun: false })
    h.list.set({ phase: 'ready', byId: {} })
    assert.deepEqual(h.turns.getSnapshot(), { sessionId: null, turn: null, duringRun: false })
  } finally { h.stop(); h.stop() }
  assert.equal(h.second.openTurn.listeners.size, 0)
})

test('stopping synchronously during a session switch does not attach the replacement', () => {
  const h = fixture(undefined)
  h.first.openTurn.set(1)
  const unsubscribe = h.turns.subscribe(() => {
    if (h.turns.getSnapshot().sessionId === null) h.stop()
  })
  h.list.set({ phase: 'ready', byId: { b: { id: 'b', retainedBy: { mainView: 1 } } } })
  assert.deepEqual(h.turns.getSnapshot(), { sessionId: null, turn: null, duringRun: false })
  assert.equal(h.second.openTurn.listeners.size, 0)
  assert.equal(h.second.session.listeners.size, 0)
  assert.equal(h.infos.get('b').listeners.size, 0)
  assert.equal(h.list.listeners.size, 0)
  unsubscribe()
})

test('a synchronous nested session switch keeps only the latest binding', () => {
  const h = fixture(undefined)
  const third = h.makeBinding(undefined)
  h.bindings.set('c', third)
  h.infos.set('c', source({ retainedFacets: { conversation: 1 } }))
  try {
    h.first.openTurn.set(1)
    const unsubscribe = h.turns.subscribe(() => {
      if (h.turns.getSnapshot().sessionId === null) {
        h.list.set({ phase: 'ready', byId: { c: { id: 'c', retainedBy: { mainView: 1 } } } })
      }
    })
    h.list.set({ phase: 'ready', byId: { b: { id: 'b', retainedBy: { mainView: 1 } } } })
    assert.equal(h.second.openTurn.listeners.size, 0)
    assert.equal(h.second.session.listeners.size, 0)
    third.openTurn.set(2)
    assert.deepEqual(h.turns.getSnapshot(), { sessionId: 'c', turn: 2, duringRun: false })
    unsubscribe()
  } finally { h.stop() }
  assert.equal(third.openTurn.listeners.size, 0)
})
