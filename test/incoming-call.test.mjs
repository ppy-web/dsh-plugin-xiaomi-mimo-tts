import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { jsonHeaders } from './support/host-fixtures.mjs'

const { notifyJob, registerJobCalls } = await import('../src/host/job-calls.ts')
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
      open(_anchor, incoming) {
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
  assert.throws(() => calls.invite({ ...request, requestId: 'other' }), /busy/)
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
  assert.throws(dial, /busy/)
  calls.control('ui', '', 'idle')
  const timeout = dial()
  calls.control('ui', timeout, 'accept')
  t.mock.timers.tick(30000)
  assert.equal(calls.get(timeout).status, 'failed')
  const abandoned = dial()
  calls.control('ui', abandoned, 'accept')
  off()
  assert.equal(calls.get(abandoned).status, 'failed')
})

test('voice_call binds to the calling agent and cancels on abort', async t => {
  const calls = new VoiceCalls(() => true, () => {})
  t.after(() => calls.dispose())
  let latest
  calls.subscribe('ui', call => { latest = call })
  const tool = registerCallTool({ tools: { register: definition => definition } }, calls)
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
  const sessionRecords = new Map([['a', { header: {} }], ['child', { header: { origin: 'subagent' } }]])
  registerInvitationRoutes({
    effect: fn => disposers.push(fn()),
    webServer: { register(route) { routes.push(route); return () => {} } },
    get(name) {
      if (name === 'sessions') return { get: id => sessionRecords.get(id) }
      if (name === 'sessionQuery') return { listSessions: async () => [...sessionRecords].map(([id, record]) => ({ header: { id, ...record.header } })) }
    },
  }, calls, () => 'test-token')
  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
    const route = routes.find(r => r.kind === 'exact' ? r.path === pathname : pathname.startsWith(r.path + '/'))
    if (!route) { res.writeHead(404).end(); return }
    void route.handler(req, res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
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
  assert.equal((await post(CALL_CONTROL_ROUTE, { client, callId, action: 'accept' }, { ...headers, origin: 'https://example.com' })).status, 403)
  assert.equal((await (await post(CALL_CONTROL_ROUTE, { client, callId, action: 'decline' }, jsonHeaders)).json()).status, 'declined')
  assert.equal((await read()).call, null)
  const next = await (await post(CALL_API_ROUTE, { ...request, requestId: 'next' })).json()
  const cancel = await fetch(base + CALL_API_ROUTE + '/' + next.callId, { method: 'DELETE', headers })
  assert.equal((await cancel.json()).status, 'cancelled')
  await reader.cancel()
})

test('only settled producer jobs ring their owner without reading raw commands', () => {
  let enabled = false
  const events = []
  const calls = { enabled: source => enabled && source === 'job', invite: (...args) => events.push(args) }
  const event = { type: 'settled', cause: 'producer', job: { id: 'J1', owner: 'a', kind: 'bash', label: 'private command', status: 'completed' } }
  notifyJob(calls, event)
  enabled = true
  notifyJob(calls, { ...event, awaited: true })
  notifyJob(calls, { ...event, type: 'output' })
  notifyJob(calls, { ...event, cause: 'killed' })
  notifyJob(calls, { ...event, job: { ...event.job, owner: undefined } })
  notifyJob(calls, { ...event, job: { ...event.job, status: 'killed' } })
  assert.deepEqual(events, [])
  notifyJob(calls, event)
  notifyJob(calls, { ...event, job: { ...event.job, id: 'J2', exitCode: 1 } })
  assert.deepEqual(events, [
    [{ sessionId: 'a', requestId: 'J1', reason: '后台命令已完成' }, 'job'],
    [{ sessionId: 'a', requestId: 'J2', reason: '后台命令执行失败' }, 'job'],
  ])
})

test('jobs owned by a subagent session do not ring', () => {
  const events = []
  const calls = { enabled: source => source === 'job', invite: (...args) => events.push(args) }
  const event = { type: 'settled', cause: 'producer', job: { id: 'J3', owner: 'child', kind: 'bash', status: 'completed' } }
  notifyJob(calls, event, owner => owner === 'child')
  assert.deepEqual(events, [])
  notifyJob(calls, { ...event, job: { ...event.job, owner: 'root' } }, owner => owner === 'child')
  assert.equal(events.length, 1)
})

test('registerJobCalls skips subagent owners and keeps regular session jobs', () => {
  let listener
  const events = []
  const calls = { enabled: source => source === 'job', invite: (...args) => events.push(args) }
  const sessions = new Map([['child', { header: { origin: 'subagent' } }], ['side', { header: { origin: 'side' } }], ['root', { header: {} }]])
  registerJobCalls({
    inject(_deps, callback) {
      callback({ jobs: { events: { subscribe: (_filter, next) => { listener = next; return () => {} } } }, sessions: { get: id => sessions.get(id) } })
    },
  }, calls)
  const event = owner => ({ type: 'settled', cause: 'producer', job: { id: 'J-' + owner, owner, kind: 'bash', status: 'completed' } })
  listener(event('child'))
  assert.deepEqual(events, [])
  listener(event('root'))
  listener(event('side'))
  assert.deepEqual(events.map(([input]) => input.sessionId), ['root', 'side'])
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
