import assert from 'node:assert/strict'
import test from 'node:test'
import './support/host-fixtures.mjs'

const { DshPetCollector } = await import('../src/client/announcements/dsh-pet.ts')

test('dsh-pet leaves assigned speech to its designated player and advances past it', async t => {
  const say = (counter, text, voiceTo) => ({ say: { counter, data: { text, voiceTo } } })
  const states = [
    { counter: 1, pets: { a: say(1, 'old') } },
    { counter: 2, pets: { a: say(2, 'web only', 'web') } },
    { counter: 4, pets: { a: say(3, 'desktop only', 'desktop'), b: say(4, 'unassigned') } },
    { counter: 5, pets: { a: say(3, 'desktop only', 'desktop'), b: say(4, 'unassigned'), c: say(5, 'hidden') } },
    { counter: 6, pets: { a: say(6, 'new reply') } },
  ]
  const polls = []
  t.mock.method(globalThis, 'fetch', async path => {
    if (path === '/dsh-pet-7340/config') return Response.json({ main: { pets: [
      { id: 'a', display: 'both' }, { id: 'b', display: 'desktop' }, { id: 'c', display: 'hidden' },
    ] } })
    polls.push(new URL(path, 'http://localhost').searchParams.get('since'))
    return states.length ? Response.json(states.shift()) : new Response(null, { status: 404 })
  })
  const events = []
  await new DshPetCollector().start({ signal: AbortSignal.timeout(2000), emit: event => events.push(event.text) })
  assert.deepEqual(polls, [null, '1', '2', '4', '5', '6'])
  assert.deepEqual(events, ['unassigned', 'new reply'])
})
