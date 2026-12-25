import assert from 'node:assert/strict'
import test from 'node:test'
import { getGlobalDispatcher, MockAgent, setGlobalDispatcher } from 'undici'
import { apply } from '../lib/speech-host.js'
import { resolveTtsSettings } from '../lib/shared.js'

function createService(t, initial = {}) {
  let settings = resolveTtsSettings(initial)
  let speech
  apply({
    inject() {},
    plugin(Plugin) {
      new Plugin({
        provide(name, value) { if (name === 'speechSynthesis') speech = value },
        get() {},
        effect() {},
      }, { current: () => settings })
    },
  }, {})
  assert.ok(speech)
  t.after(() => speech.dispose())
  return { speech, update: patch => { settings = resolveTtsSettings({ ...settings, ...patch }) } }
}

test('MiMo shares cached audio across ignored rates and rejects stale voices and credentials', async t => {
  const previousDispatcher = getGlobalDispatcher()
  const dispatcher = new MockAgent()
  dispatcher.disableNetConnect()
  setGlobalDispatcher(dispatcher)
  t.after(async () => { setGlobalDispatcher(previousDispatcher); await dispatcher.close() })

  const baseURL = 'https://mimo-snapshot.test/v1'
  const { speech, update } = createService(t, { apiKey: 'sk-snapshot-test', baseURL, voice: '冰糖', format: 'mp3' })
  const upstreamVoices = []
  dispatcher.get('https://mimo-snapshot.test').intercept({ path: '/v1/chat/completions', method: 'POST' }).reply(200, ({ body }) => {
    const { audio } = JSON.parse(body)
    upstreamVoices.push(audio.voice)
    return { choices: [{ message: { audio: { data: Buffer.from(`ID3${audio.voice}`).toString('base64') } } }] }
  }).persist()

  const first = speech.prepareSynthesis({ voiceRate: 1 })
  assert.equal(first.provider, 'xiaomi')
  assert.equal(first.model, 'mimo-v2.5-tts')
  assert.equal(first.voice, '冰糖')
  assert.equal(first.format, 'mp3')
  assert.match(first.configFingerprint, /^[a-f0-9]{64}$/)
  assert.equal(speech.prepareSynthesis({ voiceRate: 1.5 }).configFingerprint, first.configFingerprint)

  const request = { text: '你好。', expectedConfigFingerprint: first.configFingerprint }
  const firstAudio = await speech.synthesize({ ...request, voiceRate: 1 })
  const faster = await speech.synthesize({ ...request, voiceRate: 1.5 })
  assert.deepEqual(faster.data, firstAudio.data)
  assert.deepEqual(upstreamVoices, ['冰糖'])

  update({ apiKey: 'sk-rotated-snapshot-test' })
  const rotated = speech.prepareSynthesis()
  assert.notEqual(rotated.configFingerprint, first.configFingerprint)
  await assert.rejects(speech.synthesize(request), { code: 'speech-engine-changed', status: 409 })
  assert.deepEqual(upstreamVoices, ['冰糖'])
  await speech.synthesize({ ...request, expectedConfigFingerprint: rotated.configFingerprint })
  assert.deepEqual(upstreamVoices, ['冰糖', '冰糖'])

  update({ voice: '茉莉' })
  const changed = speech.prepareSynthesis()
  assert.equal(changed.engineRevision, rotated.engineRevision)
  assert.notEqual(changed.configFingerprint, rotated.configFingerprint)
  await assert.rejects(speech.synthesize({ ...request, expectedConfigFingerprint: rotated.configFingerprint }), { code: 'speech-engine-changed', status: 409 })
  assert.deepEqual(upstreamVoices, ['冰糖', '冰糖'])
  const changedAudio = await speech.synthesize({ ...request, expectedConfigFingerprint: changed.configFingerprint })
  assert.notDeepEqual(changedAudio.data, firstAudio.data)
  assert.deepEqual(upstreamVoices, ['冰糖', '冰糖', '茉莉'])

  update({ presetStylePrompt: '轻声朗读' })
  assert.notEqual(speech.prepareSynthesis().configFingerprint, changed.configFingerprint)
  assert.notEqual(speech.prepareSynthesis({ format: 'wav' }).configFingerprint, speech.prepareSynthesis({ format: 'mp3' }).configFingerprint)
})

test('Breeze fingerprints the normalized provider speed and exposes catalog language metadata', async t => {
  const { speech, update } = createService(t, { breezeApiKey: 'snapshot-test', breezeEnabled: true })
  const options = { provider: 'breeze', format: 'mp3' }
  const regular = speech.prepareSynthesis(options)
  assert.notEqual(speech.prepareSynthesis({ ...options, voiceRate: 1.5 }).configFingerprint, regular.configFingerprint)
  assert.equal(speech.prepareSynthesis({ ...options, voiceRate: 1.01 }).configFingerprint, regular.configFingerprint)
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected upstream request') })
  update({ voiceRate: 1.5 })
  await assert.rejects(speech.synthesize({ ...options, text: '你好。', expectedConfigFingerprint: regular.configFingerprint }), { code: 'speech-engine-changed', status: 409 })
  assert.equal(fetch.mock.callCount(), 0)
  const breeze = speech.capabilities().providers.find(provider => provider.id === 'breeze')
  assert.deepEqual(breeze.models[0].voices.find(voice => voice.name === '玲子'), {
    id: 'voc_6tdsy3xy38pz', name: '玲子', language: 'ja', gender: 'female', ageGroup: 'adult',
  })
})

test('capabilities only expose enabled providers with valid keys and their currently selected model', async t => {
  const { speech, update } = createService(t, {
    apiKey: 'sk-valid-key-1234567890',
    model: 'mimo-v2.5-tts',
    doubaoApiKey: 'doubao-valid',
    doubaoEnabled: true,
    doubaoModel: 'doubao-seed-tts-3.0',
    fishApiKey: 'fish-valid',
    fishEnabled: true,
    fishModel: 's3-pro-free',
    breezeApiKey: 'breeze-valid',
    breezeEnabled: false,
  })
  const initial = speech.capabilities()
  assert.deepEqual(initial.providers.map(provider => provider.id), ['xiaomi', 'doubao', 'fish'])
  assert.deepEqual(initial.providers.find(p => p.id === 'xiaomi').models.map(m => m.id), ['mimo-v2.5-tts'])
  assert.deepEqual(initial.providers.find(p => p.id === 'doubao').models.map(m => m.id), ['doubao-seed-tts-3.0'])
  assert.deepEqual(initial.providers.find(p => p.id === 'fish').models.map(m => m.id), ['s3-pro-free'])

  update({ fishEnabled: false, breezeEnabled: true, breezeModel: 'breeze-tts-2-multilingual' })
  const toggled = speech.capabilities()
  assert.deepEqual(toggled.providers.map(provider => provider.id), ['xiaomi', 'doubao', 'breeze'])
  assert.deepEqual(toggled.providers.find(p => p.id === 'breeze').models.map(m => m.id), ['breeze-tts-2-multilingual'])

  let externalReady = true
  let notifyExternal
  speech.registerProvider({
    apiVersion: 1,
    id: 'external:multi',
    subscribe(listener) { notifyExternal = listener; return () => {} },
    getSnapshot: () => ({
      name: 'Multi External',
      ready: externalReady,
      formats: ['wav'],
      maxTextLength: 100,
      selection: { model: 'ext-b', voice: 'v2' },
      models: [
        { id: 'ext-a', name: 'Model A', voices: [{ id: 'v1', name: 'Voice 1' }] },
        { id: 'ext-b', name: 'Model B', voices: [{ id: 'v2', name: 'Voice 2' }] },
      ],
    }),
    async synthesize() { throw new Error('unused') },
  })
  const withExternal = speech.capabilities()
  const extProvider = withExternal.providers.find(p => p.id === 'external:multi')
  assert.deepEqual(extProvider.models.map(m => m.id), ['ext-b'])
  assert.deepEqual(withExternal.engine.external.models.map(m => m.id), ['ext-b'])

  externalReady = false
  notifyExternal()
  const withUnreadyExternal = speech.capabilities()
  assert.equal(withUnreadyExternal.providers.find(p => p.id === 'external:multi'), undefined)
  assert.deepEqual(withUnreadyExternal.engine.external.models, [])
})

test('built-in synthesis fingerprints are scoped to the service instance', t => {
  const settings = { apiKey: 'sk-snapshot-test' }
  const first = createService(t, settings).speech.prepareSynthesis()
  const other = createService(t, settings).speech.prepareSynthesis()
  assert.notEqual(first.configFingerprint, other.configFingerprint)
})

test('external voice metadata is optional and configuration changes invalidate the fingerprint', async t => {
  const { speech } = createService(t)
  const voices = [{ id: 'legacy', name: 'Legacy' }, { id: 'ja', name: 'Japanese', language: 'ja', gender: 'female', ageGroup: 'adult' }]
  let configurationId = 'first'
  let changed
  let upstreamCalls = 0
  const mp3 = Buffer.from('ID3external-mock')
  speech.registerProvider({
    apiVersion: 1,
    id: 'external:test',
    getSnapshot: () => ({
      name: 'External mock', ready: true, formats: ['mp3', 'wav'], maxTextLength: 100,
      models: [{ id: 'external-model', name: 'Model', voices }], selection: { model: 'external-model', voice: 'legacy' }, configurationId,
    }),
    subscribe(listener) { changed = listener; return () => {} },
    async synthesize() { upstreamCalls++; return { data: mp3, format: 'mp3' } },
  })
  assert.deepEqual(speech.capabilities().providers.find(provider => provider.id === 'external:test').models[0].voices, voices)
  const first = speech.prepareSynthesis()
  assert.equal(first.voice, 'legacy')
  const request = { text: 'Hello.', expectedConfigFingerprint: first.configFingerprint }
  assert.deepEqual((await speech.synthesize(request)).data, mp3)
  assert.deepEqual((await speech.synthesize(request)).data, mp3)
  configurationId = 'second'
  changed()
  assert.notEqual(speech.prepareSynthesis().configFingerprint, first.configFingerprint)
  await assert.rejects(speech.synthesize(request), { code: 'speech-engine-changed', status: 409 })
  assert.equal(upstreamCalls, 1)
})

test('invalid duration constraints never call the synthesis provider', async t => {
  const { speech } = createService(t, { apiKey: 'sk-duration-test' })
  const synthesize = t.mock.fn(async () => { throw new Error('unexpected provider request') })
  const provider = 'external:duration-test'
  speech.registerProvider({
    apiVersion: 1, id: provider, synthesize, subscribe: () => () => {},
    getSnapshot: () => ({ name: 'Duration test', ready: true, formats: ['mp3', 'wav'], maxTextLength: 100 }),
  })
  for (const id of [provider, 'xiaomi']) {
    const request = { provider: id, text: 'Hello.' }
    await assert.rejects(speech.synthesize({ ...request, format: 'mp3', maxDurationMs: 100 }), { code: 'duration-unavailable', status: 400 })
    await assert.rejects(speech.synthesize({ ...request, format: 'wav', maxDurationMs: 0 }), { code: 'invalid-duration-limit', status: 400 })
  }
  assert.equal(synthesize.mock.callCount(), 0)
})

test('audio cache isolates metadata and samples from callers on both miss and hit', async t => {
  const { speech } = createService(t)
  const sample = Buffer.from('ID3cache-test')
  const synthesize = t.mock.fn(async () => ({ data: sample, format: 'mp3' }))
  const provider = 'external:cache-test'
  speech.registerProvider({
    apiVersion: 1, id: provider, synthesize, subscribe: () => () => {},
    getSnapshot: () => ({ name: 'Cache test', ready: true, formats: ['mp3', 'wav'], maxTextLength: 100 }),
  })
  const request = { provider, text: 'Hello.', format: 'mp3' }
  for (let i = 0; i < 2; i++) {
    const audio = await speech.synthesize(request)
    assert.deepEqual(audio.data, sample)
    assert.equal(audio.text, request.text)
    audio.data.fill(0)
    audio.text = 'Changed by caller'
  }
  assert.deepEqual((await speech.synthesize(request)).data, sample)
  assert.equal(synthesize.mock.callCount(), 1)
})

test('concurrent synthesis shares work, isolates cancellation, retries, and follows lowered audio limits', async t => {
  const { speech, update } = createService(t)
  const sample = Buffer.from('ID3shared-audio')
  const calls = []
  let ready = Promise.withResolvers()
  const provider = 'external:shared'
  speech.registerProvider({
    apiVersion: 1, id: provider, subscribe: () => () => {},
    getSnapshot: () => ({ name: 'Shared', ready: true, formats: ['mp3', 'wav'], maxTextLength: 100 }),
    async synthesize({ signal }) {
      calls.push(signal)
      await ready.promise
      return { data: sample, format: 'mp3' }
    },
  })
  const request = { provider, text: 'Hello', format: 'mp3' }
  const start = () => {
    const controller = new AbortController()
    const result = speech.synthesize({ ...request, signal: controller.signal })
    return { controller, result }
  }
  const jobs = Array.from({ length: 6 }, start)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls.length, 1)
  jobs[0].controller.abort()
  await assert.rejects(jobs[0].result, { code: 'tts-canceled' })
  assert.equal(calls[0].aborted, false)
  ready.resolve()
  const results = await Promise.all(jobs.slice(1).map(job => job.result))
  results[0].data.fill(0)
  assert.deepEqual(results[1].data, sample)
  await Promise.all([1, 2].map(() => speech.synthesize({ ...request, bypassCache: true })))
  assert.equal(calls.length, 3)

  request.text = 'Retry'
  ready = Promise.withResolvers()
  const both = [start(), start()]
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls.length, 4)
  for (const job of both) job.controller.abort()
  await Promise.all(both.map(job => assert.rejects(job.result, { code: 'tts-canceled' })))
  assert.equal(calls[3].aborted, true)
  ready.resolve()
  assert.deepEqual((await speech.synthesize(request)).data, sample)
  assert.equal(calls.length, 5)
  update({ maxMp3AudioBytes: 5 })
  for (let i = 0; i < 2; i++) await assert.rejects(speech.synthesize(request), { code: 'audio-too-large' })
  assert.equal(calls.length, 7)
})
