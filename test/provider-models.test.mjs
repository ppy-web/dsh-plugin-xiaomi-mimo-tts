import assert from 'node:assert/strict'
import test from 'node:test'
import './support/host-fixtures.mjs'

const {
  DOUBAO_V3_MODEL, DOUBAO_V3_VOICE_CATALOG, DOUBAO_VOICE_CATALOG, DOUBAO_INLINE_TAGS,
  audioTagProvider, countTtsSpeechCharacters, prepareTtsText, prepareProviderTtsText, resolveTtsSettings, stripInlineAudioTags, ttsSelection,
} = await import('../src/shared.ts')
const { splitProviderText } = await import('../src/text/split-provider-text.ts')
const { speechCapabilities } = await import('../src/host/capabilities.ts')
const { synthesisOptions } = await import('../src/host/validation.ts')
const { prepareSpeechRequest, synthesizeCompleteAudio } = await import('../src/host/complete-synthesis.ts')
const { buildVoiceReadingVoiceSource } = await import('../src/client/settings/voice-reading-options.ts')
const { buildQqVoiceCatalog } = await import('../src/client/settings/qqbot-voice-catalog.ts')
const { buildDoubaoStandardPresetChoices, buildDoubaoStandardCustomVoiceChoices } = await import('../src/client/studio/studio-voice-options.ts')
const { validateSettingsDraft } = await import('../src/client/settings/save-settings.ts')
const { readVoiceIdLibrary } = await import('../src/client/settings/voice-id-history.ts')
const doubao = resolveTtsSettings({ provider: 'doubao', doubaoModel: DOUBAO_V3_MODEL, doubaoApiKey: 'test', doubaoClonedVoice: 'S_test' })

test('Doubao 3.0 has a distinct catalog across the host, studio, QQ and reading panel', () => {
  assert.equal(DOUBAO_V3_VOICE_CATALOG.size, 69)
  const ids = DOUBAO_V3_VOICE_CATALOG.values()
  assert.equal(new Set(ids).size, 69)
  assert.ok(ids.every(id => !DOUBAO_VOICE_CATALOG.has(id)))
  assert.equal(DOUBAO_V3_VOICE_CATALOG.findByValue(ttsSelection(doubao).voice).name, '团子 3.0')
  const tvb = DOUBAO_V3_VOICE_CATALOG.findByValue('multi_female_tvbnv_v3_uranus_bigtts')
  for (const label of ['剪映同款', '抖音同款', '豆包同款']) assert.ok(tvb.toDisplayMeta().description.includes(label))
  const library = readVoiceIdLibrary()
  library.standard.history.push('old-voice')
  library.doubaoV3.history.push('new-voice')
  const source = buildVoiceReadingVoiceSource(doubao, [], library)
  assert.equal(source.field, 'doubaoV3Voice')
  assert.deepEqual(source.choices.map(choice => choice.value), [...ids, 'new-voice'])
  assert.deepEqual(buildDoubaoStandardPresetChoices(library, DOUBAO_V3_MODEL).map(choice => choice.id), ids)
  assert.deepEqual(buildDoubaoStandardCustomVoiceChoices(library, doubao, [], DOUBAO_V3_MODEL).map(choice => choice.id), ['new-voice'])
  const qq = buildQqVoiceCatalog(doubao, null, library).filter(voice => voice.model === DOUBAO_V3_MODEL)
  assert.deepEqual(qq.map(voice => voice.voice), [...ids, 'new-voice'])
  const provider = speechCapabilities(doubao).providers.find(item => item.id === 'doubao')
  assert.equal(provider.selectedModel, DOUBAO_V3_MODEL)
  const v3 = provider.models.find(item => item.id === DOUBAO_V3_MODEL)
  assert.deepEqual(v3.voices.map(voice => voice.id), ids)
  assert.ok(v3.speechInstruction && v3.audioTags && v3.duplex)
  assert.ok(provider.models.filter(m => m !== v3).every(m => !m.audioTags))
})

test('per-request model selection isolates standard, cloned and 3.0 voices and rejects known mismatches', () => {
  assert.equal(ttsSelection(synthesisOptions(doubao, { model: 'seed-icl-2.0' })).voice, 'S_test')
  assert.equal(ttsSelection(synthesisOptions(doubao, { model: 'seed-tts-2.0' })).voice, doubao.doubaoVoice)
  const custom = synthesisOptions(doubao, { voice: 'new-custom-id' })
  assert.equal(ttsSelection(custom).voice, 'new-custom-id')
  assert.equal(custom.doubaoVoice, doubao.doubaoVoice)
  assert.equal(custom.doubaoClonedVoice, 'S_test')
  assert.equal(validateSettingsDraft(doubao), null)
  assert.equal(validateSettingsDraft({ ...doubao, doubaoV3Voice: '  ' }), 'voice-required')
  assert.equal(validateSettingsDraft({ ...doubao, doubaoV3Voice: 'custom-voice' }), null)
  assert.equal(validateSettingsDraft({ ...doubao, doubaoV3Voice: ' ' + doubao.doubaoVoice }), 'voice-unavailable')
  assert.throws(() => synthesisOptions(doubao, { voice: doubao.doubaoVoice }), { code: 'voice-unavailable' })
  assert.throws(() => synthesisOptions(doubao, { model: 'seed-tts-2.0', voice: doubao.doubaoV3Voice }), { code: 'voice-unavailable' })
})

test('all 36 Chinese and English tag pairs survive normalization without leaking into unsupported speech', () => {
  assert.equal(DOUBAO_INLINE_TAGS.size, 72)
  for (const tag of DOUBAO_INLINE_TAGS) {
    const input = tag + '你好'
    assert.equal(prepareProviderTtsText(input, doubao), input, tag)
    assert.equal(prepareProviderTtsText(input, ttsSelection(doubao), true), input, tag)
    assert.equal(countTtsSpeechCharacters(input), 2, tag)
    assert.equal(prepareTtsText(input), '你好', tag)
    assert.equal(stripInlineAudioTags(input).trim(), '你好', tag)
    assert.equal(prepareProviderTtsText(input, { provider: 'doubao', model: 'seed-tts-2.0' }), '你好', tag)
  }
  assert.equal(prepareProviderTtsText('[sighing][轻笑]你好，[开心]欢迎。', doubao), '[轻笑]你好,[开心]欢迎.')
  assert.equal(prepareProviderTtsText('[轻笑][开心]你好', doubao), '[轻笑][开心]你好')
  assert.equal(prepareProviderTtsText('请点[设置]继续', doubao, true), '请点设置继续')
  assert.equal(prepareProviderTtsText('[开心](https://example.com)是链接', doubao), '开心是链接')
  assert.equal(prepareProviderTtsText('请读[第十二章]', { provider: 'fish', model: 's3-pro-free' }), '请读第十二章')
  assert.equal(prepareProviderTtsText('[官网](https://example.com)和[说明][ref]', doubao), '官网和说明')
  const chunks = splitProviderText('Hello there [clears throat] welcome.', 18, true)
  assert.ok(chunks.some(s => s.includes('[clears throat]')))
  assert.equal(audioTagProvider({ provider: 'fish', model: 'drama-3' }), undefined)
})

test('Fish S3 and Breeze Multilingual route to the right model and keep provider-specific tags', async t => {
  const base = resolveTtsSettings({ fishApiKey: 'test', breezeApiKey: 'test', breezeEnabled: true })
  assert.equal(base.fishModel, 's3-pro-free')
  assert.equal(prepareProviderTtsText('请点[设置]继续', { provider: 'breeze' }), '请点设置继续')
  assert.equal(countTtsSpeechCharacters('[whispering][笑い](breathing heavily)Hello'), 5)
  assert.equal(prepareProviderTtsText('(cries) (breathes heavily) (sings) (hums) (pauses) (sniffles) (lip smacks)', { provider: 'breeze' }),
    '(crying) (breathing heavily) (singing) (humming) (pause) (sniffs) (smacks lips)')
  assert.equal(prepareProviderTtsText('[笑い]こんにちは[웃음]', { provider: 'breeze' }), '[笑い]こんにちは[웃음]')
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, headers: new Headers(init.headers), body: JSON.parse(init.body) })
    return new Response('ID3-Test', { headers: { 'content-type': 'audio/mpeg' } })
  })
  for (const [provider, model, input] of [
    ['fish', 's3-pro-free', '[whispering]Hello'], ['fish', 's3-pro', '[laughing]Hi'],
    ['breeze', 'breeze-tts-2-multilingual', '[笑い]こんにちは'], ['breeze', 'breeze-tts-2', '(singing)Hello'],
    ['breeze', 'breeze-tts-2.6', '[轻笑]你好世界'],
  ]) {
    const { settings, text } = prepareSpeechRequest(base, { text: input, model, provider })
    assert.equal(ttsSelection(settings).model, model)
    assert.equal(text, input)
    await synthesizeCompleteAudio(settings, text, 'mp3', new AbortController())
    const request = calls.at(-1)
    assert.equal(request.body.text, input)
    assert.equal(provider === 'fish' ? request.headers.get('model') : request.body.model_id, model)
  }
  const breezeCaps = speechCapabilities({ ...base, breezeModel: 'breeze-tts-2.6' }).providers.find(p => p.id === 'breeze')
  assert.equal(breezeCaps.selectedModel, 'breeze-tts-2.6')
  assert.equal(breezeCaps.models.find(m => m.id === 'breeze-tts-2.6').duplex, true)
  assert.equal(breezeCaps.models.find(m => m.id === 'breeze-tts-2').duplex, false)
  assert.equal(breezeCaps.models.find(m => m.id === 'breeze-tts-2-multilingual').duplex, false)
  assert.throws(() => synthesisOptions(base, { provider: 'breeze', model: 'unknown' }), { code: 'invalid-model' })
})

test('Fish recognition sends a Transcribe 2 Pro request with WAV audio and reads plain text', async () => {
  const { transcribeFish } = await import('../src/passport/fish-asr.ts')
  const text = await transcribeFish('fake', Buffer.alloc(640), 5000, new AbortController().signal, async (url, init) => {
    assert.equal(url, 'https://api.fish.audio/v1/asr')
    assert.equal(init.headers.model, 'transcribe-2-pro')
    assert.equal(init.body.get('ignore_timestamps'), 'true')
    const audio = init.body.get('audio')
    assert.equal(audio.type, 'audio/wav')
    assert.equal(Buffer.from(await audio.arrayBuffer()).toString('ascii', 0, 4), 'RIFF')
    return Response.json({ text: '听到了' })
  })
  assert.equal(text, '听到了')
})

test('QQ voice catalog, availability, runtime QqVoices and Host TTS provider only expose enabled providers and selected models', async () => {
  const { qqVoiceAvailable, selectedQqProviderModel } = await import('../src/client/settings/qqbot-voice-catalog.ts')
  const { QqVoices } = await import('../src/host/qqbot-voices.ts')
  const { textToSpeechProvider } = await import('../src/host/text-to-speech-providers.ts')
  const settings = resolveTtsSettings({
    provider: 'fish',
    apiKey: 'sk-valid-key-1234567890',
    model: 'mimo-v2.5-tts',
    doubaoApiKey: 'doubao-valid',
    doubaoEnabled: true,
    doubaoModel: DOUBAO_V3_MODEL,
    fishApiKey: 'fish-valid',
    fishEnabled: true,
    fishModel: 's3-pro-free',
    breezeApiKey: 'breeze-valid',
    breezeEnabled: false,
    breezeModel: 'breeze-tts-2-multilingual',
  })
  const externalEngine = {
    provider: 'external:multi',
    revision: 1,
    name: 'External Multi',
    ready: true,
    formats: ['wav'],
    maxTextLength: 100,
    streaming: false,
    configurationId: 'cfg-1',
    selection: { model: 'ext-2', voice: 'v2' },
    models: [
      { id: 'ext-1', name: 'Ext 1', voices: [{ id: 'v1', name: 'Voice 1' }] },
      { id: 'ext-2', name: 'Ext 2', voices: [{ id: 'v2', name: 'Voice 2' }] },
    ],
  }
  const roles = [
    { id: 'r1', name: 'Fish Selected', color: '#000', provider: 'fish', model: 's3-pro-free', voice: 'custom-fish-1', voiceRate: 1, createdAt: 0, updatedAt: 0 },
    { id: 'r2', name: 'Fish Other Model', color: '#000', provider: 'fish', model: 's2.1-pro', voice: 'custom-fish-2', voiceRate: 1, createdAt: 0, updatedAt: 0 },
    { id: 'r3', name: 'Disabled Role', color: '#000', provider: 'fish', model: 's3-pro-free', voice: 'custom-fish-3', voiceRate: 1, enabled: false, createdAt: 0, updatedAt: 0 },
  ]
  const catalog = buildQqVoiceCatalog(settings, externalEngine, readVoiceIdLibrary(), roles)
  assert.deepEqual([...new Set(catalog.filter(v => v.provider === 'fish').map(v => v.model))], ['s3-pro-free'])
  assert.deepEqual([...new Set(catalog.filter(v => v.provider === 'breeze').map(v => v.model))], ['breeze-tts-2-multilingual'])
  assert.deepEqual([...new Set(catalog.filter(v => v.provider === 'doubao').map(v => v.model))], [DOUBAO_V3_MODEL])
  assert.deepEqual([...new Set(catalog.filter(v => v.provider === 'xiaomi').map(v => v.model))], ['mimo-v2.5-tts'])
  assert.deepEqual([...new Set(catalog.filter(v => v.provider === 'external:multi').map(v => v.model))], ['ext-2'])
  assert.ok(catalog.some(v => v.voice === 'custom-fish-1'))
  assert.ok(!catalog.some(v => v.voice === 'custom-fish-2'))
  assert.ok(!catalog.some(v => v.voice === 'custom-fish-3'))
  assert.equal(selectedQqProviderModel('xiaomi', { ...settings, model: 'browser-local-fallback' }, null), 'mimo-v2.5-tts')

  const statuses = { xiaomi: 'recognized', doubao: 'recognized', fish: 'recognized', breeze: 'recognized' }
  assert.equal(qqVoiceAvailable({ provider: 'fish', model: 's3-pro-free', voice: '', name: 'Default', voiceDesignPrompt: '', configurationId: '' }, settings, externalEngine, statuses), true)
  assert.equal(qqVoiceAvailable({ provider: 'fish', model: 's3-pro', voice: '', name: 'Other', voiceDesignPrompt: '', configurationId: '' }, settings, externalEngine, statuses), false)
  assert.equal(qqVoiceAvailable({ provider: 'breeze', model: 'breeze-tts-2-multilingual', voice: 'voc_8yud7hz7c9q2', name: 'Breeze', voiceDesignPrompt: '', configurationId: '' }, settings, externalEngine, statuses), false)
  assert.equal(qqVoiceAvailable({ provider: 'external:multi', model: 'ext-2', voice: 'v2', name: 'V2', voiceDesignPrompt: '', configurationId: 'cfg-1' }, settings, externalEngine, statuses), true)
  assert.equal(qqVoiceAvailable({ provider: 'external:multi', model: 'ext-1', voice: 'v1', name: 'V1', voiceDesignPrompt: '', configurationId: 'cfg-1' }, settings, externalEngine, statuses), false)

  const configuredVoices = [
    { id: 'f-selected', name: 'Fish S3 Free', provider: 'fish', model: 's3-pro-free', voice: '', voiceDesignPrompt: '', configurationId: '' },
    { id: 'f-other', name: 'Fish S2.1', provider: 'fish', model: 's2.1-pro', voice: '', voiceDesignPrompt: '', configurationId: '' },
    { id: 'e-selected', name: 'Ext 2', provider: 'external:multi', model: 'ext-2', voice: 'v2', voiceDesignPrompt: '', configurationId: 'cfg-1' },
    { id: 'e-other', name: 'Ext 1', provider: 'external:multi', model: 'ext-1', voice: 'v1', voiceDesignPrompt: '', configurationId: 'cfg-1' },
  ]
  const qqVoices = new QqVoices(
    { load: async () => 'f-other', save: async () => {}, drain: async () => {} },
    { inspect: async () => ({ kind: 'qqbot', identity: { key: 'qq:1' } }) },
    { engineState: () => externalEngine },
    () => configuredVoices,
    () => true,
    provider => provider !== 'breeze',
    (provider, model) => provider === 'fish' && model === 's3-pro-free',
  )
  assert.deepEqual(qqVoices.catalog().map(v => v.id), ['f-selected', 'e-selected'])
  const resolved = await qqVoices.resolve({ id: 'agent-1' }, 1, new AbortController().signal)
  assert.equal(resolved.fallback, true)

  const disabledBreeze = textToSpeechProvider('breeze', () => settings, () => () => {})
  assert.equal(disabledBreeze.availability.snapshot().phase, 'failed')
  const enabledFish = textToSpeechProvider('fish', () => settings, () => () => {})
  assert.equal(enabledFish.availability.snapshot().phase, 'ready')
})
