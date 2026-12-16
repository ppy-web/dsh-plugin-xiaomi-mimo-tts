import assert from 'node:assert/strict'
import test from 'node:test'
import './support/host-fixtures.mjs'

const { automaticAssistantMessageId, finalLiveMessage, messageLiveIdentity, messageText, messageTime, runningAssistant } = await import('../src/client/conversation/message-text.ts')

function assistant(turn, step, messageId, text, options = {}) {
  const finalNode = messageId === null ? undefined : { turn, step, messageId, seq: options.seq ?? step, time: 42, blocks: [{ kind: 'text', text }], interrupted: options.interrupted }
  return { kind: 'assistant-step', anchorSeq: options.seq ?? step, visibility: options.hidden ? 'hidden' : 'visible', data: { turn, step, status: finalNode ? (options.interrupted ? 'interrupted' : 'settled') : 'running', blocks: [{ kind: 'text', text }], finalNode } }
}

test('chat assistant steps supply streamed, hidden and completed reply data', () => {
  const hidden = assistant(7, 0, 'hidden', '思考后的回复', { hidden: true, seq: 10 })
  const final = assistant(7, 1, 'final', '最终回复', { seq: 20 })
  const streaming = assistant(8, 0, null, '正在回复', { seq: 30 })
  const nodes = [hidden, final, streaming]
  assert.equal(runningAssistant(nodes), streaming.data)
  assert.equal(messageText(nodes, 'hidden'), '思考后的回复')
  assert.equal(messageTime(nodes, 'hidden'), 42)
  assert.deepEqual(messageLiveIdentity(nodes, 'hidden'), { turn: 7, step: 0 })
  assert.deepEqual(finalLiveMessage(nodes, 7, 0), { messageId: 'hidden', turn: 7, step: 0, text: '思考后的回复', interrupted: false })
  const steps = [hidden, final].map(node => ({ data: { get: () => node.data } }))
  const turn = { turn: 7, end: { data: { reason: { kind: 'completed' } } }, steps }
  const chat = { timeline: { turnOrder: [7], turns: new Map([[7, turn]]) }, locations: { getTurn: () => ['tail'] }, nodes: { get: () => ({ kind: 'turn-tail', data: { closing: final.data } }) } }
  assert.equal(automaticAssistantMessageId(chat, 'all'), 'final')
  assert.equal(automaticAssistantMessageId(chat, 'final'), 'final')
  final.data.finalNode.interrupted = true
  assert.equal(automaticAssistantMessageId(chat, 'all'), 'hidden')
  assert.equal(automaticAssistantMessageId(chat, 'final'), null)
  turn.end.data.reason.kind = 'error'
  assert.equal(automaticAssistantMessageId(chat, 'all'), null)
})
