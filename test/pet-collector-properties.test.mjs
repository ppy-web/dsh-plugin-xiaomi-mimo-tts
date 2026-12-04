import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule, settle } from './helpers/client-modules.mjs'

const { DshPetCollector } = await loadClientModule('src/client/announcements/dsh-pet.ts')
const SEED = 0xce39b25
const snapshot = count => ({
  counter: count,
  sections: { config: { counter: count, data: {} } },
  pets: { main: { say: { counter: count, data: { text: `消息${count}` } } } },
})
const config = { main: { pets: [{ id: 'main', display: 'web' }] } }

test('a generated 404 on either pet endpoint stops polling until another activation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let fetchResponse
  t.mock.method(globalThis, 'fetch', (...args) => fetchResponse(...args))
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('state', 'config'), fc.integer({ min: 0, max: 8 }), fc.integer({ min: 1, max: 60000 }),
    async (endpoint, successes, wait) => {
      const requests = [], emitted = [], controller = new AbortController()
      let states = 0, configurations = 0, completed = false
      fetchResponse = async url => {
        const kind = String(url).includes('/config') ? 'config' : 'state'
        requests.push(kind)
        if (kind === 'state') {
          states += 1
          if (endpoint === kind && states > successes) return new Response('', { status: 404 })
          return Response.json(snapshot(states))
        }
        configurations += 1
        if (endpoint === kind && configurations > successes) return new Response('', { status: 404 })
        return Response.json(config)
      }
      const done = new DshPetCollector().start({ signal: controller.signal, emit: event => emitted.push(event) })
        .then(() => { completed = true })
      try {
        await settle()
        assert.equal(completed, true)
        assert.equal(requests.at(-1), endpoint)
        assert.equal(emitted.length, Math.max(0, successes - 1))
        const count = requests.length
        t.mock.timers.tick(wait)
        await settle()
        assert.equal(requests.length, count)
        const restarted = []
        let nextState = 100
        fetchResponse = async url => {
          if (String(url).includes('/config')) return Response.json(config)
          nextState += 1
          return nextState > 102 ? new Response('', { status: 404 }) : Response.json(snapshot(nextState))
        }
        await new DshPetCollector().start({ signal: controller.signal, emit: event => restarted.push(event) })
        assert.deepEqual(restarted.map(event => event.text), ['消息102'])
      } finally { controller.abort(); await done }
    },
  ), { seed: SEED, numRuns: 100 })
})

test('generated non-404 pet endpoint errors retry only after the backoff', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let fetchResponse
  t.mock.method(globalThis, 'fetch', (...args) => fetchResponse(...args))
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('state', 'config'), fc.constantFrom(400, 401, 403, 408, 429, 500, 502, 503),
    async (endpoint, status) => {
      const requests = [], controller = new AbortController()
      let failures = 0
      fetchResponse = async url => {
        const kind = String(url).includes('/config') ? 'config' : 'state'
        requests.push(kind)
        if (kind === endpoint) {
          failures += 1
          return new Response('', { status: failures === 1 ? status : 404 })
        }
        return Response.json(kind === 'state' ? snapshot(1) : config)
      }
      const done = new DshPetCollector().start({ signal: controller.signal, emit() {} })
      try {
        await settle()
        const count = requests.length
        assert.equal(failures, 1)
        t.mock.timers.tick(4999)
        await settle()
        assert.equal(requests.length, count)
        t.mock.timers.tick(1)
        await settle()
        assert.equal(failures, 2)
        assert.equal(requests.at(-1), endpoint)
        await done
      } finally { controller.abort(); await done }
    },
  ), { seed: SEED + 1, numRuns: 80 })
})
