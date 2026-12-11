import assert from 'node:assert/strict'
import test from 'node:test'
import { apply } from '../lib/qqbot-agent.js'

function guardForQq({ restrictionFails = false } = {}) {
  let guard
  let denied
  const ctx = {
    tools: {
      restrict({ deny }) {
        denied = deny
        if (restrictionFails) throw new Error('no active scope')
      },
      guard(callback) { guard = callback },
    },
    inject() {},
  }
  apply(ctx)
  return { guard, denied }
}

test('QQ preset permits web and QQ tools while blocking desktop tools and non-QQ agents', () => {
  const { guard, denied } = guardForQq()
  const agent = { session: { header: { origin: 'user' } } }
  for (const name of ['web_search', 'web_fetch', 'ask_user_question', 'speak', 'qqbot_send_meme']) {
    assert.equal(guard({ name, agent }), undefined, name)
  }
  for (const name of ['terminal_open', 'enter_worktree', 'timeline_reply']) {
    assert.ok(denied.includes(name), name)
    assert.equal(guard({ name, agent }), 'Desktop workspace tools are unavailable in QQ.', name)
  }
  assert.equal(guard({ name: 'web_search' }), 'A QQ conversation is required.')
  assert.equal(guard({ name: 'web_search', agent: { session: { header: { origin: 'subagent' } } } }), 'A QQ conversation is required.')
  assert.equal(guard({ name: 'run_code', agent, callId: 'not-a-qq-delivery' }), 'Desktop workspace tools are unavailable in QQ.')
})

test('QQ tool guard remains active when the scoped restriction cannot be installed', () => {
  const { guard } = guardForQq({ restrictionFails: true })
  const agent = { session: { header: { origin: 'user' } } }
  assert.equal(guard({ name: 'terminal_open', agent }), 'Desktop workspace tools are unavailable in QQ.')
  assert.equal(guard({ name: 'web_search', agent }), undefined)
})
