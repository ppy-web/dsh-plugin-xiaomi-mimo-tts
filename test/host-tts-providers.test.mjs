import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import TextToSpeech, { SpeechSynthesisError } from '@deepseek-ai/dsh-text-to-speech'
import { activateExternalProvider, apply, Config } from '../lib/index.js'
import * as speechHost from '../lib/speech-host.js'
import { resolveTtsSettings } from '../lib/shared.js'
import { loadClientModule, settle } from './helpers/client-modules.mjs'
import { withDoubaoServer } from './helpers/doubao-server.mjs'

const { externalTextToSpeechProvider, textToSpeechProvider, registerTextToSpeechProviders } = await loadClientModule('src/host/text-to-speech-providers.ts')
const { saveSettingsDraft } = await loadClientModule('src/client/settings/save-settings.ts')
const { pcmWave } = await loadClientModule('src/passport/audio.ts')
const { TtsProviderError } = await loadClientModule('src/host/provider-error.ts')
const noUpdates = () => () => {}
const collect = async stream => {
  const chunks = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}
const speak = (provider, voice = provider.info.voices[0], signal = new AbortController().signal) => collect(provider.synthesize({ text: 'Hello', voice }, signal))

test('explicit activation persists the host choice and respects read-only settings', async () => {
  const writes = []
  const settings = { writable: true, async mutate(namespace, ops) { writes.push({ namespace, ops }) } }
  const ctx = { get: name => name === 'settings' ? settings : undefined, logger: { warn: assert.fail } }
  const config = { useExternalProvider: { get: () => false } }
  activateExternalProvider(ctx, config)
  await settle()
  assert.deepEqual(writes, [{ namespace: 'xiaomi-mimo-tts', ops: [{ op: 'set', path: ['useExternalProvider'], value: true }] }])
  settings.writable = false
  activateExternalProvider(ctx, config)
  await settle()
  assert.equal(writes.length, 1)
})

test('external Host TTS follows registration and plays PCM streams or resampled WAV while the default is built-in', async () => {
  const settings = resolveTtsSettings({ provider: 'xiaomi', useExternalProvider: false })
  let streaming = true, registered = false, unsupported = false, catalogued = true
  const listeners = new Set(), providers = new Map()
  const external = () => ({ provider: 'external:test', revision: 1, name: 'Example', ready: true, formats: ['wav'], maxTextLength: 200,
    streaming, ...(catalogued ? { selection: { model: 'm', voice: 'v' }, models: [{ id: 'm', name: 'Model', streaming, voices: [{ id: 'v', name: 'Voice' }] }] } : {}) })
  const speech = { engineState: () => ({ provider: 'xiaomi', ...(registered ? { external: external() } : {}) }),
    subscribeEngine(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    async streamPcm(req, consume) { assert.equal(req.provider, 'external:test'); if (unsupported) throw new TtsProviderError('streaming-model-unsupported'); await consume(Buffer.from([1, 0, 2, 0])) },
    async synthesize(req) { assert.equal(req.provider, 'external:test'); return { data: pcmWave(Buffer.alloc(320), 16000) } } }
  let cleanup
  const ctx = { logger: { error: assert.fail }, effect(fn) { cleanup = fn() }, textToSpeech: { register(provider) {
    providers.set(provider.info.id, provider); return async () => { providers.delete(provider.info.id) }
  } } }
  registerTextToSpeechProviders(ctx, () => settings, noUpdates, speech)
  try {
    await settle()
    assert.equal(providers.has('xiaomi-mimo-tts-external'), false)
    registered = true; for (const listener of listeners) listener(); await settle()
    const provider = providers.get('xiaomi-mimo-tts-external')
    assert.equal(provider.info.name, 'Example')
    assert.equal(provider.availability.snapshot().phase, 'ready')
    assert.deepEqual(await speak(provider), Buffer.from([1, 0, 2, 0]))
    catalogued = false
    assert.deepEqual(provider.info.voices, ['default'])
    assert.deepEqual(await speak(provider), Buffer.from([1, 0, 2, 0]))
    catalogued = true
    unsupported = true
    assert.equal((await speak(provider)).length, 480)
    streaming = false
    assert.equal((await speak(provider)).length, 480)
    registered = false; for (const listener of listeners) listener(); await settle()
    assert.equal(providers.has('xiaomi-mimo-tts-external'), false)
  } finally { await cleanup() }
})

async function withXiaomi(run, respond) {
  const requests = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw)
    requests.push({ body, headers: req.headers })
    respond(req, res, body)
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  try { await run({ requests, baseURL: `http://127.0.0.1:${server.address().port}` }) }
  finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
}

test('Host TTS service defaults on and saves or resets independently during external takeover', async () => {
  assert.equal(resolveTtsSettings().voiceSynthesisService, true)
  const user = { voiceRecognitionService: false, showReadingCaptions: true }
  const scope = { getSnapshot: () => ({ value: user, user }), async mutate(ops) {
    for (const op of ops) { if (op.op === 'set') user[op.path[0]] = op.value; else delete user[op.path[0]] }
    return true
  } }
  const keys = { xiaomi: '', doubao: '', breeze: '' }
  await saveSettingsDraft(scope, resolveTtsSettings({ ...user, voiceSynthesisService: false }), { voiceSynthesisService: { kind: 'set' } }, keys, true)
  assert.deepEqual(user, { voiceRecognitionService: false, showReadingCaptions: true, voiceSynthesisService: false })
  await saveSettingsDraft(scope, resolveTtsSettings(user), { voiceSynthesisService: { kind: 'clear' } }, keys, true)
  assert.deepEqual(user, { voiceRecognitionService: false, showReadingCaptions: true })
  assert.equal(resolveTtsSettings(user).voiceSynthesisService, true)
})

test('the main plugin registers independent Host providers and live toggles preserve other providers and selection', async () => {
  const ctx = new Context()
  const host = new TextToSpeech(ctx, { defaultProvider: 'deepseek-tts', voice: { get: () => undefined } })
  host.register({ info: { id: 'deepseek-tts', name: 'DeepSeek', location: 'cloud', audio: { encoding: 'pcm-s16le', sampleRate: 24000 }, maxCharacters: 5000, voices: ['stella'] }, async *synthesize() { assert.fail('registration must not synthesize') } })
  ctx.provide('webServer', { register() { return () => {} } })
  try {
    await ctx.plugin(Loader).await()
    ctx.loader.internal = { version: 'v2', async import() { return { apply, Config } } }
    await ctx.loader.root.update([{ id: 'voice-studio', name: 'dsh-xiaomi-tts', config: {} }])
    await ctx.loader.await(); await settle()
    const ids = () => host.snapshot().providers.map(provider => provider.id)
    const expected = ['xiaomi-mimo-tts', 'xiaomi-mimo-tts-doubao', 'xiaomi-mimo-tts-fish', 'xiaomi-mimo-tts-breeze']
    for (const id of expected) assert.ok(ids().includes(id))
    const entry = ctx.loader.resolve('voice-studio'), fiber = entry.fiber
    await entry.update({ config: { voiceSynthesisService: false } })
    await ctx.loader.await(); await settle()
    for (const id of expected) assert.ok(!ids().includes(id))
    assert.ok(ids().includes('deepseek-tts'))
    assert.equal(host.snapshot().selected, 'deepseek-tts')
    assert.equal(entry.fiber, fiber)
    await entry.update({ config: { voiceSynthesisService: true } })
    await ctx.loader.await(); await settle()
    for (const id of expected) assert.ok(ids().includes(id))
    assert.equal(host.snapshot().selected, 'deepseek-tts')
    await entry.update({ disabled: true }); await ctx.loader.await(); await settle()
    assert.deepEqual(ids(), ['deepseek-tts'])
  } finally { await ctx.fiber.dispose() }
})

test('Xiaomi uses its own credentials and the Host voice while the plugin selects another engine', async () => {
  const pcm = Buffer.from([1, 0, 2, 0])
  await withXiaomi(async ({ requests, baseURL }) => {
    const settings = resolveTtsSettings({ provider: 'doubao', apiKey: 'sk-xiaomi-test-key', baseURL, voice: '冰糖' })
    const provider = textToSpeechProvider('xiaomi', () => settings, noUpdates)
    const ctx = new Context()
    const host = new TextToSpeech(ctx, { defaultProvider: provider.info.id, voice: { get: () => 'Mia' } })
    try {
      host.register(provider)
      assert.equal(requests.length, 0)
      assert.equal(host.snapshot().providers[0].availability.phase, 'ready')
      assert.deepEqual(await collect(host.synthesize(host.resolve({ text: 'Hello' }), new AbortController().signal)), pcm)
      assert.equal(requests[0].headers.authorization, 'Bearer sk-xiaomi-test-key')
      assert.equal(requests[0].body.audio.voice, 'Mia')
      assert.equal(requests[0].body.audio.format, 'pcm16')
      assert.equal(settings.provider, 'doubao')
      assert.equal(settings.voice, '冰糖')
      assert.equal(provider.info.audio.sampleRate, 24000)
      assert.equal(JSON.stringify(host.snapshot()).includes('xiaomi-test-key'), false)
    } finally { await ctx.fiber.dispose() }
  }, (_req, res) => {
    res.setHeader('content-type', 'text/event-stream')
    for (const bytes of [pcm.subarray(0, 1), pcm.subarray(1)]) res.write(`data: ${JSON.stringify({ choices: [{ delta: { audio: { data: bytes.toString('base64') } } }] })}\n\n`)
    res.end('data: [DONE]\n\n')
  })
})

test('headless profiles also register Host providers and withdraw them when their owner unloads', async () => {
  const ctx = new Context()
  const host = new TextToSpeech(ctx, { defaultProvider: 'xiaomi-mimo-tts', voice: { get: () => undefined } })
  try {
    await ctx.plugin(Loader).await()
    ctx.loader.internal = { version: 'v2', async import() { return speechHost } }
    await ctx.loader.root.update([{ id: 'headless-speech', name: 'dsh-xiaomi-tts/host', config: {} }])
    await ctx.loader.await(); await settle()
    assert.ok(host.snapshot().providers.some(provider => provider.id === 'xiaomi-mimo-tts'))
    await ctx.loader.resolve('headless-speech').update({ disabled: true })
    await ctx.loader.await(); await settle()
    assert.deepEqual(host.snapshot().providers, [])
  } finally { await ctx.fiber.dispose() }
})

test('Xiaomi Voice Design converts the complete WAV to advertised PCM without exposing a fake preset choice', async () => {
  const pcm = Buffer.from([1, 0, 2, 0])
  await withXiaomi(async ({ baseURL, requests }) => {
    const settings = resolveTtsSettings({ apiKey: 'sk-xiaomi-test-key', baseURL, model: 'mimo-v2.5-tts-voicedesign', voiceDesignPrompt: 'A warm voice' })
    const provider = textToSpeechProvider('xiaomi', () => settings, noUpdates)
    assert.deepEqual(await speak(provider), pcm)
    assert.equal(requests[0].body.model, settings.model)
    assert.equal(requests[0].body.messages[0].content.includes(settings.voiceDesignPrompt), true)
    assert.equal(requests[0].body.audio.voice, undefined)
    assert.equal(requests[0].body.stream, false)
  }, (_req, res) => res.end(JSON.stringify({ choices: [{ message: { audio: { data: pcmWave(pcm, 24000).toString('base64') } } }] })))
})

test('Doubao uses the saved cloned voice and key independently of the plugin selection', async () => {
  await withDoubaoServer(async ({ connect, frames, headers }) => {
    const settings = resolveTtsSettings({ provider: 'xiaomi', doubaoApiKey: 'doubao-test-key', doubaoModel: 'seed-icl-2.0', doubaoClonedVoice: 'S_saved_clone' })
    const provider = textToSpeechProvider('doubao', () => settings, noUpdates, { connectDoubao: connect })
    assert.deepEqual(await speak(provider), Buffer.from([0, 0, 1, 0]))
    assert.equal(headers[0]['x-api-key'], 'doubao-test-key')
    assert.equal(headers[0]['x-api-resource-id'], 'seed-icl-2.0')
    for (const frame of frames.filter(frame => frame.event === 100 || frame.event === 200)) assert.equal(frame.payload.req_params.speaker, 'S_saved_clone')
    assert.equal(settings.provider, 'xiaomi')
  })
})

test('Breeze honors Host voice selection, saved instructions and text limits without changing saved settings', async t => {
  const settings = resolveTtsSettings({ provider: 'xiaomi', breezeEnabled: false, breezeApiKey: 'breeze-test-key', breezeVoice: 'custom-saved', breezeInstruction: 'softly', voiceRate: 1.2, maxTextLength: 6 })
  const provider = textToSpeechProvider('breeze', () => settings, noUpdates)
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url: String(url), options, body: JSON.parse(options.body) }
    return new Response(Buffer.from([1, 0, 2, 0]))
  })
  const alternate = provider.info.voices.find(voice => voice !== settings.breezeVoice)
  assert.deepEqual(await speak(provider, alternate), Buffer.from([1, 0, 2, 0]))
  assert.equal(new URL(request.url).pathname, `/v1/text-to-speech/${alternate}/stream`)
  assert.equal(new Headers(request.options.headers).get('xi-api-key'), 'breeze-test-key')
  assert.equal(request.body.instructions, 'softly')
  assert.equal(request.body.voice_settings.speed, 1.2)
  assert.equal(settings.breezeVoice, 'custom-saved')
  const ctx = new Context(), host = new TextToSpeech(ctx, { defaultProvider: provider.info.id, voice: { get: () => undefined } })
  try { host.register(provider); assert.throws(() => host.resolve({ text: 'Too long' })); assert.throws(() => host.resolve({ text: 'Hello', voice: 'not-offered' })) }
  finally { await ctx.fiber.dispose() }
})

test('unconfigured providers report unavailable and refreshed snapshots contain only public metadata', () => {
  let settings = resolveTtsSettings()
  for (const source of ['xiaomi', 'doubao', 'breeze']) {
    const provider = textToSpeechProvider(source, () => settings, noUpdates)
    assert.equal(provider.availability.snapshot().phase, 'failed')
    settings = resolveTtsSettings({ apiKey: 'sk-saved-xiaomi-key', doubaoApiKey: 'saved-doubao-key', breezeApiKey: 'saved-breeze-key' })
    assert.equal(provider.availability.snapshot().phase, 'ready')
    assert.equal(JSON.stringify(provider.info).includes('saved-'), false)
    settings = resolveTtsSettings()
  }
})

test('Host errors retain classified status without leaking upstream secrets', async t => {
  const provider = textToSpeechProvider('breeze', () => resolveTtsSettings({ breezeApiKey: 'private-breeze-key' }), noUpdates)
  let status = 401
  t.mock.method(globalThis, 'fetch', async () => Response.json({ detail: 'private-breeze-key leaked upstream' }, { status }))
  for (const [http, code] of [[401, 'api-key-invalid'], [429, 'rate-limited'], [402, 'quota-exceeded'], [503, 'service-unavailable']]) {
    status = http
    await assert.rejects(speak(provider), error => error instanceof SpeechSynthesisError && error.code === code && !error.message.includes('private-breeze-key'))
  }
})

test('changed saved credentials, voices and limits publish to Host observers without replacing registrations', async () => {
  const ctx = new Context(), updates = new Set()
  let settings = resolveTtsSettings()
  const host = new TextToSpeech(ctx, { defaultProvider: 'xiaomi-mimo-tts-breeze', voice: { get: () => undefined } })
  const provider = textToSpeechProvider('breeze', () => settings, listener => { updates.add(listener); return () => updates.delete(listener) })
  host.register(provider)
  const controller = new AbortController(), snapshots = host.follow(controller.signal)[Symbol.asyncIterator]()
  try {
    assert.equal((await snapshots.next()).value.providers[0].availability.phase, 'failed')
    settings = resolveTtsSettings({ breezeApiKey: 'private-updated-key', breezeVoice: 'custom-updated', maxTextLength: 123 })
    for (const update of [...updates]) update()
    const next = (await snapshots.next()).value.providers[0]
    assert.equal(next.availability.phase, 'ready')
    assert.equal(next.voice, 'custom-updated')
    assert.equal(next.maxCharacters, 123)
    assert.equal(JSON.stringify(next).includes(settings.breezeApiKey), false)
    assert.equal(host.resolve({ text: 'Hello' }).provider, provider)
  } finally { controller.abort(); await snapshots.return(); await ctx.fiber.dispose() }
})

test('rapid toggles serialize withdrawal and preserve unrelated providers', async () => {
  let settings = resolveTtsSettings({ voiceSynthesisService: false }), update, cleanup, blockRemoval = false
  const gate = Promise.withResolvers(), providers = new Map([['other', {}]])
  const ctx = { logger: { error: assert.fail }, effect(register) { cleanup = register() }, textToSpeech: { register(provider) {
    assert.ok(!providers.has(provider.info.id))
    providers.set(provider.info.id, provider)
    return async () => { providers.delete(provider.info.id); if (blockRemoval) await gate.promise }
  } } }
  registerTextToSpeechProviders(ctx, () => settings, listener => { update = listener; return () => { update = undefined } })
  await settle()
  settings = { ...settings, voiceSynthesisService: true }; update(); await settle()
  assert.ok(providers.has('xiaomi-mimo-tts'))
  blockRemoval = true; settings = { ...settings, voiceSynthesisService: false }; update(); await settle()
  assert.deepEqual([...providers.keys()], ['other'])
  settings = { ...settings, voiceSynthesisService: true }; update(); await settle()
  assert.deepEqual([...providers.keys()], ['other'])
  gate.resolve(); await settle()
  assert.ok(providers.has('xiaomi-mimo-tts'))
  await cleanup()
  assert.deepEqual([...providers.keys()], ['other'])
  assert.equal(update, undefined)
})

test('turning off the service cancels active synthesis, and re-enabling keeps the Host selection', async t => {
  const ctx = new Context(), selected = 'xiaomi-mimo-tts-breeze'
  const host = new TextToSpeech(ctx, { defaultProvider: selected, voice: { get: () => undefined } })
  let settings = resolveTtsSettings({ breezeApiKey: 'breeze-test-key' })
  const updates = new Set(), started = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', (_url, options) => new Promise((_resolve, reject) => {
    started.resolve(options.signal)
    options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
  }))
  registerTextToSpeechProviders(ctx, () => settings, listener => { updates.add(listener); return () => updates.delete(listener) })
  try {
    await settle()
    const pending = assert.rejects(collect(host.synthesize(host.resolve({ text: 'Hello' }), new AbortController().signal)))
    const signal = await started.promise
    settings = { ...settings, voiceSynthesisService: false }
    for (const update of [...updates]) update()
    await pending; await settle()
    assert.equal(signal.aborted, true)
    assert.deepEqual(host.snapshot().providers, [])
    settings = { ...settings, voiceSynthesisService: true }
    for (const update of [...updates]) update()
    await settle()
    assert.ok(host.snapshot().providers.some(provider => provider.id === selected))
    assert.equal(host.snapshot().selected, selected)
  } finally { await ctx.fiber.dispose() }
  assert.equal(updates.size, 0)
})

test('ending a paused stream stops upstream I/O without waiting for another pull', async t => {
  let signal
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    signal = options.signal
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(Buffer.from([1, 0]))
      signal.addEventListener('abort', () => controller.error(signal.reason), { once: true })
    } }))
  })
  const provider = textToSpeechProvider('breeze', () => resolveTtsSettings({ breezeApiKey: 'breeze-test-key' }), noUpdates)
  const stream = provider.synthesize({ text: 'Hello', voice: provider.info.voices[0] }, new AbortController().signal)[Symbol.asyncIterator]()
  assert.deepEqual(Buffer.from((await stream.next()).value), Buffer.from([1, 0]))
  await stream.return()
  assert.equal(signal.aborted, true)
})

test('synthesis timeout aborts the upstream request and reports the Host timeout code', async () => {
  await withXiaomi(async ({ baseURL }) => {
    const provider = textToSpeechProvider('xiaomi', () => resolveTtsSettings({ apiKey: 'sk-xiaomi-test-key', baseURL, requestTimeoutMs: 100 }), noUpdates)
    await assert.rejects(speak(provider), error => error instanceof SpeechSynthesisError && error.code === 'timeout')
  }, () => {})
})
