import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { createScope } from '@deepseek-ai/dsh-scope'
import Tools from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import * as qqPreset from '../lib/qqbot-agent.js'

function guardForQq({ qqTurns = [], parents = new Map(), qqSessions = [] } = {}) {
  let guard
  const turns = new WeakSet(qqTurns)
  const sessions = new Set(qqSessions)
  const ctx = {
    tools: {
      restrict() { throw new Error('the QQ preset must not restrict inherited tools for every turn') },
      guard(callback) { guard = callback },
    },
    get(name) {
      if (name === 'qqbotSpeech') return { isQqTurn: agent => turns.has(agent) }
      if (name === 'qqbotCompanion') return { identity: { inspectSync: id => ({ kind: sessions.has(id) ? 'qqbot' : 'dsh' }) } }
      if (name === 'agents') return { get: id => parents.get(id) }
      return undefined
    },
    inject() {},
  }
  qqPreset.apply(ctx)
  return guard
}

test('QQ preset does not hide inherited desktop tools at the preset scope', async () => {
  const ctx = new Context()
  ctx.provide('systemPrompt', { tools() {} })
  const tools = await ctx.plugin(Tools).await()
  const agent = {}
  const scope = createScope(ctx, agent)
  try {
    ctx.tools.setRoot(new NativeToolRegistry())
    await scope.ctx.plugin(qqPreset).await()
    const definitions = ['vs_tts_call', 'terminal_open', 'timeline_tree', 'send_meme']
    for (const name of definitions) {
      ctx.tools.register({
        name, description: 'Desktop tool',
        parameters: { type: 'object' },
        output: { schema: { type: 'object' }, render: () => [] },
        execute: () => ({}),
      })
      assert.equal(ctx.tools.get(name, agent)?.name, name)
    }
  } finally {
    await scope.dispose()
    await tools.dispose()
  }
})

test('QQ turns keep the whitelist while desktop turns get the full host toolset', () => {
  const agent = { id: 'desktop-session', session: { header: { origin: 'user' } } }
  const desktop = guardForQq()
  for (const name of ['vs_tts_call', 'terminal_open', 'timeline_tree', 'send_meme', 'read', 'write']) {
    assert.equal(desktop({ name, agent }), undefined, name)
  }
  const qq = guardForQq({ qqTurns: [agent] })
  for (const name of [
    'web_search', 'web_fetch', 'ask_user_question', 'qqbot_send_file', 'qqbot_describe_image',
    'vs_tts_speak', 'vs_tts_synthesize', 'vs_tts_qqbot_voice', 'vs_tts_qqbot_memory',
    'vs_tts_qqbot_send_meme', 'vs_tts_qqbot_search_meme',
  ]) {
    assert.equal(qq({ name, agent }), undefined, name)
  }
  for (const name of [
    'vs_tts_call', 'vs_tts_inspect', 'vs_tts_speech_mode', 'vs_tts_qqbot_other', 'qqbot_other',
    'speak', 'synthesize_speech', 'qqbot_send_meme', 'qqbot_voice',
    'terminal_open', 'enter_worktree', 'timeline_reply', 'send_meme', 'learn_meme', 'meme_list', 'meme_update',
  ]) {
    assert.equal(qq({ name, agent }), 'Desktop workspace tools are unavailable in QQ.', name)
  }
  assert.equal(qq({ name: 'web_search' }), 'A QQ conversation is required.')
  assert.equal(qq({ name: 'run_code', agent, callId: 'not-a-qq-delivery' }), 'Desktop workspace tools are unavailable in QQ.')
})

test('QQ-bound sessions stay restricted on turns that are not verified QQ user input', () => {
  const agent = { id: 'qq-session', session: { header: { origin: 'user' } } }
  const guard = guardForQq({ qqSessions: ['qq-session'] })
  assert.equal(guard({ name: 'terminal_open', agent }), 'Desktop workspace tools are unavailable in QQ.')
  assert.equal(guard({ name: 'web_search', agent }), undefined)
})

test('subagents follow the channel of the turn that created them', () => {
  const parent = { id: 'parent', session: { header: { origin: 'user' } } }
  const child = { session: { header: { origin: 'subagent', parentSession: 'parent' } } }
  const parents = new Map([['parent', parent]])
  const qq = guardForQq({ parents, qqSessions: ['parent'] })
  assert.equal(qq({ name: 'terminal_open', agent: child }), 'Desktop workspace tools are unavailable in QQ.')
  assert.equal(qq({ name: 'web_search', agent: child }), undefined)
  const desktop = guardForQq({ parents })
  assert.equal(desktop({ name: 'terminal_open', agent: child }), undefined)
  const orphan = guardForQq()
  assert.equal(orphan({ name: 'terminal_open', agent: child }), 'Desktop workspace tools are unavailable in QQ.')
  const mid = { id: 'mid', session: { header: { origin: 'subagent', parentSession: 'parent' } } }
  const leaf = { session: { header: { origin: 'subagent', parentSession: 'mid' } } }
  const nestedParents = new Map([['parent', parent], ['mid', mid]])
  assert.equal(guardForQq({ parents: nestedParents, qqSessions: ['parent'] })({ name: 'terminal_open', agent: leaf }), 'Desktop workspace tools are unavailable in QQ.')
  assert.equal(guardForQq({ parents: nestedParents })({ name: 'terminal_open', agent: leaf }), undefined)
})
