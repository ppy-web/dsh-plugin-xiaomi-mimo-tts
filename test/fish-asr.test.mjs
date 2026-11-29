import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveTtsSettings } from '../lib/shared.js'
import { loadClientModule, settle } from './helpers/client-modules.mjs'

const { transcribeFish } = await loadClientModule('src/passport/fish-asr.ts')
const { PassportRecognition } = await loadClientModule('src/passport/recognition.ts')
const { voiceInputProvider, registerVoiceInputProviders } = await loadClientModule('src/host/voice-input-providers.ts')
const { pcmWave } = await loadClientModule('src/passport/audio.ts')

test('Fish Audio ASR sends multipart WAV with Bearer auth and transcribe-1-pro model', async () => {
  const calls = []
  const pcm = Buffer.alloc(3200, 1)
  const text = await transcribeFish('fish-asr-key', pcm, 5000, new AbortController().signal, async (url, init) => {
    calls.push({ url, init })
    return Response.json({ text: '你好鱼声', duration: 0.1, segments: [] })
  })
  assert.equal(text, '你好鱼声')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://api.fish.audio/v1/asr')
  assert.equal(calls[0].init.redirect, 'error')
  assert.equal(calls[0].init.headers.authorization, 'Bearer fish-asr-key')
  assert.equal(calls[0].init.headers.model, 'transcribe-1-pro')
  assert.ok(calls[0].init.body instanceof FormData)
  assert.equal(calls[0].init.body.get('ignore_timestamps'), 'true')
  const audio = calls[0].init.body.get('audio')
  assert.ok(audio instanceof Blob)
  const bytes = Buffer.from(await audio.arrayBuffer())
  assert.deepEqual(bytes, pcmWave(pcm))
})

test('Fish Audio ASR maps HTTP error statuses, rejects oversized bodies, and supports cancellation', async () => {
  const pcm = Buffer.alloc(640)
  for (const [status, expected] of [
    [401, 'passport-asr-auth-failed'],
    [402, 'passport-asr-quota-exceeded'],
    [403, 'passport-asr-permission-denied'],
    [429, 'passport-asr-rate-limited'],
  ]) {
    await assert.rejects(
      transcribeFish('fish-key', pcm, 5000, new AbortController().signal, async () =>
        Response.json({ message: 'fish-key' }, { status })),
      { message: expected },
    )
  }

  await assert.rejects(
    transcribeFish('fish-key', pcm, 5000, new AbortController().signal, async () =>
      new Response('x'.repeat(260 * 1024), { status: 200 })),
    { message: 'passport-asr-invalid-response' },
  )

  await assert.rejects(
    transcribeFish('fish-key', pcm, 5000, new AbortController().signal, async () =>
      Response.json({ duration: 1 })),
    { message: 'passport-asr-invalid-response' },
  )

  const controller = new AbortController()
  const pending = transcribeFish('fish-key', pcm, 5000, controller.signal, (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })
  }))
  controller.abort(new Error('passport-recognition-cancelled'))
  await assert.rejects(pending, { message: 'passport-recognition-cancelled' })
})

test('PassportRecognition and Host voiceInputProvider integrate Fish Audio ASR lifecycle', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  globalThis.fetch = async () => Response.json({ text: ' 鱼声转写 ' })

  let settings = resolveTtsSettings({ fishApiKey: '' })
  const recognition = new PassportRecognition(() => settings)
  assert.equal(recognition.choices().find(c => c.id === 'fish')?.configured, false)
  const provider = voiceInputProvider('fish', 'xiaomi-mimo-tts-fish-asr', 'Fish Audio ASR', recognition)
  assert.equal(provider.preparation.snapshot().phase, 'failed')

  settings = resolveTtsSettings({ fishApiKey: 'fish-live-key' })
  assert.equal(recognition.choices().find(c => c.id === 'fish')?.configured, true)
  assert.equal(provider.preparation.snapshot().phase, 'ready')

  const result = await provider.transcribe({ audio: pcmWave(Buffer.alloc(3200)), language: 'auto' }, new AbortController().signal)
  assert.equal(result.text, '鱼声转写')

  let enabled = true
  let update
  const registered = new Map()
  const ctx = {
    speechToText: {
      register(entry) {
        registered.set(entry.info.id, entry)
        return async () => { registered.delete(entry.info.id) }
      },
    },
    passportRecognition: recognition,
    logger: { error: assert.fail },
    effect(fn) { return fn() },
  }
  const cleanup = registerVoiceInputProviders(ctx, () => enabled, listener => { update = listener; return () => {} })
  await settle()
  assert.equal(registered.has('xiaomi-mimo-tts-fish-asr'), true)
  enabled = false
  update()
  await settle()
  assert.equal(registered.has('xiaomi-mimo-tts-fish-asr'), false)
  if (typeof cleanup === 'function') await cleanup()
})
