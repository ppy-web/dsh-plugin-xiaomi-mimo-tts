import assert from 'node:assert/strict'
import test from 'node:test'
import { pendingCallInteraction } from '../src/client/call/pending-call-interaction.ts'

test('call status identifies native pending intents without exposing question contents', () => {
  assert.equal(pendingCallInteraction(undefined), undefined)
  assert.equal(pendingCallInteraction({ kind: 'other' }), undefined)
  assert.equal(pendingCallInteraction({ kind: 'approval' }), 'approval')
  assert.equal(pendingCallInteraction({ kind: 'plan-review' }), 'plan')
  assert.equal(pendingCallInteraction({ kind: 'question', questions: [{ question: 'Private text' }] }), 'question')
  assert.equal(pendingCallInteraction({ kind: 'question', questions: [{ intent: { kind: 'plan-review' } }] }), 'plan')
  assert.equal(pendingCallInteraction({ kind: 'question', questions: [{ intent: { kind: 'plan-review' } }, { intent: { kind: 'approval' } }] }), 'approval')
})
