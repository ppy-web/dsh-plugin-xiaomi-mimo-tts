import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { jsonHeaders } from './support/host-fixtures.mjs'

const { registerCallPresence } = await import('../src/host/call-presence.ts')
const { CALL_PRESENCE_HEARTBEAT_MS, CALL_PRESENCE_ROUTE } = await import('../src/constants.ts')
const original = { id: 'original', header: {} }
const other = { id: 'other', header: {} }
const subagent = { id: 'child', header: { origin: 'subagent' } }
const stored = { id: 'stored', header: {} }
const callId = '00000000-0000-4000-8000-000000000001'
const otherCall = '00000000-0000-4000-8000-000000000002'

async function fixture(t, resumeStored = async () => {}) {
  let route, provider, settings, sessionDisposed
  let enabled = true
  const disposers = []
  const sessions = new Map([original, other, subagent].map(session => [session.id, session]))
  const archivedSessionIds = []
  const owner = { id: 'owner-1', principal: { kind: 'owner' }, signal: new AbortController().signal }
  const otherOwner = { ...owner, id: 'owner-2' }
  const revocable = new AbortController()
  const peers = { owner, other: otherOwner, guest: { ...otherOwner, principal: { kind: 'guest' } }, revocable: { ...owner, signal: revocable.signal } }
  const ctx = {
    inject(names, apply) {
      assert.deepEqual(names, ['sessions', 'systemPrompt', 'sessionController', 'workspaceRegistry'])
      apply(ctx)
    },
    workspaceRegistry: { archivedSessionIds },
    effect(setup) { disposers.push(setup()) },
    on(event, callback) {
      assert.equal(event, 'session/disposed')
      sessionDisposed = callback
      return () => { sessionDisposed = undefined }
    },
    sessions,
    sessionController: { async resolveAgent(id) {
      if (id !== stored.id) return { error: 'missing' }
      await resumeStored()
      sessions.set(id, stored)
      return { agent: { session: stored } }
    } },
    systemPrompt: { context(spec) { provider = spec; return () => { provider = undefined } } },
    webServer: { register(spec) { route = spec; return () => { route = undefined } } },
  }
  registerCallPresence(ctx, () => enabled, listener => { settings = listener; return () => { settings = undefined } })
  assert.equal(route.auth, 'required')
  assert.equal(provider.required, true)
  assert.equal(provider.interpolate, false)
  const server = createServer((req, res) => {
    if (req.url !== route?.path) { res.writeHead(404).end(); return }
    void route.handler(req, res, peers[req.headers['x-test-peer'] ?? 'owner'])
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = `http://127.0.0.1:${server.address().port}${CALL_PRESENCE_ROUTE}`
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    for (const off of disposers.reverse()) off()
  }
  t.after(async () => {
    dispose()
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
  })
  return {
    async post(action, options = {}) {
      const { id = callId, sessionId = original.id, peer = 'owner', headers = {}, requestId } = options
      const response = await fetch(url, { method: 'POST', headers: { ...jsonHeaders, 'x-test-peer': peer, ...headers },
        body: JSON.stringify({ action, sessionId, callId: id, requestId }) })
      return { status: response.status, value: await response.json() }
    },
    prompt: session => provider?.text({ session }),
    setEnabled(value) { enabled = value; settings?.() },
    detach(session) { sessions.delete(session.id); sessionDisposed?.(session) },
    replace(session) { sessions.set(session.id, session) },
    archive(id) { archivedSessionIds.push(id) },
    revokePeer() { revocable.abort() },
    dispose,
  }
}

test('call presence requires an authenticated owner, same origin and exact live non-subagent Session', async t => {
  const f = await fixture(t)
  for (const peer of ['missing', 'guest']) assert.equal((await f.post('begin', { peer })).status, 403)
  assert.equal((await f.post('begin', { headers: { origin: 'https://different.example' } })).status, 403)
  for (const sessionId of ['missing', subagent.id]) assert.equal((await f.post('begin', { sessionId })).status, 404)
  assert.equal((await f.post('begin', { id: 'invalid' })).status, 400)
  assert.equal((await f.post('begin', { headers: { 'content-type': 'text/plain' } })).status, 415)
  assert.equal(f.prompt(undefined), '')
  assert.equal(f.prompt(subagent), '')
  assert.equal(f.prompt(original), '')
  assert.deepEqual(await f.post('begin'), { status: 200, value: { ok: true } })
  assert.equal((await f.post('track', { requestId: '00000000-0000-4000-8000-000000000003' })).status, 400)
  assert.match(f.prompt(original), /live two-way voice call.*1–3 sentences/)
  assert.equal(f.prompt(other), '')
  assert.equal(f.prompt({ ...original }), '')
})

test('begin restores a saved chat, but an intervening hang-up cannot recreate its lease', async t => {
  const resumed = Promise.withResolvers()
  const restoring = Promise.withResolvers()
  const f = await fixture(t, () => { restoring.resolve(); return resumed.promise })
  const placeCall = f.post('begin', { sessionId: stored.id })
  await restoring.promise
  assert.equal((await f.post('end', { sessionId: stored.id })).status, 200)
  resumed.resolve()
  assert.equal((await placeCall).status, 409)
  assert.equal(f.prompt(stored), '')
  assert.equal((await f.post('begin', { sessionId: stored.id, id: otherCall })).status, 200)
  assert.match(f.prompt(stored), /live two-way/)
  f.archive(stored.id)
  assert.equal((await f.post('begin', { sessionId: stored.id, id: otherCall })).status, 404)
})

test('foreign, stale and expired actions cannot mutate or recreate the current lease', async t => {
  const f = await fixture(t)
  // Move the wall clock forward without making expiry tests wait for a 30s timer.
  const now = Date.now()
  const clock = t.mock.method(Date, 'now', () => now)
  assert.equal((await f.post('begin')).status, 200)
  assert.equal((await f.post('renew', { peer: 'other' })).status, 409)
  assert.equal((await f.post('begin', { sessionId: other.id })).status, 409)
  assert.equal((await f.post('end', { id: otherCall })).status, 409)
  assert.match(f.prompt(original), /live two-way/)
  clock.mock.mockImplementation(() => now + CALL_PRESENCE_HEARTBEAT_MS * 2)
  assert.equal((await f.post('renew')).status, 200)
  clock.mock.mockImplementation(() => now + CALL_PRESENCE_HEARTBEAT_MS * 4)
  assert.match(f.prompt(original), /live two-way/)
  clock.mock.mockImplementation(() => now + CALL_PRESENCE_HEARTBEAT_MS * 5)
  assert.match(f.prompt(original), /has ended/)
  assert.equal((await f.post('renew')).status, 409)
  assert.equal((await f.post('end')).status, 200)
  assert.equal((await f.post('begin')).status, 409, 'a delayed begin cannot resurrect an ended call')
  assert.equal((await f.post('begin', { id: otherCall })).status, 200)
  assert.equal((await f.post('end')).status, 409)
  assert.equal((await f.post('end', { id: otherCall })).status, 200)
  assert.match(f.prompt(original), /has ended/)
})

test('disable, Session disposal / replacement, peer loss and plugin teardown withdraw presence', async t => {
  const f = await fixture(t)
  const thirdCall = '00000000-0000-4000-8000-000000000003'
  assert.equal((await f.post('begin')).status, 200)
  assert.match(f.prompt(original), /live two-way/)
  f.setEnabled(false)
  assert.match(f.prompt(original), /has ended/)
  assert.equal((await f.post('renew')).status, 403)
  f.setEnabled(true)
  assert.equal((await f.post('begin', { id: otherCall })).status, 200)
  f.detach(original)
  assert.equal((await f.post('renew', { id: otherCall })).status, 404)
  const replacement = { ...original }
  f.replace(replacement)
  assert.equal(f.prompt(replacement), '')
  assert.equal((await f.post('begin', { peer: 'revocable', id: thirdCall })).status, 200)
  assert.match(f.prompt(replacement), /live two-way/)
  f.revokePeer()
  assert.match(f.prompt(replacement), /has ended/)
  assert.equal((await f.post('renew', { peer: 'revocable', id: thirdCall })).status, 403)
  const fourthCall = '00000000-0000-4000-8000-000000000004'
  assert.equal((await f.post('begin', { id: fourthCall })).status, 200)
  f.replace({ ...replacement })
  assert.match(f.prompt(replacement), /has ended/)
  assert.equal((await f.post('renew', { id: fourthCall })).status, 409)
  f.dispose()
  assert.equal(f.prompt(replacement), undefined)
})
