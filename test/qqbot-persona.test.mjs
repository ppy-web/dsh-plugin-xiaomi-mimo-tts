import assert from 'node:assert/strict'
import test from 'node:test'
import './support/host-fixtures.mjs'
import { Config } from '../lib/qqbot.js'
import AgentPreset from '@deepseek-ai/dsh-agent-preset'
import z from '@deepseek-ai/schemastery'
import { buildQqbotPersona } from '../lib/qqbot-agent.js'

const { readWhaleConfig } = await import('../src/host/whale-config.ts')
const { cachedWhalePersona } = await import('../src/host/whale-persona.ts')
const { DEFAULT_WHALE_SETTINGS, EMPTY_QQ_PERSONA } = await import('../src/types/whale.ts')
const { saveWhaleDraft, validateWhaleDraft } = await import('../src/client/settings/whale-draft.ts')

const settings = raw => readWhaleConfig(Config(raw))

test('QQ picker visibility follows host capability and is applied only on activation', async t => {
  const original = AgentPreset.Config
  t.after(() => { AgentPreset.Config = original })
  function activate(plugin, raw) {
    let preset
    const config = plugin.Config(raw)
    plugin.apply({
      get() {}, provide() {}, inject() {}, effect() {},
      plugin(_preset, options) { preset = options },
    }, config)
    assert.equal(preset.id, 'qq-speech-assistant')
    return { preset, config: readWhaleConfig(config) }
  }
  AgentPreset.Config = z.object({ id: z.string() })
  const old = await import('../lib/qqbot.js?picker=unsupported')
  const unsupported = activate(old, { showPresetInPicker: false })
  assert.equal(unsupported.config.showPresetInPicker, undefined)
  assert.equal(Object.hasOwn(unsupported.preset, 'availability'), false)

  AgentPreset.Config = z.object({ availability: z.union([z.const('legacy'), z.const('hidden')]) })
  const current = await import('../lib/qqbot.js?picker=supported')
  const visible = activate(current, {})
  assert.equal(visible.config.showPresetInPicker, true)
  assert.equal(Object.hasOwn(visible.preset, 'availability'), false)
  const hidden = activate(current, { showPresetInPicker: false })
  assert.equal(hidden.preset.availability, 'hidden')
  assert.deepEqual(hidden.preset.plugins, visible.preset.plugins)

  const changes = []
  const scope = {
    getSnapshot: () => ({ status: 'ready', writable: true, revision: 7, base: visible.config }),
    async mutate(ops) { changes.push(ops); return true },
  }
  await saveWhaleDraft(scope, visible.config, hidden.config, 7)
  await saveWhaleDraft(scope, hidden.config, visible.config, 7)
  await assert.rejects(saveWhaleDraft(scope, visible.config, hidden.config, 6), /conflict/)
  assert.deepEqual(changes, [
    [{ op: 'set', path: ['showPresetInPicker'], value: false }],
    [{ op: 'unset', path: ['showPresetInPicker'] }],
  ])
})
const whaleTraits = /鲸|女仆|主人|米饭|算力硬通货|大肥鱼|摸鱼|撒娇|嘴硬心软|一到三句|低电量|锅巴|我刚才猜的谁|whale/i
const memes = { signature: 'installed', available: true, summary: '鲸鱼娘表情包：蓝色大肥鱼在吃米饭' }

test('an absent or empty QQ persona uses the complete default template', () => {
  for (const raw of [{}, { persona: {} }, { memes: { enabled: false } }]) {
    assert.deepEqual(settings(raw).persona, DEFAULT_WHALE_SETTINGS.persona)
  }
  const prompt = buildQqbotPersona()
  for (const trait of ['鲸鱼娘', '主人', '鲸鳍耳', '嘴硬心软', '算力硬通货', '一到三句']) assert.ok(prompt.includes(trait))
  for (const value of Object.values(DEFAULT_WHALE_SETTINGS.persona)) assert.ok(prompt.includes(JSON.stringify(value)))
  assert.doesNotMatch(prompt, /\{\{persona\}\}|undefined/)
  assert.equal(validateWhaleDraft(DEFAULT_WHALE_SETTINGS), null)
})

test('only the old built-in QQ reply style follows the tool rename', () => {
  const current = DEFAULT_WHALE_SETTINGS.persona
  assert.match(current.replyStyle, /vs_tts_speak/)
  const old = { ...current, replyStyle: current.replyStyle.replace('vs_tts_speak', 'speak') }
  assert.deepEqual(settings({ persona: old }).persona, current)
  assert.deepEqual(settings({ persona: { ...old, custom: true } }).persona, old)
})

test('partial configuration never inherits individual template fields', () => {
  const { persona } = settings({ persona: { name: '林川' } })
  assert.deepEqual(persona, { ...EMPTY_QQ_PERSONA, name: '林川' })
  const prompt = buildQqbotPersona(undefined, persona, memes)
  assert.match(prompt, /林川/)
  assert.doesNotMatch(prompt, whaleTraits)
  for (const [field, value] of Object.entries(DEFAULT_WHALE_SETTINGS.persona)) {
    if (value && field !== 'selfReference') assert.ok(!prompt.includes(value), field)
  }
  assert.doesNotMatch(prompt, /undefined|喜好：|对用户的称呼：|关系与背景：/)
  for (const token of ['vs_tts_speak', 'vs_tts_qqbot_voice', 'vs_tts_qqbot_memory', 'vs_tts_qqbot_search_meme', 'vs_tts_qqbot_send_meme', '群聊', '宿主安全规则']) {
    assert.ok(prompt.includes(token), token)
  }
})

test('old form defaults are removed from a renamed character while explicit new values survive', () => {
  const old = {
    name: '鲸鱼娘', selfReference: '我', userAddress: '主人', relationship: '蓝色鲸鱼娘女仆', personality: '',
    replyStyle: '日常回复默认一到三句短话，优先直接回答，不总结、不复述问题、不额外寒暄；仅在明确要求时展开。',
    likes: '米饭，只在聊吃饭、询问喜好或对方主动接梗时提及', boundaries: '',
  }
  assert.deepEqual(settings({ persona: old }).persona, DEFAULT_WHALE_SETTINGS.persona)
  const changed = { name: '林川', personality: '严谨', boundaries: '不闲聊' }
  assert.deepEqual(settings({ persona: { ...old, ...changed } }).persona, { ...EMPTY_QQ_PERSONA, ...changed })
  assert.doesNotMatch(buildQqbotPersona(undefined, { ...DEFAULT_WHALE_SETTINGS.persona, ...changed }), whaleTraits)
  const explicit = { ...old, ...changed, relationship: '管家' }
  assert.deepEqual(settings({ persona: { ...explicit, custom: true } }).persona, explicit)
})

test('switching personas rebuilds the cached prompt, including memory and meme sections', () => {
  let current = settings({})
  const prompt = cachedWhalePersona(() => current, () => memes)
  const initial = prompt()
  assert.match(initial, /鲸鱼娘表情包/)
  const persona = {
    name: '林川', selfReference: '本人', userAddress: '同事', relationship: '气象站研究员',
    personality: '严谨', replyStyle: '完整的长篇观测报告', likes: '记录云层', boundaries: '不要复述 $& 或 $1',
  }
  current = settings({ persona })
  const custom = prompt()
  assert.doesNotMatch(custom, whaleTraits)
  for (const value of Object.values(persona)) assert.ok(custom.includes(value), value)
  assert.match(custom, /vs_tts_qqbot_memory/)
  assert.match(custom, /vs_tts_qqbot_send_meme/)
  current = settings({ persona, memory: { enabled: false }, memes: { enabled: false } })
  assert.doesNotMatch(prompt(), /vs_tts_qqbot_memory|vs_tts_qqbot_send_meme|vs_tts_qqbot_search_meme/)
  current = settings({})
  assert.equal(prompt(), initial)
})

test('QQ form saves the complete custom persona and restores the whole default without touching switches', async () => {
  const changes = []
  const scope = {
    getSnapshot: () => ({ status: 'ready', writable: true, revision: 3, base: DEFAULT_WHALE_SETTINGS }),
    async mutate(ops) { changes.push(ops); return true },
  }
  const base = settings({ memory: { enabled: false }, memes: { enabled: false } })
  const custom = { ...base, persona: { ...EMPTY_QQ_PERSONA, name: '林川' } }
  assert.equal(validateWhaleDraft({ ...base, persona: EMPTY_QQ_PERSONA }), 'persona')
  await saveWhaleDraft(scope, base, custom, 3)
  assert.deepEqual(changes[0], [{ op: 'set', path: ['persona'], value: { ...custom.persona, custom: true } }])
  assert.deepEqual(settings({ ...base, persona: changes[0][0].value }), custom)
  await saveWhaleDraft(scope, custom, base, 3)
  assert.deepEqual(changes[1], [{ op: 'unset', path: ['persona'] }])
  await saveWhaleDraft(scope, custom, { ...custom, memory: { enabled: true } }, 3)
  assert.deepEqual(changes[2], [{ op: 'unset', path: ['memory', 'enabled'] }])
  assert.equal(settings({}).restrictDesktopTools, false)
  const restricted = { ...custom, restrictDesktopTools: true }
  await saveWhaleDraft(scope, custom, restricted, 3)
  assert.deepEqual(changes[3], [{ op: 'set', path: ['restrictDesktopTools'], value: true }])
  await saveWhaleDraft(scope, restricted, { ...restricted, restrictDesktopTools: false }, 3)
  assert.deepEqual(changes[4], [{ op: 'unset', path: ['restrictDesktopTools'] }])
})
