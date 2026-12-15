import test from 'node:test'
import assert from 'node:assert/strict'
import './support/host-fixtures.mjs'
import {
  BREEZE_VOICE_CATALOG,
  BuiltinVoice,
  DOUBAO_VOICE_CATALOG,
  FISH_VOICE_CATALOG,
  VoiceCatalog,
  XIAOMI_DESIGN_VOICE_CATALOG,
  XIAOMI_VOICE_CATALOG,
} from '../lib/shared.js'

const { buildVoiceReadingVoiceSource } = await import('../src/client/settings/voice-reading-options.ts')
const { resolveTtsSettings } = await import('../src/utils/settings.ts')

test('voice reading keeps preset gender without adding descriptions or guessing custom voice gender', () => {
  for (const [catalog, config] of [
    [XIAOMI_VOICE_CATALOG, { provider: 'xiaomi' }],
    [XIAOMI_DESIGN_VOICE_CATALOG, { provider: 'xiaomi', model: 'mimo-v2.5-tts-voicedesign' }],
    [DOUBAO_VOICE_CATALOG, { provider: 'doubao' }],
    [FISH_VOICE_CATALOG, { provider: 'fish' }],
    [BREEZE_VOICE_CATALOG, { provider: 'breeze' }],
  ]) {
    const { choices } = buildVoiceReadingVoiceSource({ ...resolveTtsSettings(undefined), ...config })
    for (const voice of catalog) {
      const choice = choices.find(item => item.value === voice.value)
      assert.equal(choice.label, voice.name)
      assert.equal(choice.gender, voice.gender)
      assert.equal(choice.detail, undefined)
      if (catalog === XIAOMI_DESIGN_VOICE_CATALOG) assert.equal(choice.avatarId, voice.id)
    }
  }
  const preset = FISH_VOICE_CATALOG.items[0]
  const { choices } = buildVoiceReadingVoiceSource({ ...resolveTtsSettings(undefined), provider: 'fish', fishVoice: preset.value }, [], {
    fish: { names: { [preset.value]: 'Nickname', custom: 'Female voice' }, history: ['custom'] },
  })
  assert.deepEqual(choices[0], { value: preset.value, label: 'Nickname', gender: preset.gender })
  assert.deepEqual(choices.at(-1), { value: 'custom', label: 'Female voice' })
})

test('all built-in voice catalogs expose OOP BuiltinVoice instances with complete metadata', () => {
  const catalogs = [
    XIAOMI_VOICE_CATALOG,
    XIAOMI_DESIGN_VOICE_CATALOG,
    DOUBAO_VOICE_CATALOG,
    FISH_VOICE_CATALOG,
    BREEZE_VOICE_CATALOG,
  ]

  for (const catalog of catalogs) {
    assert.ok(catalog instanceof VoiceCatalog)
    assert.ok(catalog.size > 0)
    const seenValues = new Set()
    for (const voice of catalog) {
      assert.ok(voice instanceof BuiltinVoice)
      assert.ok(voice.name.trim().length > 0)
      assert.ok(voice.value.trim().length > 0)
      assert.ok(!seenValues.has(voice.value), `duplicate voice value ${voice.value}`)
      seenValues.add(voice.value)
      const meta = voice.toDisplayMeta()
      assert.ok(meta.gender === 'female' || meta.gender === 'male')
      assert.ok(typeof meta.languageBadge === 'string' && meta.languageBadge.length > 0)
      assert.ok(meta.description.trim().length > 0)
    }
  }
})

test('Breeze catalog places the four Dafeiyu voices first and renders multilingual badges', () => {
  assert.equal(BREEZE_VOICE_CATALOG.size, 30)
  assert.deepEqual(
    BREEZE_VOICE_CATALOG.items.slice(0, 4).map(voice => voice.name),
    ['大肥鱼（迷糊版）', '大肥鱼（机灵版）', '大肥鱼（偶像版）', '大肥鱼（破晓版）'],
  )
  assert.equal(BREEZE_VOICE_CATALOG.findByValue('voc_m9kcqkupqpfr')?.languageBadge(), '中文·台湾')
  assert.equal(BREEZE_VOICE_CATALOG.findByValue('voc_rpabqqxus4p5')?.languageBadge(), 'EN')
  assert.equal(BREEZE_VOICE_CATALOG.findByValue('voc_6tdsy3xy38pz')?.languageBadge(), '日本語')
  assert.equal(BREEZE_VOICE_CATALOG.findByValue('voc_k6rd75pvqz3x')?.languageBadge(), '한국어')
})
