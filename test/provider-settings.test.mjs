import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_TTS_SETTINGS, resolveTtsSettings, supportsRealtimeTts, ttsSelection, availableTtsProviders, nextTtsProvider, breezeVoiceLabel } from '../lib/shared.js'
import { loadClientModule } from './helpers/client-modules.mjs'

const { saveSettingsDraft, validateSettingsDraft } = await loadClientModule('src/client/settings/save-settings.ts')

function form(initial = {}, rejectField) {
  const user = { ...initial }
  const writes = []
  return {
    user, writes,
    getSnapshot: () => ({ user, value: { ...DEFAULT_TTS_SETTINGS, ...user } }),
    async mutate(ops) {
      writes.push(ops)
      if (ops.some(op => op.path[0] === rejectField)) return false
      for (const op of ops) {
        if (op.op === 'set') user[op.path[0]] = op.value
        else delete user[op.path[0]]
      }
      return true
    },
  }
}

test('Breeze must be enabled before it can be selected and the setting persists', async () => {
  assert.equal(resolveTtsSettings({ provider: 'breeze' }).provider, 'xiaomi')
  assert.equal(resolveTtsSettings({ provider: 'breeze', breezeEnabled: true }).provider, 'breeze')
  const scope = form()
  const draft = resolveTtsSettings({ breezeEnabled: true, fishEnabled: false, provider: 'breeze' })
  await saveSettingsDraft(scope, draft, { breezeEnabled: { kind: 'set' }, fishEnabled: { kind: 'set' }, provider: { kind: 'set' } }, { xiaomi: '', doubao: '', fish: '', breeze: '' })
  assert.equal(scope.user.breezeEnabled, true)
  assert.equal(resolveTtsSettings(scope.user).provider, 'breeze')
  const disabled = resolveTtsSettings({ ...scope.user, breezeEnabled: false })
  await saveSettingsDraft(scope, disabled, { breezeEnabled: { kind: 'set' }, provider: { kind: 'set' } }, { xiaomi: '', doubao: '', fish: '', breeze: '' })
  assert.equal(scope.user.breezeEnabled, false)
  assert.equal(scope.user.provider, 'xiaomi')
})

test('provider availability supports every combination while Xiaomi remains available', () => {
  for (const [doubaoEnabled, fishEnabled, breezeEnabled, expected] of [
    [false, false, false, ['xiaomi']],
    [true, false, false, ['xiaomi', 'doubao']],
    [false, true, false, ['xiaomi', 'fish']],
    [false, false, true, ['xiaomi', 'breeze']],
    [true, true, false, ['xiaomi', 'doubao', 'fish']],
    [true, false, true, ['xiaomi', 'doubao', 'breeze']],
    [false, true, true, ['xiaomi', 'fish', 'breeze']],
    [true, true, true, ['xiaomi', 'doubao', 'fish', 'breeze']],
  ]) {
    const resolved = resolveTtsSettings({ doubaoEnabled, fishEnabled, breezeEnabled })
    assert.deepEqual(availableTtsProviders(resolved.doubaoEnabled, resolved.fishEnabled, resolved.breezeEnabled), expected)
    for (let i = 0; i < expected.length; i++) assert.equal(nextTtsProvider(expected[i], doubaoEnabled, fishEnabled, breezeEnabled), expected[(i + 1) % expected.length])
  }
  assert.equal(resolveTtsSettings({ doubaoEnabled: false, fishEnabled: true, breezeEnabled: true, provider: 'doubao' }).provider, 'xiaomi')
  assert.equal(resolveTtsSettings({ doubaoEnabled: true, fishEnabled: true, breezeEnabled: false, provider: 'breeze' }).provider, 'xiaomi')
})

test('saving one or all providers preserves credentials and falls back from a disabled selection', async () => {
  const scope = form({
    provider: 'breeze', doubaoEnabled: true, fishEnabled: true, breezeEnabled: true,
    apiKey: 'sk-xiaomi', doubaoApiKey: 'doubao-key', fishApiKey: 'fish-key', breezeApiKey: 'breeze-key',
  })
  const switches = { doubaoEnabled: { kind: 'set' }, fishEnabled: { kind: 'set' }, breezeEnabled: { kind: 'set' } }
  const single = resolveTtsSettings({ ...scope.user, doubaoEnabled: false, fishEnabled: false, breezeEnabled: false })
  await saveSettingsDraft(scope, single, switches, { xiaomi: '', doubao: '', fish: '', breeze: '' })
  assert.equal(scope.user.provider, 'xiaomi')
  assert.deepEqual(availableTtsProviders(scope.user.doubaoEnabled, scope.user.fishEnabled, scope.user.breezeEnabled), ['xiaomi'])
  assert.equal(scope.writes.length, 1)
  assert.deepEqual([scope.user.apiKey, scope.user.doubaoApiKey, scope.user.fishApiKey, scope.user.breezeApiKey],
    ['sk-xiaomi', 'doubao-key', 'fish-key', 'breeze-key'])

  const all = resolveTtsSettings({ ...scope.user, doubaoEnabled: true, fishEnabled: true, breezeEnabled: true, provider: 'fish' })
  await saveSettingsDraft(scope, all, { ...switches, provider: { kind: 'set' } }, { xiaomi: '', doubao: '', fish: '', breeze: '' })
  const restored = resolveTtsSettings(scope.user)
  assert.deepEqual(availableTtsProviders(restored.doubaoEnabled, restored.fishEnabled, restored.breezeEnabled), ['xiaomi', 'doubao', 'fish', 'breeze'])
  assert.equal(restored.provider, 'fish')
  assert.equal(scope.writes.length, 2)
})

test('provider availability persists atomically without deleting credentials', async () => {
  const scope = form({ provider: 'doubao', doubaoApiKey: 'doubao-key', breezeApiKey: 'breeze-key', breezeEnabled: true })
  const draft = resolveTtsSettings({ ...scope.user, doubaoEnabled: false, provider: 'xiaomi' })
  await saveSettingsDraft(scope, draft, { doubaoEnabled: { kind: 'set' }, provider: { kind: 'set' } }, { xiaomi: '', doubao: '', breeze: '' })
  assert.equal(scope.writes.length, 1)
  assert.equal(scope.user.doubaoEnabled, false)
  assert.equal(scope.user.provider, 'xiaomi')
  assert.equal(scope.user.doubaoApiKey, 'doubao-key')
  assert.equal(scope.user.breezeApiKey, 'breeze-key')
})

test('provider settings retain separate credentials, models and voices across switches', async () => {
  const scope = form({ apiKey: 'sk-original', voice: '茉莉', model: 'mimo-v2.5-tts-voicedesign' })
  const draft = resolveTtsSettings({ ...scope.user, provider: 'doubao', doubaoVoice: 'my-standard' })
  await saveSettingsDraft(scope, draft, { provider: { kind: 'set' }, doubaoVoice: { kind: 'set' }, doubaoApiKey: { kind: 'set' } }, { xiaomi: '', doubao: 'new-doubao' })
  assert.equal(scope.writes.length, 1)
  assert.equal(scope.writes[0].length, 3)
  assert.equal(scope.user.apiKey, 'sk-original')
  assert.equal(scope.user.doubaoApiKey, 'new-doubao')
  assert.equal(ttsSelection(resolveTtsSettings(scope.user)).voice, 'my-standard')
  await saveSettingsDraft(scope, resolveTtsSettings({ ...scope.user, provider: 'xiaomi' }), { provider: { kind: 'set' } }, { xiaomi: '', doubao: '' })
  assert.equal(scope.user.model, 'mimo-v2.5-tts-voicedesign')
  assert.equal(scope.user.voice, '茉莉')
  assert.equal(scope.user.doubaoVoice, 'my-standard')
  assert.equal(scope.user.doubaoApiKey, 'new-doubao')
})

test('replacing one credential preserves the other provider credential', async () => {
  const scope = form({ apiKey: 'sk-one', doubaoApiKey: 'two' })
  await saveSettingsDraft(scope, resolveTtsSettings(scope.user), { doubaoApiKey: { kind: 'set' } }, { xiaomi: '', doubao: 'replacement' })
  assert.deepEqual(scope.writes, [[{ op: 'set', path: ['doubaoApiKey'], value: 'replacement' }]])
  assert.equal(scope.user.apiKey, 'sk-one')
  assert.equal(scope.user.doubaoApiKey, 'replacement')
})

test('Breeze, Doubao and Xiaomi preset voices support streaming speech', () => {
  assert.equal(supportsRealtimeTts(resolveTtsSettings({ provider: 'breeze', breezeEnabled: true })), true)
  assert.equal(supportsRealtimeTts(resolveTtsSettings({ provider: 'doubao' })), true)
  assert.equal(supportsRealtimeTts(resolveTtsSettings({ provider: 'xiaomi', model: 'mimo-v2.5-tts' })), true)
  assert.equal(supportsRealtimeTts(resolveTtsSettings({ provider: 'xiaomi', model: 'mimo-v2.5-tts-voicedesign' })), false)
})

test('Breeze preset voices resolve display names and custom IDs stay literal', () => {
  assert.equal(breezeVoiceLabel('voc_rh6e8hdbraz6'), '哈基米娘')
  assert.equal(breezeVoiceLabel('  voc_xb3zjqcmwp44  '), '晨曦讲解员')
  assert.equal(breezeVoiceLabel('voc_custom_voice'), 'voc_custom_voice')
})

test('Breeze API keys persist to the Breeze secret field and leave other provider keys unchanged', async () => {
  const scope = form({ apiKey: 'sk-xiaomi', doubaoApiKey: 'doubao-key', provider: 'breeze' })
  const breezeKey = 'brz_test-key_for-save'
  await saveSettingsDraft(scope, resolveTtsSettings(scope.user), { breezeApiKey: { kind: 'set' } }, { xiaomi: '', doubao: '', breeze: breezeKey })
  assert.deepEqual(scope.writes, [[{ op: 'set', path: ['breezeApiKey'], value: breezeKey }]])
  assert.equal(scope.user.breezeApiKey, breezeKey)
  assert.equal(scope.user.apiKey, 'sk-xiaomi')
  assert.equal(scope.user.doubaoApiKey, 'doubao-key')
})

test('Breeze key validation rejects embedded line breaks without attempting a write', async () => {
  const scope = form({ provider: 'breeze' })
  await assert.rejects(saveSettingsDraft(scope, resolveTtsSettings(scope.user), { breezeApiKey: { kind: 'set' } }, { xiaomi: '', doubao: '', breeze: 'brz_test\nkey' }), /api-key-rejected/)
  assert.deepEqual(scope.writes, [])
})

test('rejected writes preserve the selected provider and leave caller-owned drafts intact for retry', async () => {
  const scope = form({ provider: 'xiaomi' }, 'doubaoApiKey')
  const draft = resolveTtsSettings({ provider: 'doubao', doubaoVoice: 'new-voice' })
  const keys = { xiaomi: '', doubao: 'new-doubao' }
  const changes = { provider: { kind: 'set' }, doubaoVoice: { kind: 'set' }, doubaoApiKey: { kind: 'set' } }
  await assert.rejects(saveSettingsDraft(scope, draft, changes, keys), Error)
  assert.equal(scope.user.provider, 'xiaomi')
  assert.deepEqual(scope.user, { provider: 'xiaomi' })
  assert.equal(scope.writes.length, 1)
  assert.equal(keys.doubao, 'new-doubao')
  assert.equal(changes.doubaoApiKey.kind, 'set')
})

test('missing clone voice and invalid Xiaomi key are rejected before any settings write', async () => {
  const scope = form()
  const draft = resolveTtsSettings({ provider: 'doubao', doubaoModel: 'seed-icl-2.0' })
  assert.equal(validateSettingsDraft(draft), 'voice-required')
  await assert.rejects(saveSettingsDraft(scope, draft, { provider: { kind: 'set' } }, { xiaomi: '', doubao: '' }), /voice-required/)
  await assert.rejects(saveSettingsDraft(scope, DEFAULT_TTS_SETTINGS, { apiKey: { kind: 'set' } }, { xiaomi: 'wrong-key', doubao: '' }), /api-key-rejected/)
  assert.deepEqual(scope.writes, [])
})

test('standard and clone voice selections remain independent', () => {
  const base = resolveTtsSettings({ provider: 'doubao', doubaoVoice: 'standard', doubaoClonedVoice: 'clone' })
  assert.equal(ttsSelection(base).voice, 'standard')
  assert.equal(ttsSelection({ ...base, doubaoModel: 'seed-icl-2.0' }).voice, 'clone')
  assert.equal(ttsSelection({ ...base, provider: 'xiaomi' }).voice, DEFAULT_TTS_SETTINGS.voice)
})

test('instructions save independently, survive provider switches and reset by removing their override', async () => {
  const scope = form({ instruction: 'Xiaomi context', voiceDesignPrompt: 'Xiaomi design', doubaoApiKey: 'saved-key' })
  assert.equal(resolveTtsSettings(scope.user).doubaoInstruction, '')
  const draft = resolveTtsSettings({ ...scope.user, provider: 'doubao', doubaoInstruction: 'my delivery' })
  await saveSettingsDraft(scope, draft, { provider: { kind: 'set' }, doubaoInstruction: { kind: 'set' } }, { xiaomi: '', doubao: '' })
  assert.equal(scope.user.doubaoInstruction, 'my delivery')
  await saveSettingsDraft(scope, { ...draft, provider: 'xiaomi' }, { provider: { kind: 'set' } }, { xiaomi: '', doubao: '' })
  assert.equal(scope.user.doubaoInstruction, 'my delivery')
  assert.equal(scope.user.instruction, 'Xiaomi context')
  assert.equal(scope.user.voiceDesignPrompt, 'Xiaomi design')
  await saveSettingsDraft(scope, { ...draft, provider: 'xiaomi', instruction: 'Xiaomi delivery' }, { instruction: { kind: 'set' } }, { xiaomi: '', doubao: '' })
  assert.equal(scope.user.instruction, 'Xiaomi delivery')
  assert.equal(scope.user.doubaoInstruction, 'my delivery')
  await saveSettingsDraft(scope, draft, { instruction: { kind: 'clear' } }, { xiaomi: '', doubao: '' })
  assert.equal(Object.hasOwn(scope.user, 'instruction'), false)
  await saveSettingsDraft(scope, { ...draft, doubaoInstruction: '' }, { doubaoInstruction: { kind: 'clear' } }, { xiaomi: '', doubao: '' })
  assert.equal(Object.hasOwn(scope.user, 'doubaoInstruction'), false)
  assert.equal(scope.user.doubaoApiKey, 'saved-key')
})

test('erasing a key draft leaves the saved credentials unchanged', async () => {
  const scope = form({ apiKey: 'sk-saved', doubaoApiKey: 'saved-doubao' })
  await saveSettingsDraft(scope, resolveTtsSettings({ ...scope.user, provider: 'doubao' }), { apiKey: { kind: 'set' }, doubaoApiKey: { kind: 'set' }, provider: { kind: 'set' } }, { xiaomi: '  ', doubao: '' })
  assert.equal(scope.user.apiKey, 'sk-saved')
  assert.equal(scope.user.doubaoApiKey, 'saved-doubao')
  assert.deepEqual(scope.writes, [[{ op: 'set', path: ['provider'], value: 'doubao' }]])
})

test('unchanged settings and absent overrides do not submit a mutation', async () => {
  const scope = form()
  await saveSettingsDraft(scope, resolveTtsSettings(), { voiceVolume: { kind: 'set' }, instruction: { kind: 'clear' } }, { xiaomi: '', doubao: '' })
  assert.deepEqual(scope.writes, [])
})
