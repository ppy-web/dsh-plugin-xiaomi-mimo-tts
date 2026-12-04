import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { Config, readConfig } from '../lib/index.js'
import { resolveTtsSettings } from '../lib/shared.js'
import { loadClientModule } from './helpers/client-modules.mjs'
import { withBrowserPlayback } from './helpers/browser-playback.mjs'
import { withDoubaoServer } from './helpers/doubao-server.mjs'

const { synthesisOptions } = await loadClientModule('src/host/validation.ts')
const { requestMessages } = await loadClientModule('src/host/synthesis.ts')
const { PlaybackController } = await loadClientModule('src/client/playback/playback-controller.ts')
const { DoubaoSession } = await loadClientModule('src/host/doubao.ts')
const SEED = 0x5158e82
const provider = fc.constantFrom('xiaomi', 'doubao', 'fish', 'breeze')
const word = fc.array(fc.constantFrom('a', 'Z', '0', '甲', '乙', ' ', '-', '_'), { maxLength: 20 }).map(parts => parts.join(''))
const enabledSettings = fields => resolveTtsSettings({ doubaoEnabled: true, fishEnabled: true, breezeEnabled: true, ...fields })

test('generated provider speed overrides are validated and applied only to supported engines', () => {
  const rate = fc.integer({ min: 50, max: 200 }).map(value => value / 100)
  fc.assert(fc.property(provider, rate, fc.boolean(), (selected, speed, explicitProvider) => {
    const settings = enabledSettings({ provider: selected, voiceRate: 1.1 })
    const before = structuredClone(settings)
    const body = { ...(explicitProvider ? { provider: selected } : {}), voiceRate: speed }
    const result = synthesisOptions(settings, body)
    assert.equal(result.provider, selected)
    assert.equal(result.voiceRate, selected === 'xiaomi' ? 1.1 : Math.round(speed * 10) / 10)
    assert.deepEqual(settings, before)
  }), { seed: SEED, numRuns: 500 })

  const invalid = fc.oneof(
    fc.constantFrom(null, false, true, '1.5', [], {}, NaN, Infinity, -Infinity),
    fc.integer({ min: -1000, max: 49 }).map(value => value / 100),
    fc.integer({ min: 201, max: 1000 }).map(value => value / 100),
  )
  fc.assert(fc.property(provider, invalid, (selected, speed) => {
    const settings = enabledSettings({ provider: selected, voiceRate: 1.1 })
    if (selected === 'xiaomi') assert.equal(synthesisOptions(settings, { voiceRate: speed }).voiceRate, 1.1)
    else assert.throws(() => synthesisOptions(settings, { voiceRate: speed }), { code: 'invalid-voice-rate' })
    assert.throws(() => synthesisOptions(settings, { voiceRate: speed, speechInstruction: null }), { code: 'invalid-speech-instruction' })
  }), { seed: SEED + 1, numRuns: 500 })
})

test('generated unknown profile fields do not interfere with secret settings or mutate saved arrays', () => {
  const unknownValue = fc.oneof(fc.integer(), fc.boolean(), fc.string({ maxLength: 16 }), fc.constant(null))
  const sources = fc.uniqueArray(fc.constantFrom('dsh-pet', 'dsh-whale-musume', 'question-titles', 'approvals', 'job-results', 'subagent-results'), { maxLength: 6 })
  fc.assert(fc.property(word, word, word, word, sources, fc.array(unknownValue, { maxLength: 8 }), (xiaomi, doubao, fish, breeze, selected, unknown) => {
    const stored = Config({ apiKey: xiaomi, doubaoApiKey: doubao, fishApiKey: fish, breezeApiKey: breeze, announcementSources: selected })
    for (const [index, value] of unknown.entries()) stored[`legacy_${index}`] = value
    const result = readConfig(stored)
    assert.deepEqual([result.apiKey, result.doubaoApiKey, result.fishApiKey, result.breezeApiKey], [xiaomi, doubao, fish, breeze])
    assert.deepEqual(result.announcementSources, selected)
    for (const index of unknown.keys()) assert.equal(Object.hasOwn(result, `legacy_${index}`), false)
    result.announcementSources.push('not-a-source')
    assert.deepEqual(stored.announcementSources.get(), selected)
    assert.deepEqual(readConfig(stored).announcementSources, selected)
  }), { seed: SEED + 2, numRuns: 200 })
})

test('generated Xiaomi instructions select exactly one intended style context', () => {
  fc.assert(fc.property(
    fc.constantFrom('mimo-v2.5-tts', 'mimo-v2.5-tts-voicedesign'), word, word, word, fc.option(word, { nil: undefined }), word,
    (model, prompt, preset, savedInstruction, override, text) => {
      const settings = enabledSettings({ model, voiceDesignPrompt: prompt, presetStylePrompt: preset, instruction: savedInstruction, doubaoInstruction: 'separate-provider-style' })
      const selected = synthesisOptions(settings, override === undefined ? {} : { speechInstruction: override })
      const instruction = (override ?? savedInstruction).trim()
      const context = model.endsWith('voicedesign') ? [prompt.trim(), instruction].filter(Boolean).join('\n') : instruction || preset.trim()
      const expected = [...(context ? [{ role: 'user', content: context }] : []), { role: 'assistant', content: text }]
      assert.deepEqual(requestMessages(selected, text), expected)
      assert.equal(selected.doubaoInstruction, 'separate-provider-style')
      assert.equal(settings.instruction, savedInstruction)
    },
  ), { seed: SEED + 3, numRuns: 500 })
})

test('generated completed playback applies speed exactly once for every built-in provider', async () => {
  await withBrowserPlayback(async state => {
    await fc.assert(fc.asyncProperty(provider, fc.integer({ min: 5, max: 20 }), async (selected, tenths) => {
      const rate = tenths / 10, saved = []
      const playback = new PlaybackController({ add: entry => saved.push(entry) })
      playback.activateSession('session')
      playback.configure(enabledSettings({ provider: selected, voiceRate: 1 }))
      playback.setVoiceRate(rate)
      const count = state.requests.length
      try {
        await playback.toggle('session', 'message', '语速测试。', false)
        assert.equal(state.requests.length, count + 1)
        assert.equal(state.requests.at(-1).provider, selected)
        assert.equal(state.requests.at(-1).voiceRate, selected === 'xiaomi' ? undefined : rate)
        assert.equal(state.media.at(-1).playbackRate, selected === 'xiaomi' ? rate : 1)
        assert.equal(saved.at(-1).voiceRateApplied, selected !== 'xiaomi')
      } finally { playback.dispose() }
    }), { seed: SEED + 4, numRuns: 100 })
  }, { fetch: () => new Response('audio') })
})

test('generated Doubao sessions keep request parameters stable across all text frames', async () => {
  await withDoubaoServer(async ({ connect, frames }) => {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom('seed-tts-2.0', 'seed-icl-2.0'), word, word, fc.integer({ min: 5, max: 20 }), fc.integer({ min: 1, max: 5 }),
      async (model, voiceSuffix, instruction, tenths, count) => {
        const voice = `voice-${voiceSuffix.trim() || 'default'}`
        const settings = enabledSettings({ provider: 'doubao', doubaoModel: model, doubaoVoice: voice, doubaoClonedVoice: voice, doubaoInstruction: instruction, voiceRate: tenths / 10 })
        const start = frames.length
        const session = new DoubaoSession({ settings, connect, signal: new AbortController().signal, onAudio() {} })
        settings.doubaoVoice = 'changed-after-start'
        settings.doubaoClonedVoice = 'changed-after-start'
        settings.doubaoInstruction = 'changed-after-start'
        settings.voiceRate = 2
        await session.ready
        for (let index = 0; index < count; index += 1) session.append(`第${index}句。`)
        await session.finish()
        const sessionFrames = frames.slice(start)
        const params = sessionFrames.find(frame => frame.event === 100).payload.req_params
        const tasks = sessionFrames.filter(frame => frame.event === 200)
        assert.equal(params.speaker, voice)
        assert.equal(params.audio_params.speech_rate, Math.round((tenths / 10 - 1) * 100))
        assert.equal(tasks.length, count)
        for (const [index, frame] of tasks.entries()) {
          const { text, ...taskParams } = frame.payload.req_params
          assert.equal(text, `第${index}句。`)
          assert.deepEqual(taskParams, params)
        }
        if (model === 'seed-tts-2.0' && instruction.trim()) assert.deepEqual(JSON.parse(params.additions).context_texts, [instruction.trim()])
        else assert.equal(Object.hasOwn(params, 'additions'), false)
      },
    ), { seed: SEED + 5, numRuns: 40 })
  })
})
