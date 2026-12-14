import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { createScope } from '@deepseek-ai/dsh-scope'
import Tools from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import * as qqPreset from '../lib/qqbot-agent.js'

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
  qqPreset.apply(ctx)
  return { guard, denied }
}

test('QQ restrictions work without dsh-meme and hide late desktop registrations only in QQ', async () => {
  const ctx = new Context()
  ctx.provide('systemPrompt', { tools() {} })
  const tools = await ctx.plugin(Tools).await()
  const agent = {}
  const scope = createScope(ctx, agent)
  try {
    ctx.tools.setRoot(new NativeToolRegistry())
    await scope.ctx.plugin(qqPreset).await()
    assert.equal(ctx.get('dshMeme'), undefined)
    assert.deepEqual(ctx.tools.getAll(agent), [])
    const remove = ctx.tools.register({
      name: 'send_meme', description: 'Desktop meme tool',
      parameters: { type: 'object' },
      output: { schema: { type: 'object' }, render: () => [] },
      execute: () => ({}),
    })
    assert.equal(ctx.tools.get('send_meme')?.name, 'send_meme')
    assert.equal(ctx.tools.get('send_meme', agent), undefined)
    remove()
    assert.deepEqual(ctx.tools.getAll(agent), [])
  } finally {
    await scope.dispose()
    await tools.dispose()
  }
})

test('QQ preset permits web and QQ tools while blocking desktop tools and non-QQ agents', () => {
  const { guard, denied } = guardForQq()
  const agent = { session: { header: { origin: 'user' } } }
  for (const name of ['web_search', 'web_fetch', 'ask_user_question', 'speak', 'qqbot_send_meme', 'qqbot_search_meme']) {
    assert.equal(guard({ name, agent }), undefined, name)
  }
  assert.ok(!denied.includes('qqbot_send_meme'))
  for (const name of ['terminal_open', 'enter_worktree', 'timeline_reply', 'send_meme', 'learn_meme', 'meme_list', 'meme_update']) {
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
