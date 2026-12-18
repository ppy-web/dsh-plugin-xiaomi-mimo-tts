import assert from 'node:assert/strict'
import test from 'node:test'
import './support/host-fixtures.mjs'

const { VoiceQuestionAnswers, renderVoiceQuestionPrompt } = await import('../src/client/call/voice-question-answers.ts')
const { createNativeVoiceQuestionSource } = await import('../src/client/call/native-voice-questions.ts')

function source(initial) {
  const listeners = new Set()
  let value = initial
  return { read: () => value, getSnapshot: () => value,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    set(next) { value = next; for (const listener of [...listeners]) listener() } }
}

function setup() {
  const sessionId = 'session1'
  const session = source({ openState: 'open', subagent: null, removed: false })
  const bound = source({ session })
  const seat = source(new Map())
  const prompts = [], calls = []
  let permit = true
  let revoke
  const ctx = { get(key) {
    if (key === 'sessions') return { binding: () => bound.read(), retainInfo: () => bound }
    if (key === 'uiSession') return { pendingInteractions: seat, whenAccess(id, action, active) {
      assert.equal(id, sessionId); assert.equal(action, 'userQuestions/answer')
      revoke = active()
      return () => { revoke?.(); revoke = undefined }
    } }
  } }
  const bridge = createNativeVoiceQuestionSource(ctx, sessionId)
  const controller = new VoiceQuestionAnswers(bridge, { canAnswer: () => permit, speak: item => prompts.push(item) })
  controller.start()
  return { sessionId, bridge, controller, prompts, calls, dismiss() { seat.set(new Map()) },
    allow(value) { permit = value; controller.refresh() },
    revoke() { revoke?.(); revoke = undefined },
    replaceBinding() { bound.set({ session }) },
    add(config = {}) {
      const { questions = [{ id: 'q1', question: 'Which color?', options: [{ label: 'Blue' }, { label: 'Red' }] }],
        channel = 'waterfall', callId = 'call-1', kind = 'question', answer } = config
      const snapshot = source({ state: channel === 'rpc' ? 'continued' : 'open', channel, closed: false })
      const card = { kind, key: `question:${sessionId}:${callId}`, sessionId, callId, questions, ...snapshot,
        answer: async input => { calls.push(input); return answer?.() } }
      seat.set(new Map([[sessionId, card]]))
      return card
    },
    accept(text) { return controller.accept(controller.current(), text) },
  }
}

test('reads back a whole native answer batch; only explicit confirmation writes exact option labels', async () => {
  const f = setup()
  f.add({ questions: [
    { id: 'color-id', question: 'Which color?', options: [{ label: '蓝色' }, { label: '红色' }] },
    { id: 'devices-id', question: 'Which devices?', multiSelect: true, options: [{ label: 'Desktop' }, { label: 'Web' }, { label: 'Phone' }] },
    { id: 'notes-id', question: 'Any note?' },
  ] })
  assert.equal(f.prompts.at(-1).kind, 'question')
  await f.accept('a color')
  assert.equal(f.prompts.at(-1).kind, 'clarify')
  await f.accept('第二项')
  await f.accept('Phone and Desktop')
  await f.accept('Keep the punctuation, please.')
  assert.deepEqual(f.prompts.at(-1).answers.map(a => a.answer), [
    { id: 'color-id', selected: ['红色'] }, { id: 'devices-id', selected: ['Desktop', 'Phone'] },
    { id: 'notes-id', selected: [], custom: 'Keep the punctuation, please.' },
  ])
  assert.match(renderVoiceQuestionPrompt(f.prompts.at(-1), true), /确认提交/)
  await f.accept('yes')
  assert.equal(f.calls.length, 0)
  assert.match(renderVoiceQuestionPrompt(f.prompts.at(-1), false), /confirm submission/)
  const confirmation = f.controller.current()
  await Promise.all([f.controller.accept(confirmation, '确认提交'), f.controller.accept(confirmation, '确认提交')])
  assert.equal(f.calls.length, 1)
  assert.equal(f.prompts.at(-1).kind, 'submitted')
  f.controller.dispose()
})

test('approval and plan intents and unkeyed cards never use the answer writer', async () => {
  const f = setup()
  for (const config of [
    { kind: 'approval' }, { kind: 'plan-review' }, { callId: '' },
    { questions: [{ id: 'x', question: 'Allow?', intent: { kind: 'approval' } }] },
    { questions: [{ id: 'y', question: 'Review?', intent: { kind: 'plan-review' } }] },
  ]) {
    f.add(config)
    assert.equal(f.controller.current().kind, 'screen')
    await f.accept('confirm submission')
  }
  assert.equal(f.calls.length, 0)
  assert.match(renderVoiceQuestionPrompt(f.prompts.at(-1), false), /on screen/)
  f.controller.dispose()
})

test('rejects stale recognitions by stage, card and binding; rechecks continued Host permission before settlement', async () => {
  const f = setup()
  f.add({ channel: 'rpc' })
  const first = f.controller.current()
  await f.accept('Blue')
  const confirm = f.controller.current()
  await f.controller.accept(first, 'confirm submission')
  assert.equal(f.calls.length, 0)
  f.replaceBinding()
  await f.controller.accept(confirm, 'confirm submission')
  assert.equal(f.calls.length, 0)
  await f.accept('Blue')
  const permitted = f.controller.current()
  f.revoke()
  assert.equal(f.controller.current().kind, 'screen')
  await f.controller.accept(permitted, 'confirm submission')
  assert.equal(f.calls.length, 0)
  f.controller.dispose()
})

test('continued native writer uses the card and does not retry on an ambiguous result', async () => {
  const f = setup()
  f.add({ channel: 'rpc', answer: () => { throw new Error('wire lost') } })
  await f.accept('option 1')
  const confirming = f.controller.current()
  await f.controller.accept(confirming, 'confirm submission')
  await f.controller.accept(confirming, 'confirm submission')
  assert.deepEqual(f.calls, [{ answers: [{ id: 'q1', selected: ['Blue'] }] }])
  assert.equal(f.prompts.at(-1).kind, 'stale')
  f.controller.dispose()
})

test('native card withdrawal while recognizing discards capture, pause invalidates a previous stage', async () => {
  const f = setup()
  f.add()
  await f.accept('Blue')
  const confirmation = f.controller.current()
  f.dismiss()
  await f.controller.accept(confirmation, 'confirm submission')
  assert.equal(f.calls.length, 0)
  f.add()
  const captured = f.controller.current()
  f.allow(false)
  assert.equal(f.controller.current(), undefined)
  f.allow(true)
  await f.controller.accept(captured, 'Blue')
  assert.equal(f.prompts.at(-1).kind, 'question')
  f.controller.dispose()
})

test('normalized option collisions require a numbered choice, while stale write completion does not announce on a replacement', async () => {
  const f = setup()
  const response = Promise.withResolvers()
  f.add({ answer: () => response.promise,
    questions: [{ id: 'q1', question: 'Which?', options: [{ label: 'A-B' }, { label: 'AB' }] }] })
  await f.accept('AB')
  assert.equal(f.prompts.at(-1).kind, 'clarify')
  await f.accept('option 1')
  const submit = f.accept('confirm submission')
  const stale = f.controller.current()
  f.add({ callId: 'next-call' })
  await f.controller.accept(stale, 'confirm submission')
  response.resolve()
  await submit
  assert.deepEqual(f.calls, [{ answers: [{ id: 'q1', selected: ['A-B'] }] }])
  assert.equal(f.prompts.at(-1).kind, 'question')
  f.controller.dispose()
})
