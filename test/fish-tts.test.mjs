import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import TextToSpeech, { SpeechSynthesisError } from '@deepseek-ai/dsh-text-to-speech'
import { resolveTtsSettings } from '../lib/shared.js'
import { loadClientModule } from './helpers/client-modules.mjs'

const { synthesizeFish, streamFish } = await loadClientModule('src/host/fish.ts')
const { evenPcmChunks } = await loadClientModule('src/host/breeze.ts')
const { textToSpeechProvider } = await loadClientModule('src/host/text-to-speech-providers.ts')
const { synthesizeCompleteAudio } = await loadClientModule('src/host/complete-synthesis.ts')
const { streamSynthesis } = await loadClientModule('src/host/stream-synthesis.ts')

function makeWavBytes(pcmBytes = Buffer.from([1, 0, 2, 0])) {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + pcmBytes.length, 4)
  header.write('WAVE', 8, 'ascii')
  header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(24000, 24)
  header.writeUInt32LE(48000, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(pcmBytes.length, 40)
  return Buffer.concat([header, pcmBytes])
}

function makeMp3Bytes() {
  return Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
}

test('Fish Audio complete synthesis sends Bearer auth, model header, optional reference_id and validates WAV/MP3', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  const calls = []
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body)
    calls.push({ url, headers: init.headers, body, redirect: init.redirect })
    return new Response(body.format === 'wav' ? makeWavBytes() : makeMp3Bytes(), { status: 200 })
  }

  const defaultVoice = resolveTtsSettings({
    provider: 'fish',
    fishApiKey: 'fish-secret-key',
    voiceRate: 1.3,
  })
  const wav = await synthesizeCompleteAudio(defaultVoice, '你好鱼声', 'wav', new AbortController())
  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF')
  assert.equal(calls[0].url, 'https://api.fish.audio/v1/tts')
  assert.equal(calls[0].redirect, 'error')
  assert.equal(calls[0].headers.authorization, 'Bearer fish-secret-key')
  assert.equal(calls[0].headers.model, 's2.1-pro-free')
  assert.equal(calls[0].body.format, 'wav')
  assert.equal(calls[0].body.sample_rate, 24000)
  assert.equal(calls[0].body.prosody.speed, 1.3)
  assert.equal(calls[0].body.reference_id, '74c6aba5cbf94a15bbdc547ffce5cb38')

  const customVoice = resolveTtsSettings({
    provider: 'fish',
    fishApiKey: 'fish-secret-key',
    fishModel: 's2.1-pro',
    fishVoice: 'ca3007f96ae7499ab87d27ea3599956a',
    voiceRate: 0.8,
  })
  const mp3 = await synthesizeFish(customVoice, '第二句', 'mp3', 1024 * 1024, new AbortController().signal)
  assert.equal(mp3.subarray(0, 3).toString('ascii'), 'ID3')
  assert.equal(calls[1].headers.model, 's2.1-pro')
  assert.equal(calls[1].body.format, 'mp3')
  assert.equal(calls[1].body.reference_id, 'ca3007f96ae7499ab87d27ea3599956a')
  assert.equal(calls[1].body.prosody.speed, 0.8)
})

test('Fish Audio repairs placeholder WAV lengths so SILK delivery can encode the result', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  const pcm = Buffer.from(Array.from({ length: 480 }, (_, i) => (i * 7) & 0xff))
  const wav = makeWavBytes(pcm)
  // Fish streams WAV with placeholder sizes; the SILK encoder rejects those unless they are repaired.
  wav.writeUInt32LE(0xffffff24, 4)
  wav.writeUInt32LE(0xffffff00, 40)
  globalThis.fetch = async () => new Response(wav, { status: 200 })
  const settings = resolveTtsSettings({ provider: 'fish', fishApiKey: 'fish-key' })
  const audio = await synthesizeFish(settings, '你好', 'wav', 1024 * 1024, new AbortController().signal)
  assert.equal(audio.readUInt32LE(4), audio.length - 8)
  assert.equal(audio.readUInt32LE(40), audio.length - 44)
  const { encode } = await import('silk-wasm')
  const silk = await encode(audio, 0)
  assert.ok(silk.data.length > 0)
})

test('Fish Audio streaming requests 24 kHz PCM and keeps chunks 16-bit aligned', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  let captured
  globalThis.fetch = async (url, init) => {
    captured = { url, headers: init.headers, body: JSON.parse(init.body) }
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]))
        controller.enqueue(new Uint8Array([4, 5, 6]))
        controller.close()
      },
    })
    return new Response(stream, { status: 200 })
  }

  const settings = resolveTtsSettings({ provider: 'fish', fishApiKey: 'fish-key' })
  const received = []
  await streamSynthesis(settings, '流式测试', new AbortController().signal, chunk => {
    received.push(Buffer.from(chunk))
  }, {})
  const total = Buffer.concat(received)
  assert.deepEqual([...total], [1, 2, 3, 4, 5, 6])
  assert.ok(received.every(chunk => chunk.length % 2 === 0))
  assert.equal(captured.body.format, 'pcm')
  assert.equal(captured.body.sample_rate, 24000)

  const response = await streamFish(settings, '对齐测试', new AbortController().signal)
  const chunks = []
  for await (const frame of evenPcmChunks(response.body)) chunks.push([...frame])
  assert.deepEqual(chunks, [[1, 2], [3, 4, 5, 6]])
  assert.ok(chunks.every(frame => frame.length % 2 === 0))
})

test('Fish Audio maps upstream errors, enforces size limits, and respects AbortSignal', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  const settings = resolveTtsSettings({ provider: 'fish', fishApiKey: 'fish-key-secret' })

  globalThis.fetch = async () => Response.json({ message: 'bad token fish-key-secret' }, { status: 401 })
  await assert.rejects(
    synthesizeFish(settings, '测试', 'mp3', 1024, new AbortController().signal),
    error => error.code === 'fish-api-error' && error.status === 401,
  )

  globalThis.fetch = async () => new Response(makeMp3Bytes(), { status: 200, headers: { 'content-length': '999999' } })
  await assert.rejects(
    synthesizeFish(settings, '测试', 'mp3', 64, new AbortController().signal),
    error => error.code === 'audio-too-large',
  )

  const controller = new AbortController()
  globalThis.fetch = async (_url, init) => {
    assert.equal(init.signal.aborted, false)
    controller.abort()
    throw new DOMException('Aborted', 'AbortError')
  }
  await assert.rejects(
    streamFish(settings, '取消', controller.signal),
    { name: 'AbortError' },
  )
})

test('Host textToSpeechProvider for Fish maps default voice to omitted reference_id and masks secrets', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  const requests = []
  globalThis.fetch = async (_url, init) => {
    requests.push(JSON.parse(init.body))
    if (requests.length === 1) return new Response(new Uint8Array([1, 0, 2, 0]), { status: 200 })
    return Response.json({ error: 'fish-secret-token' }, { status: 401 })
  }

  const settings = resolveTtsSettings({ provider: 'xiaomi', fishApiKey: 'fish-secret-token', fishVoice: '' })
  const provider = textToSpeechProvider('fish', () => settings, () => () => {})
  const ctx = new Context()
  const host = new TextToSpeech(ctx, { defaultProvider: provider.info.id, voice: { get: () => 'default' } })
  try {
    host.register(provider)
    assert.equal(provider.info.id, 'xiaomi-mimo-tts-fish')
    assert.equal(provider.availability.snapshot().phase, 'ready')
    const chunks = []
    for await (const chunk of host.synthesize(host.resolve({ text: 'Hello Fish' }), new AbortController().signal)) {
      chunks.push(Buffer.from(chunk))
    }
    assert.deepEqual(Buffer.concat(chunks), Buffer.from([1, 0, 2, 0]))
    assert.equal('reference_id' in requests[0], false)

    await assert.rejects(
      async () => { for await (const _ of host.synthesize(host.resolve({ text: 'Fail' }), new AbortController().signal)) {} },
      error => error instanceof SpeechSynthesisError && error.code === 'api-key-invalid' && !error.message.includes('fish-secret-token'),
    )
  } finally {
    await ctx.fiber.dispose()
  }
})
