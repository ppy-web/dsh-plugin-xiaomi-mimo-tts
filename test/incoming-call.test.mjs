import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { jsonHeaders } from './support/host-fixtures.mjs'
import { listenForFetch } from './support/http-server.mjs'

const { VoiceCalls } = await import('../src/host/voice-call-service.ts')
const { registerCallTool, registerInvitationRoutes, registerVoiceCalls } = await import('../src/host/voice-call-routes.ts')
const { CALL_EVENTS_ROUTE, CALL_API_ROUTE, CALL_CONTROL_ROUTE } = await import('../src/constants.ts')
const request = { sessionId: 'a', reason: 'report ready', opening: 'Shall we review it?', requestId: 'task-1' }

const { listenForCalls } = await import('../src/client/call/incoming-controller.ts')

test('the client waits for explicit consent and the correct dock before connecting or greeting', async t => {
  let enabled = true
  const calls = new VoiceCalls(() => enabled, () => {})
  const events = []
  let stream, shown, active, accepted
  class MockStream {
    constructor(url) { stream = this; this.url = url }
    close() {}
  }
  const oldStream = Object.getOwnPropertyDescriptor(globalThis, 'EventSource')
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: MockStream })
  t.after(() => {
    if (oldStream) Object.defineProperty(globalThis, 'EventSource', oldStream)
    else Reflect.deleteProperty(globalThis, 'EventSource')
    calls.dispose()
  })
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { client, action, callId } = JSON.parse(options.body)
    return Response.json(calls.control(client, callId, action))
  })
  const listeners = new Set()
  const entry = {
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    getSnapshot: () => active,
  }
  function dock(sessionId) {
    active = {
      sessionId, calling: false,
      open(incoming) {
        events.push('open:' + sessionId)
        accepted = incoming
        active.calling = true
        for (const fn of listeners) fn()
      },
      close() { events.push('close') },
    }
    for (const fn of listeners) fn()
  }
  dock('b')
  const client = listenForCalls({
    entry, display: call => { shown = call },
    navigate: id => events.push('navigate:' + id),
    greet: (_, text) => events.push(text),
    failed: () => assert.fail('unexpected failure'),
  })
  t.after(() => client.dispose())
  assert.match(stream.url, /\?client=/)
  calls.subscribe('ui', (call, revoked) => stream.onmessage({ data: JSON.stringify({ client: 'ui', call, revoked }) }))
  const first = calls.invite(request)
  assert.equal(shown.callId, first.callId)
  assert.deepEqual(events, [])
  await client.answer(shown, false)
  assert.equal(shown, null)
  assert.equal(calls.get(first.callId).status, 'declined')
  assert.deepEqual(events, [])
  const second = calls.invite({ ...request, requestId: 'another' })
  const invitation = shown
  await client.answer(invitation, true)
  await client.answer(invitation, true)
  assert.equal(shown.status, 'connecting')
  dock('wrong')
  assert.deepEqual(events, ['navigate:a'])
  dock('a')
  assert.equal(shown, null)
  assert.deepEqual(events, ['navigate:a', 'open:a'])
  await accepted.connected(new AbortController().signal)
  accepted.greet()
  assert.equal(calls.get(second.callId).status, 'connected')
  assert.equal(events.at(-1), request.opening)
  stream.onerror()
  assert.equal(shown, null)
  assert.equal(calls.get(second.callId).status, 'connected')
  enabled = false
  calls.update()
  assert.equal(events.at(-1), 'close')
  assert.equal(calls.get(second.callId).status, 'ended')

})

test('one client owns the answer, other windows stop ringing, and retries are idempotent', async t => {
  const calls = new VoiceCalls(() => true, () => {})
  t.after(() => calls.dispose())
  assert.throws(() => calls.invite(request), /offline/)
  const first = [], second = []
  calls.subscribe('a', call => first.push(call))
  calls.subscribe('b', call => second.push(call))
  const invite = calls.invite(request)
  assert.deepEqual(calls.invite(request), invite)
  const id = invite.callId
  assert.equal(first.at(-1).status, 'ringing')
  assert.equal(second.at(-1).opening, undefined)
  const queued = calls.invite({ ...request, requestId: 'other' })
  assert.equal(queued.status, 'queued')
  assert.equal(calls.cancel(queued.callId).status, 'cancelled')
  assert.throws(() => calls.control('unknown', id, 'accept'), /offline/)
  assert.equal(calls.control('a', id, 'accept').opening, request.opening)
  assert.equal(first.at(-1), null)
  assert.equal(second.at(-1), null)
  assert.throws(() => calls.control('b', id, 'accept'), /already-answered/)
  assert.throws(() => calls.control('b', id, 'connected'), /already-answered/)
  assert.throws(() => calls.cancel(id), /not-ringing/)
  const wait = calls.waitForAnswer(id)
  calls.control('a', id, 'connected')
  assert.equal((await wait).status, 'connected')
  calls.control('a', id, 'end')
  assert.equal(calls.invite(request).status, 'ended')
})

test('missed, declined, disabled, cancelled, busy and failed calls release the line', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let enabled = true
  const calls = new VoiceCalls(() => enabled, () => {})
  t.after(() => calls.dispose())
  const off = calls.subscribe('ui', () => {})
  const dial = () => calls.invite({ sessionId: 'a', reason: 'test' }).callId
  const missed = dial()
  calls.control('ui', missed, 'rang')
  t.mock.timers.tick(30000)
  assert.equal((await calls.waitForAnswer(missed)).status, 'missed')
  assert.throws(() => calls.control('ui', missed, 'accept'), /expired/)
  assert.equal(calls.control('ui', dial(), 'decline').status, 'declined')
  assert.equal(calls.cancel(dial()).status, 'cancelled')
  const disabled = dial()
  enabled = false
  calls.update()
  assert.equal(calls.get(disabled).status, 'cancelled')
  assert.throws(dial, /disabled/)
  enabled = true
  calls.control('ui', '', 'busy')
  const queued = dial()
  assert.equal(calls.get(queued).status, 'queued')
  calls.control('ui', '', 'idle')
  assert.equal(calls.get(queued).status, 'ringing')
  calls.cancel(queued)
  const timeout = dial()
  calls.control('ui', timeout, 'accept')
  t.mock.timers.tick(30000)
  assert.equal(calls.get(timeout).status, 'failed')
  const abandoned = dial()
  calls.control('ui', abandoned, 'accept')
  off()
  assert.equal(calls.get(abandoned).status, 'failed')
})

test('vs_tts_call explains invalid arguments without ringing and accepts a corrected reason alone', async t => {
  const calls = new VoiceCalls(() => true, () => {})
  t.after(() => calls.dispose())
  const offers = []
  calls.subscribe('ui', call => { if (call) offers.push(call) })
  const tool = registerCallTool({ tools: { register: definition => definition } }, calls)
  const exec = { agent: { session: { id: 'real', header: {} } }, signal: new AbortController().signal }
  const valid = { reason: 'Test call' }
  for (const [args, code, message] of [
    [{ greeting: 'Hello', mode: 'ring' }, 'invalid-call', /vs_tts_call.*reason.*opening.*vs_tts_call\(\{ reason/],
    [{ ...valid, greeting: 'Hello' }, 'invalid-call', /opening/],
    [{}, 'invalid-call', /reason/],
    [{ reason: '  ' }, 'invalid-call', /reason/],
    [{ reason: 'a'.repeat(121) }, 'invalid-call', /reason.*120/],
    [{ ...valid, opening: '' }, 'invalid-call', /opening/],
    [{ ...valid, opening: 'a'.repeat(501) }, 'invalid-call', /opening.*500/],
    [{ ...valid, timeout: 4 }, 'invalid-timeout', /timeout.*5.*60/],
    [{ ...valid, timeout: 5.5 }, 'invalid-timeout', /timeout.*whole/],
    [{ ...valid, timeout: 61 }, 'invalid-timeout', /timeout.*60/],
    [{ ...valid, mode: 'call' }, 'invalid-call-mode', /ring.*notify/],
  ]) {
    const result = tool.execute(args, exec)
    assert.equal(offers.length, 0)
    await assert.rejects(result, { code, status: 400, message })
  }
  const result = tool.execute(valid, exec)
  assert.equal(offers.length, 1)
  const [{ callId, status }] = offers
  assert.equal(status, 'ringing')
  assert.equal(calls.control('ui', callId, 'accept').opening, valid.reason)
  calls.control('ui', callId, 'connected')
  assert.equal((await result).status, 'connected')
})

test('vs_tts_call binds to the calling agent and cancels on abort', async t => {
  const calls = new VoiceCalls(() => true, () => {})
  t.after(() => calls.dispose())
  let latest
  calls.subscribe('ui', call => { latest = call })
  const tool = registerCallTool({ tools: { register: definition => definition } }, calls)
  for (const status of ['connected', 'declined', 'missed', 'reported', 'offline', 'cancelled']) {
    assert.deepEqual(tool.output.presentationMeta(request, { callId: 'private', status, expiresAt: 1 }), { xiaomiSpeech: status })
  }
  const stop = new AbortController()
  const exec = { agent: { session: { id: 'real', header: {} } }, signal: stop.signal }
  const result = tool.execute(request, exec)
  assert.equal(latest.sessionId, 'real')
  assert.equal(latest.source, 'agent')
  stop.abort()
  assert.equal((await result).status, 'cancelled')
  await assert.rejects(tool.execute(request, { ...exec, signal: new AbortController().signal, agent: { session: { header: { origin: 'subagent' } } } }), /main-session/)
})

test('HTTP invites require bearer auth and user-only controls use an authenticated SSE connection', async t => {
  const calls = new VoiceCalls(() => true, () => {})
  const routes = [], disposers = []
  const archived = []
  const sessionRecords = new Map([['a', { header: {} }], ['child', { header: { origin: 'subagent' } }]])
  const persisted = new Map([['cold', { header: { id: 'cold' }, live: false, persisted: true }]])
  const owner = { id: 'browser', principal: { kind: 'owner' }, signal: new AbortController().signal }
  registerInvitationRoutes({
    effect: fn => disposers.push(fn()),
    webServer: { register(route) { routes.push(route); return () => {} } },
    get(name) {
      if (name === 'sessions') return { get: id => sessionRecords.get(id) }
      if (name === 'workspaceRegistry') return { archivedSessionIds: archived }
      if (name === 'sessionQuery') return { listSessions: async () => [...persisted.values()] }
    },
  }, calls, () => 'test-token')
  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
    const route = routes.find(r => r.kind === 'exact' ? r.path === pathname : pathname.startsWith(r.path + '/'))
    if (!route) { res.writeHead(404).end(); return }
    const peer = req.headers['x-test-peer'] === 'none' ? undefined
      : req.headers['x-test-peer'] === 'other' ? { ...owner, id: 'other' } : owner
    void route.handler(req, res, peer)
  })
  const base = await listenForFetch(server)
  t.after(async () => {
    calls.dispose()
    disposers.reverse().forEach(fn => fn())
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
  })
  const headers = { ...jsonHeaders, authorization: 'Bearer test-token' }
  const post = (route, body, h = headers) => fetch(base + route, { method: 'POST', headers: h, body: JSON.stringify(body) })
  assert.equal((await post(CALL_API_ROUTE, request, jsonHeaders)).status, 401)
  assert.equal((await post(CALL_API_ROUTE, request, { ...headers, origin: 'https://example.com' })).status, 403)
  assert.equal((await post(CALL_API_ROUTE, { ...request, action: 'accept' })).status, 400)
  assert.equal((await post(CALL_API_ROUTE, { ...request, timeout: 0 })).status, 400)
  assert.equal((await post(CALL_API_ROUTE, { ...request, sessionId: 'child' })).status, 404)
  assert.equal((await post(CALL_API_ROUTE, { ...request, sessionId: 'missing' })).status, 404)
  const noPeer = await fetch(base + CALL_EVENTS_ROUTE, { headers: { 'x-test-peer': 'none' } })
  assert.equal(noPeer.status, 403)
  const stream = await fetch(base + CALL_EVENTS_ROUTE + '?client=stable-client')
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
  const read = async () => JSON.parse((await reader.read()).value.slice(6))
  const { client } = await read()
  assert.equal(client, 'stable-client')
  const response = await post(CALL_API_ROUTE, request)
  assert.equal(response.status, 202)
  const { callId } = await response.json()
  assert.equal((await read()).call.callId, callId)
  const url = base + CALL_API_ROUTE + '/' + callId
  assert.equal((await (await fetch(url, { headers })).json()).status, 'ringing')
  assert.equal((await post(CALL_CONTROL_ROUTE, { client, callId, action: 'accept' }, { ...jsonHeaders, 'x-test-peer': 'other' })).status, 403)
  assert.equal((await post(CALL_CONTROL_ROUTE, { client, callId, action: 'accept' }, { ...headers, origin: 'https://example.com' })).status, 403)
  assert.equal((await (await post(CALL_CONTROL_ROUTE, { client, callId, action: 'decline' }, jsonHeaders)).json()).status, 'declined')
  assert.equal((await read()).call, null)
  const next = await (await post(CALL_API_ROUTE, { ...request, requestId: 'next' })).json()
  assert.equal((await read()).call.callId, next.callId)
  const stale = await (await post(CALL_API_ROUTE, { ...request, sessionId: 'cold', requestId: 'cold-queued' })).json()
  assert.equal(stale.status, 'queued')
  const invalidation = calls.waitForAnswer(stale.callId, undefined, 'http')
  persisted.delete('cold')
  const cancel = await fetch(base + CALL_API_ROUTE + '/' + next.callId, { method: 'DELETE', headers })
  assert.equal((await cancel.json()).status, 'cancelled')
  assert.equal((await read()).call, null)
  assert.equal((await invalidation).status, 'cancelled')
  assert.equal((await (await fetch(base + CALL_API_ROUTE + '/' + stale.callId, { headers })).json()).status, 'cancelled')
  archived.push('a')
  assert.equal((await post(CALL_API_ROUTE, request)).status, 404)
  await reader.cancel()
})

test('a session rejected by the callable-session guard cannot occupy the line', () => {
  const calls = new VoiceCalls(() => true, () => {}, id => id === 'main')
  try {
    const off = calls.subscribe('ui', () => {})
    assert.throws(() => calls.invite({ ...request, sessionId: 'child' }), /invalid-session/)
    assert.equal(calls.invite({ ...request, sessionId: 'main' }).status, 'ringing')
    off()
  } finally {
    calls.dispose()
  }
})

test('a connected call survives an SSE disconnect and accepts the same client after reconnect', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const calls = new VoiceCalls(() => true, () => {})
  t.after(() => calls.dispose())
  const first = calls.subscribe('ui', () => {})
  const receipt = calls.invite(request)
  calls.control('ui', receipt.callId, 'accept')
  calls.control('ui', receipt.callId, 'connected')
  first()
  assert.equal(calls.get(receipt.callId).status, 'connected')
  t.mock.timers.tick(14999)
  assert.equal(calls.get(receipt.callId).status, 'connected')
  const second = calls.subscribe('ui', () => {})
  t.mock.timers.tick(60000)
  assert.equal(calls.get(receipt.callId).status, 'connected')
  assert.equal(calls.control('ui', receipt.callId, 'end').status, 'ended')
  const again = calls.invite({ ...request, requestId: 'grace' })
  calls.control('ui', again.callId, 'accept')
  calls.control('ui', again.callId, 'connected')
  second()
  t.mock.timers.tick(15000)
  assert.equal(calls.get(again.callId).status, 'ended')
})

test('the last client leaving cancels a ringing call and the next invite reports offline', () => {
  const calls = new VoiceCalls(() => true, () => {})
  try {
    const a = calls.subscribe('a', () => {})
    const b = calls.subscribe('b', () => {})
    const receipt = calls.invite(request)
    a()
    assert.equal(calls.get(receipt.callId).status, 'ringing')
    b()
    assert.equal(calls.get(receipt.callId).status, 'cancelled')
    assert.throws(() => calls.invite({ ...request, requestId: 'retry' }), /offline/)
    const c = calls.subscribe('c', () => {})
    assert.equal(calls.invite({ ...request, requestId: 'retry' }).status, 'ringing')
    c()
  } finally {
    calls.dispose()
  }
})

test('registerVoiceCalls wires the live subagent session guard into voiceCall.invite', () => {
  const disposers = []
  const ctx = {
    get(name) { if (name === 'sessions') return { get: id => id === 'child' ? { header: { origin: 'subagent' } } : undefined } },
    inject() {},
    provide(key, service) { this[key] = service },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
    webServer: { register() { return () => {} } },
  }
  registerVoiceCalls(ctx, () => true, () => '', () => () => {})
  try {
    assert.throws(() => ctx.voiceCall.invite({ ...request, sessionId: 'child' }), /invalid-session/)
  } finally {
    for (const dispose of disposers.reverse()) dispose()
  }
})

test('queued candidates prioritize waiting, enforce TTL, recheck relevance and isolate source receipts', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const calls = new VoiceCalls(() => true, () => {})
  t.after(() => calls.dispose())
  let latest
  let waiting = true
  calls.subscribe('ui', call => { latest = call })
  const active = calls.invite(request)
  calls.control('ui', active.callId, 'accept')
  calls.control('ui', active.callId, 'connected')
  const ordinary = calls.dispatch({ source: 'agent', sessionId: 'a', reason: 'requested reminder', dedupeKey: 'item', ttl: 30000 })
  const urgentRequest = { source: 'question', sessionId: 'a', reason: 'waiting for an answer', dedupeKey: 'item', ttl: 30000, priority: 'waiting', isRelevant: () => waiting }
  const urgent = calls.dispatch(urgentRequest)
  const expired = calls.dispatch({ ...urgentRequest, dedupeKey: 'short', ttl: 2000 })
  assert.equal(urgent.status, 'queued')
  assert.equal(calls.dispatch(urgentRequest).callId, urgent.callId)
  assert.notEqual(ordinary.callId, urgent.callId)
  assert.throws(() => calls.get(ordinary.callId, 'http'), /call-not-found/)
  assert.throws(() => calls.cancel(urgent.callId, 'plugin'), /call-not-found/)
  t.mock.timers.tick(2000)
  assert.equal(calls.get(expired.callId).status, 'expired')
  calls.control('ui', active.callId, 'end')
  assert.equal(latest.callId, urgent.callId)
  waiting = false
  calls.update()
  assert.equal(calls.get(urgent.callId).status, 'cancelled')
  assert.equal(latest.callId, ordinary.callId)
})

test('background calls require fresh eligible presence, defer after recent input, and recheck during an offer', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const calls = new VoiceCalls(() => true, () => {}, () => true, { cooldownMs: 1000 })
  t.after(() => calls.dispose())
  const events = [[], []]
  calls.subscribe('first', call => events[0].push(call))
  calls.subscribe('second', call => events[1].push(call))
  const dispatch = dedupeKey => calls.dispatch({ source: 'approval', sessionId: 'a', reason: 'waiting', dedupeKey, ttl: 25000, backgroundOnly: true })
  const first = dispatch('initial')
  assert.equal(calls.get(first.callId).status, 'queued')
  calls.reportPresence('first', { visible: false, eligible: true, interacted: true })
  t.mock.timers.tick(7000)
  assert.equal(calls.get(first.callId).status, 'queued')
  calls.reportPresence('second', { visible: true, eligible: true })
  t.mock.timers.tick(8000)
  assert.equal(calls.get(first.callId).status, 'queued')
  calls.reportPresence('second', { visible: false, eligible: false })
  assert.equal(events[0].at(-1).callId, first.callId)
  assert.equal(events[1].at(-1), null)
  assert.throws(() => calls.control('second', first.callId, 'rang'), /ineligible/)
  calls.control('first', first.callId, 'rang')
  calls.reportPresence('second', { visible: true, eligible: true })
  assert.equal(calls.get(first.callId).status, 'suppressed')
  calls.reportPresence('second', { visible: false, eligible: false })
  const again = dispatch('cooldown')
  assert.equal(again.status, 'queued')
  t.mock.timers.tick(1000)
  assert.equal(calls.get(again.callId).status, 'ringing')
  calls.cancel(again.callId)
  t.mock.timers.tick(30000)
  const offline = dispatch('offline')
  t.mock.timers.tick(25000)
  assert.equal(calls.get(offline.callId).status, 'offline')
})

test('only an acknowledged ring can be missed', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const calls = new VoiceCalls(() => true, () => {})
  t.after(() => calls.dispose())
  calls.subscribe('ui', () => {})
  const unshown = calls.invite({ ...request, timeout: 5 })
  t.mock.timers.tick(5000)
  assert.equal(calls.get(unshown.callId).status, 'expired')
  const shown = calls.invite({ ...request, requestId: 'task-2', timeout: 5 })
  calls.control('ui', shown.callId, 'rang')
  t.mock.timers.tick(5000)
  assert.equal(calls.get(shown.callId).status, 'missed')
})

test('a background candidate expiring while the user is still in front of the page is suppressed', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const calls = new VoiceCalls(() => true, () => {})
  t.after(() => calls.dispose())
  const events = []
  calls.subscribe('ui', call => events.push(call))
  calls.reportPresence('ui', { visible: true, eligible: true })
  const receipt = calls.dispatch({ source: 'question', sessionId: 'a', reason: 'waiting for an answer', ttl: 5000, backgroundOnly: true })
  assert.equal(receipt.status, 'queued')
  t.mock.timers.tick(5000)
  assert.equal(calls.get(receipt.callId).status, 'suppressed')
  assert.deepEqual(events, [null])
})

test('notify is one-line and text-acknowledgeable without ASR; optional upgrade rechecks speech readiness', async t => {
  let ready = false, checks = 0
  const calls = new VoiceCalls(() => true, () => { checks++; if (!ready) throw new Error('no ASR') })
  t.after(() => calls.dispose())
  let latest
  calls.subscribe('a', call => { latest = call })
  calls.subscribe('b', () => {})
  const { callId } = calls.invite({ ...request, mode: 'notify' })
  assert.equal(checks, 0)
  assert.equal(latest.status, 'notifying')
  const settled = calls.waitForAnswer(callId)
  assert.equal(calls.control('a', callId, 'notify').opening, request.opening)
  assert.equal(calls.control('b', callId, 'notify').opening, undefined)
  assert.deepEqual(calls.control('b', callId, 'notified'), { ok: true })
  assert.equal((await settled).status, 'reported')
  assert.equal(checks, 0)
  assert.throws(() => calls.control('a', callId, 'accept'), /unavailable/)
  assert.equal(calls.get(callId).status, 'notifying')
  ready = true
  assert.equal(calls.control('b', callId, 'accept').opening, '')
  assert.equal(calls.control('b', callId, 'connected').status, 'connected')
  assert.equal(calls.control('b', callId, 'end').status, 'ended')
})

test('a missed native reminder remains deduplicated while its source still waits', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const calls = new VoiceCalls(() => true, () => {})
  t.after(() => calls.dispose())
  calls.subscribe('ui', () => {})
  const policy = { source: 'approval', sessionId: 'a', reason: 'waiting', dedupeKey: 'native-id', priority: 'waiting', ttl: 600000, timeout: 5,
    isRelevant: () => true }
  const original = calls.dispatch(policy)
  calls.control('ui', original.callId, 'rang')
  t.mock.timers.tick(5000)
  assert.equal(calls.dispatch(policy).callId, original.callId)
  t.mock.timers.tick(300000)
  assert.equal(calls.get(original.callId).status, 'missed')
})
