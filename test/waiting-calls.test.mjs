import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { createScope, scopeTarget } from '@deepseek-ai/dsh-scope'
import { registerWaitingCalls, WAITING_CALL_DELAY_MS } from '../src/host/waiting-calls.ts'

const deferred = () => Promise.withResolvers()

function fixture({ fail = false } = {}) {
  const handlers = new Map()
  const effects = []
  const candidates = []
  const agent = id => ({ id, session: { id, header: {} } })
  const root = agent('main')
  const child = agent('child')
  child.session.header.origin = 'subagent'
  const sessions = new Map([root, child].map(value => [value.id, value.session]))
  const registry = { archivedSessionIds: [] }
  let updates = 0
  const host = {
    get(name) { assert.equal(name, 'workspaceRegistry'); return registry },
    sessions,
    inject(names, register) {
      if (names[0] === 'sessions') register(host)
    },
    effect(setup) { effects.push(setup()) },
    on(event, handler, options) { handlers.set(event, { handler, options }); return () => handlers.delete(event) },
  }
  registerWaitingCalls(host, {
    dispatch(candidate) { if (fail) throw new Error('office unavailable'); candidates.push(candidate) },
    update() { if (fail) throw new Error('office unavailable'); updates++ },
  })
  return {
    candidates, root, child, sessions, registry, handlers,
    updates: () => updates,
    emit: (event, ...args) => handlers.get(event)?.handler(...args),
    dispose: () => { for (const cleanup of effects.reverse()) cleanup() },
  }
}

test('prepended observation delegates immediately and preserves a native approval decision', async t => {
  const f = fixture()
  const now = 100_000
  t.mock.method(Date, 'now', () => now)
  const native = deferred()
  const event = 'approval/request'
  assert.deepEqual(f.handlers.get(event).options, { global: true, prepend: true })
  let count = 0
  const result = f.emit(event, { agent: f.root, callId: 'host-call', toolName: 'bash', reason: 'a sensitive command' }, () => {
    count++
    return native.promise
  })
  assert.equal(count, 1)
  const [call] = f.candidates
  assert.equal(call.source, 'approval')
  assert.equal(call.reason, '等你审批')
  assert.equal(call.dedupeKey, '["approval","host-call"]')
  assert.equal(call.priority, 'waiting')
  assert.equal(call.delivery, 'ring')
  assert.equal(call.backgroundOnly, true)
  assert.equal(call.waitForIdle, false)
  assert.equal(call.notBefore, now + WAITING_CALL_DELAY_MS)
  assert.equal(call.isRelevant(), true)
  native.resolve('allowed-once')
  assert.equal(await result, 'allowed-once')
  assert.equal(call.isRelevant(), false)
  assert.equal(f.updates(), 1)
})

test('question intent determines labels; abort, native error and session withdrawal do not claim answers', async () => {
  const f = fixture()
  const event = 'user-questions/request'
  assert.deepEqual(f.handlers.get(event).options, { global: true, prepend: true })
  const native = deferred()
  const controller = new AbortController()
  const answer = { answers: [] }
  const question = f.emit(event, { agent: f.root, signal: controller.signal, questions: [{ question: 'sensitive prompt' }], wait: { callId: 'timed' } }, () => native.promise)
  const [questionCall] = f.candidates
  assert.equal(questionCall.source, 'question')
  assert.equal(questionCall.reason, '等你回答')
  assert.equal(questionCall.dedupeKey, '["question","timed"]')
  controller.abort()
  assert.equal(questionCall.isRelevant(), false)
  assert.equal(f.updates(), 1)
  native.resolve(answer)
  assert.equal(await question, answer)
  assert.equal(f.updates(), 1, 'settlement after abort does not wake twice')

  const error = new Error('native rejection')
  await assert.rejects(f.emit(event, { agent: f.root, questions: [{ intent: { kind: 'plan-review', callId: 'review' } }] }, () => { throw error }), err => err === error)
  assert.equal(f.candidates[1].source, 'plan')
  assert.equal(f.candidates[1].dedupeKey, '["plan","review"]')
  assert.equal(f.candidates[1].isRelevant(), false)
  const approval = deferred()
  const task = f.emit(event, { agent: f.root, questions: [{ intent: { kind: 'approval' } }], timeout: { id: 'authority' } }, () => approval.promise)
  const approvalCall = f.candidates[2]
  assert.equal(approvalCall.dedupeKey, '["approval","authority"]')
  assert.equal(approvalCall.isRelevant(), true)
  f.emit('session/disposed', f.root.session)
  assert.equal(approvalCall.isRelevant(), false)
  approval.resolve(answer)
  assert.equal(await task, answer)
})

test('subagent, already aborted, archived and stale session requests are not announced', async () => {
  const f = fixture()
  const requests = [{ agent: f.child }, {}, { agent: f.root, signal: AbortSignal.abort() }, { agent: { ...f.root, session: { ...f.root.session } } }]
  for (const request of requests) {
    assert.equal(await f.emit('approval/request', request, async () => 'unavailable'), 'unavailable')
  }
  f.registry.archivedSessionIds = [f.root.id]
  assert.equal(await f.emit('approval/request', { agent: f.root }, async () => 'cancelled'), 'cancelled')
  assert.deepEqual(f.candidates, [])
  f.registry.archivedSessionIds = []
  const next = deferred()
  const result = f.emit('approval/request', { agent: f.root }, () => next.promise)
  assert.equal(f.candidates[0].isRelevant(), true)
  f.registry.archivedSessionIds = [f.root.id]
  f.emit('workspace/session-archived', { sessionId: f.root.id })
  f.registry.archivedSessionIds = []
  assert.equal(f.candidates[0].isRelevant(), false, 'restoring an archived session does not restore old waiter')
  next.resolve('rejected')
  assert.equal(await result, 'rejected')
  const stopped = deferred()
  const stoppedResult = f.emit('approval/request', { agent: f.root }, () => stopped.promise)
  assert.equal(f.candidates[1].isRelevant(), true)
  f.emit('workspace/session-stop', { sessionIds: [f.root.id] })
  assert.equal(f.candidates[1].isRelevant(), false, 'session stop retires active waiters')
  stopped.resolve('cancelled')
  assert.equal(await stoppedResult, 'cancelled')
  const deleted = deferred()
  const deletedResult = f.emit('approval/request', { agent: f.root }, () => deleted.promise)
  assert.equal(f.candidates[2].isRelevant(), true)
  f.emit('workspace/session-deleted', { sessionIds: [f.root.id] })
  assert.equal(f.candidates[2].isRelevant(), false, 'session deletion retires active waiters')
  deleted.resolve('cancelled')
  assert.equal(await deletedResult, 'cancelled')
})

test('notification failures cannot change native outcomes', async () => {
  const f = fixture({ fail: true })
  assert.equal(await f.emit('approval/request', { agent: f.root }, async () => 'rejected'), 'rejected')
  const failure = new Error('native continuation failed')
  await assert.rejects(f.emit('approval/request', { agent: f.root }, async () => { throw failure }), err => err === failure)
})

test('real Cordis scopes and plugin teardown leave the existing answerer in control', async () => {
  const ctx = new Context()
  const session = { id: 'main', header: {} }
  const agent = { id: session.id, session }
  ctx.provide('sessions', new Map([[session.id, session]]))
  const scope = createScope(ctx, agent)
  const pending = deferred()
  const candidates = []
  let calls = 0
  scope.ctx.on('approval/request', () => { calls++; return pending.promise })
  const plugin = await ctx.plugin(child => registerWaitingCalls(child, {
    dispatch: candidate => candidates.push(candidate), update() {},
  })).await()
  try {
    const approve = () => ctx.waterfall(scopeTarget(agent, agent), 'approval/request', { agent }, async () => 'unavailable')
    const result = approve()
    assert.equal(calls, 1)
    assert.equal(candidates.length, 1)
    assert.equal(candidates[0].isRelevant(), true)
    await plugin.dispose()
    assert.equal(candidates[0].isRelevant(), false)
    pending.resolve('allowed-once')
    assert.equal(await result, 'allowed-once')
    assert.equal(await approve(), 'allowed-once')
    assert.equal(candidates.length, 1)
  } finally {
    await plugin.dispose()
    await scope.dispose()
  }
})

test('only a currently blocked goal can ring and its sensitive reason stays native', () => {
  const f = fixture()
  const change = (operation, revision, phase, blockedReason) => f.emit('goal/changed', {
    agent: f.root, change: { operation, ref: { id: 'goal-id', revision }, goal: phase && { phase, blockedReason } },
  })
  change('block', 1, 'blocked')
  assert.equal(f.candidates.length, 0)
  change('block', 2, 'blocked', { code: 'block', message: 'private project name' })
  const [block] = f.candidates
  assert.equal(block.reason, '目标遇到阻碍，需要你查看')
  assert.equal(block.dedupeKey, '["goal","goal-id",2]')
  assert.equal(block.isRelevant(), true)
  change('block', 2, 'blocked', { code: 'repeat' })
  assert.equal(f.candidates.length, 1)
  change('resume', 3, 'active')
  assert.equal(block.isRelevant(), false)
  change('block', 2, 'blocked', { code: 'stale' })
  assert.equal(f.candidates.length, 1)
  change('complete', 4, 'complete')
  assert.equal(f.candidates.length, 1)
  change('clear', 5)
  assert.equal(block.isRelevant(), false)
  f.dispose()
})
