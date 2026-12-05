import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { resolveTtsSettings } from '../lib/shared.js'
import { loadClientModule } from './helpers/client-modules.mjs'

const { PassportRecognition } = await loadClientModule('src/passport/recognition.ts')
const { readRecognitionBody } = await loadClientModule('src/passport/asr-response.ts')
const SEED = 0xed30bb7

function responseChunks(body, sizes, status = 200) {
  const bytes = Buffer.from(body)
  let offset = 0, index = 0
  return new Response(new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) { controller.close(); return }
      const end = Math.min(bytes.length, offset + sizes[index++ % sizes.length])
      controller.enqueue(bytes.subarray(offset, end))
      offset = end
    },
  }), { status })
}

async function transcribe(source) {
  const settings = resolveTtsSettings({ apiKey: 'xiaomi-test-key', fishApiKey: 'fish-test-key' })
  const service = new PassportRecognition(() => settings)
  try {
    const input = service.recognizer(source).create(new AbortController().signal, 640)
    input.append(Buffer.alloc(640))
    return await input.finish()
  } finally { service.dispose() }
}

test('generated ASR responses preserve transcripts across arbitrary UTF-8 chunks', async t => {
  let nextResponse
  t.mock.method(globalThis, 'fetch', async () => nextResponse())
  const text = fc.array(fc.constantFrom('甲', '乙', 'a', '1', ' ', '😀', '\n'), { maxLength: 30 }).map(parts => parts.join(''))
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('xiaomi', 'fish'), text, fc.array(fc.integer({ min: 1, max: 16 }), { minLength: 1, maxLength: 8 }),
    async (source, value, sizes) => {
      const json = source === 'xiaomi'
        ? { choices: [{ finish_reason: 'stop', message: { content: value } }] }
        : { text: value }
      nextResponse = () => responseChunks(JSON.stringify(json), sizes)
      assert.equal(await transcribe(source), value.trim())
    },
  ), { seed: SEED, numRuns: 100 })
})

test('generated ASR failures preserve stable error classes without exposing upstream text', async t => {
  let nextResponse
  t.mock.method(globalThis, 'fetch', async () => nextResponse())
  const cases = [
    [401, 'passport-asr-auth-failed'], [402, 'passport-asr-quota-exceeded'],
    [403, 'passport-asr-permission-denied'], [429, 'passport-asr-rate-limited'], [500, 'passport-recognition-failed'],
  ]
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('xiaomi', 'fish'), fc.constantFrom(...cases), fc.array(fc.integer({ min: 1, max: 12 }), { minLength: 1, maxLength: 5 }),
    async (source, [status, expected], sizes) => {
      nextResponse = () => responseChunks(JSON.stringify({ error: { message: 'secret-upstream-text' } }), sizes, status)
      await assert.rejects(transcribe(source), error => error.message === expected && !error.message.includes('secret-upstream-text'))
    },
  ), { seed: SEED + 1, numRuns: 80 })
})

test('oversized ASR responses finish even when the upstream cancellation never settles', async t => {
  let nextResponse
  t.mock.method(globalThis, 'fetch', async () => nextResponse())
  await fc.assert(fc.asyncProperty(fc.constantFrom('xiaomi', 'fish'), async source => {
    const gate = Promise.withResolvers()
    let cancels = 0, timer
    const body = new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(256 * 1024 + 1)) },
      cancel() { cancels += 1; return gate.promise },
    })
    nextResponse = () => new Response(body)
    const result = transcribe(source).then(value => ({ value }), error => ({ error }))
    try {
      const outcome = await Promise.race([result, new Promise(resolve => { timer = setTimeout(() => resolve({ timeout: true }), 1000) })])
      assert.equal(outcome.timeout, undefined)
      assert.equal(outcome.error?.message, 'passport-asr-invalid-response')
      assert.equal(cancels, 1)
      assert.equal(body.locked, false)
    } finally { clearTimeout(timer); gate.resolve() }
  }), { seed: SEED + 2, numRuns: 20 })
})

test('generated ASR reader failures preserve cancellation and timeout precedence', async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom('network', 'abort', 'timeout', 'both', 'invalid'), async mode => {
    const controller = new AbortController(), timeout = new AbortController(), abortReason = new Error('generated-abort')
    if (mode === 'abort' || mode === 'both') controller.abort(abortReason)
    if (mode === 'timeout' || mode === 'both') timeout.abort()
    const body = new ReadableStream({ start(stream) { stream.error(new Error(mode === 'invalid' ? 'passport-asr-invalid-response' : 'private-upstream-error')) } })
    const response = new Response(body)
    let failure
    try { await readRecognitionBody(response, controller.signal, timeout.signal) } catch (error) { failure = error }
    if (mode === 'abort' || mode === 'both') assert.equal(failure, abortReason)
    else assert.equal(failure?.message, mode === 'timeout' ? 'passport-asr-timeout' : mode === 'invalid' ? 'passport-asr-invalid-response' : 'passport-asr-network-failed')
    assert.equal(body.locked, false)
  }), { seed: SEED + 3, numRuns: 80 })
})

test('bodyless ASR responses map status without reading a stream', async () => {
  const cases = [[200, 'passport-recognition-failed'], [401, 'passport-asr-auth-failed'], [402, 'passport-asr-quota-exceeded'], [403, 'passport-asr-permission-denied'], [429, 'passport-asr-rate-limited'], [500, 'passport-recognition-failed']]
  await fc.assert(fc.asyncProperty(fc.constantFrom(...cases), async ([status, expected]) => {
    const response = new Response(null, { status })
    await assert.rejects(readRecognitionBody(response, new AbortController().signal, new AbortController().signal), { message: expected })
  }), { seed: SEED + 4, numRuns: 60 })
})

test('ASR rejects a response reader that yields no byte chunk before ending', async t => {
  let response
  t.mock.method(globalThis, 'fetch', async () => response())
  await fc.assert(fc.asyncProperty(fc.constantFrom('xiaomi', 'fish'), async source => {
    let reads = 0, released = false
    response = () => ({
      status: 200, ok: true,
      body: { getReader: () => ({
        read: async () => reads++ === 0 ? { done: false, value: undefined } : { done: true },
        cancel: async () => {},
        releaseLock: () => { released = true },
      }) },
    })
    await assert.rejects(transcribe(source), { message: 'passport-asr-network-failed' })
    assert.equal(released, true)
  }), { seed: SEED + 5, numRuns: 40 })
})
