import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { createScope } from '@deepseek-ai/dsh-scope'
import Tools from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import * as qqPreset from '../lib/qqbot-agent.js'

function guardForQq({ qqTurns = [], parents = new Map(), qqSessions = [], restrictDesktopTools = false } = {}) {
  let guard
  const contexts = new Map()
  const turns = new WeakSet(qqTurns)
  const sessions = new Set(qqSessions)
  const settings = { current: () => ({ persona: {}, memory: { enabled: false }, memes: { enabled: false }, restrictDesktopTools }) }
  const ctx = {
    tools: {
      restrict() { throw new Error('the QQ preset must not restrict inherited tools for every turn') },
      guard(callback) { guard = callback },
      include() {},
    },
    systemPrompt: {
      section() {},
      context(definition) { contexts.set(definition.name, definition) },
    },
    qqbotSettings: settings,
    qqbotMemes: { promptSignature: () => '', available: () => false, promptSummary: () => '' },
    qqbotCompanion: { context: () => '', release() {}, identity: { inspectSync: id => ({ kind: sessions.has(id) ? 'qqbot' : 'dsh' }), async inspect(id) { return { kind: sessions.has(id) ? 'qqbot' : 'dsh' } } } },
    get(name) {
      if (name === 'qqbotSpeech') return { isQqTurn: agent => turns.has(agent), visible: () => false }
      if (name === 'qqbotCompanion') return ctx.qqbotCompanion
      if (name === 'qqbotSettings') return settings
      if (name === 'agents') return { get: id => parents.get(id) }
      return undefined
    },
    on() {},
    effect() {},
    inject(_deps, callback) { callback(ctx) },
  }
  qqPreset.apply(ctx)
  return { guard, contexts }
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

test('QQ desktop tool restriction is off by default so host and third-party tools stay callable', () => {
  const agent = { id: 'qq-session', session: { header: { origin: 'user' } } }
  const { guard, contexts } = guardForQq({ qqTurns: [agent], qqSessions: ['qq-session'] })
  for (const name of ['vs_tts_call', 'terminal_open', 'timeline_read', 'music_control', 'cua_run_code', 'purge_status', 'send_meme']) {
    assert.equal(guard({ name, agent }), undefined, name)
  }
  assert.equal(guard({ name: 'web_search' }), 'A QQ conversation is required.')
  assert.equal(contexts.get('xiaomi:qqbot-tool-policy')?.text({ agent }), '')
})

test('QQ turns enforce the whitelist only when the safety switch is enabled while desktop turns stay unrestricted', () => {
  const agent = { id: 'desktop-session', session: { header: { origin: 'user' } } }
  const desktop = guardForQq({ restrictDesktopTools: true })
  for (const name of ['vs_tts_call', 'terminal_open', 'timeline_tree', 'send_meme', 'read', 'write']) {
    assert.equal(desktop.guard({ name, agent }), undefined, name)
  }
  assert.equal(desktop.contexts.get('xiaomi:qqbot-tool-policy')?.text({ agent }), '')

  const qq = guardForQq({ qqTurns: [agent], restrictDesktopTools: true })
  for (const name of [
    'web_search', 'web_fetch', 'ask_user_question', 'qqbot_send_file', 'qqbot_describe_image',
    'vs_tts_speak', 'vs_tts_synthesize', 'vs_tts_qqbot_voice', 'vs_tts_qqbot_memory',
    'vs_tts_qqbot_send_meme', 'vs_tts_qqbot_search_meme',
  ]) {
    assert.equal(qq.guard({ name, agent }), undefined, name)
  }
  for (const name of [
    'vs_tts_call', 'vs_tts_inspect', 'vs_tts_speech_mode', 'vs_tts_qqbot_other', 'qqbot_other',
    'speak', 'synthesize_speech', 'qqbot_send_meme', 'qqbot_voice',
    'terminal_open', 'enter_worktree', 'timeline_reply', 'send_meme', 'learn_meme', 'meme_list', 'meme_update',
  ]) {
    assert.equal(qq.guard({ name, agent }), 'Desktop workspace tools are unavailable in QQ.', name)
  }
  assert.equal(qq.guard({ name: 'web_search' }), 'A QQ conversation is required.')
  assert.equal(qq.guard({ name: 'run_code', agent, callId: 'not-a-qq-delivery' }), 'Desktop workspace tools are unavailable in QQ.')
  assert.match(qq.contexts.get('xiaomi:qqbot-tool-policy')?.text({ agent }) ?? '', /安全限制/)
})

test('QQ-bound sessions stay restricted on turns that are not verified QQ user input when the safety switch is enabled', () => {
  const agent = { id: 'qq-session', session: { header: { origin: 'user' } } }
  const { guard } = guardForQq({ qqSessions: ['qq-session'], restrictDesktopTools: true })
  assert.equal(guard({ name: 'terminal_open', agent }), 'Desktop workspace tools are unavailable in QQ.')
  assert.equal(guard({ name: 'web_search', agent }), undefined)
})

test('subagents follow the channel of the turn that created them when the safety switch is enabled', () => {
  const parent = { id: 'parent', session: { header: { origin: 'user' } } }
  const child = { session: { header: { origin: 'subagent', parentSession: 'parent' } } }
  const parents = new Map([['parent', parent]])
  const qq = guardForQq({ parents, qqSessions: ['parent'], restrictDesktopTools: true })
  assert.equal(qq.guard({ name: 'terminal_open', agent: child }), 'Desktop workspace tools are unavailable in QQ.')
  assert.equal(qq.guard({ name: 'web_search', agent: child }), undefined)
  const desktop = guardForQq({ parents, restrictDesktopTools: true })
  assert.equal(desktop.guard({ name: 'terminal_open', agent: child }), undefined)
  const orphan = guardForQq({ restrictDesktopTools: true })
  assert.equal(orphan.guard({ name: 'terminal_open', agent: child }), 'Desktop workspace tools are unavailable in QQ.')
  const mid = { id: 'mid', session: { header: { origin: 'subagent', parentSession: 'parent' } } }
  const leaf = { session: { header: { origin: 'subagent', parentSession: 'mid' } } }
  const nestedParents = new Map([['parent', parent], ['mid', mid]])
  assert.equal(guardForQq({ parents: nestedParents, qqSessions: ['parent'], restrictDesktopTools: true }).guard({ name: 'terminal_open', agent: leaf }), 'Desktop workspace tools are unavailable in QQ.')
  assert.equal(guardForQq({ parents: nestedParents, restrictDesktopTools: true }).guard({ name: 'terminal_open', agent: leaf }), undefined)
})
