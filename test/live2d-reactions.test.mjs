import assert from 'node:assert/strict'
import test from 'node:test'
import { stateReaction, tapReaction, transitionAction } from '../src/client/call/live2d-reactions.ts'

test('tap reactions cycle through expressions supported by the current model', () => {
  const expressions = [{ id: 'smile' }, { id: 'shy' }, { id: 'unrelated' }]
  assert.deepEqual([0, 1, 2].map(index => tapReaction(expressions, index).expression), ['shy', 'smile', 'shy'])
  assert.deepEqual(tapReaction([], 0), { expression: null, weight: 0, action: 'nod' })
})

test('state and future emotion reactions preserve error and disabled priority', () => {
  assert.equal(stateReaction('speaking').expression, 'smile')
  assert.equal(stateReaction('thinking').expression, null)
  assert.equal(stateReaction('speaking', 'surprised').expression, 'surprised')
  assert.equal(stateReaction('error', 'happy').expression, 'sad')
  assert.equal(stateReaction('disabled', 'happy').expression, null)
})

test('state actions play only on meaningful transitions', () => {
  assert.equal(transitionAction('speaking', 'listening'), 'nod')
  assert.equal(transitionAction('thinking', 'speaking'), 'nod')
  assert.equal(transitionAction('idle', 'listening'), 'tilt')
  assert.equal(transitionAction('listening', 'error'), 'shake')
  assert.equal(transitionAction('listening', 'listening'), undefined)
})
