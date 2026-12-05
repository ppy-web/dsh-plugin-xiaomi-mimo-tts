import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { resolveTtsSettings } from '../lib/shared.js'
import { loadClientModule } from './helpers/client-modules.mjs'

const { synthesizeFish, streamFish } = await loadClientModule('src/host/fish.ts')
const { synthesizeBreeze, streamBreeze } = await loadClientModule('src/host/breeze.ts')

function request(provider, streaming, format = 'wav', limit = 4096) {
  const settings = resolveTtsSettings({ provider, fishEnabled: true, breezeEnabled: true, fishApiKey: 'fish-test', breezeApiKey: 'breeze-test' })
  const signal = new AbortController().signal
  if (provider === 'fish') return streaming ? streamFish(settings, '测试', signal) : synthesizeFish(settings, '测试', format, limit, signal)
  return streaming ? streamBreeze(settings, '测试', signal) : synthesizeBreeze(settings, '测试', format, limit, signal)
}

test('generated provider errors preserve status, code and provider-specific message priority', async t => {
  let raw, status
  t.mock.method(globalThis, 'fetch', async () => new Response(raw, { status }))
  const value = fc.oneof(fc.constant(undefined), fc.constant(null), fc.constant(''), fc.string({ maxLength: 40 }), fc.integer(), fc.boolean())
  const object = fc.record({ code: value, message: value, detail: value, error: value })
  await fc.assert(fc.asyncProperty(fc.constantFrom('fish', 'breeze'), fc.boolean(), fc.integer({ min: 400, max: 599 }), object,
    async (provider, streaming, responseStatus, body) => {
      status = responseStatus; raw = JSON.stringify(body)
      const label = provider === 'fish' ? 'Fish Audio' : 'Breeze'
      const keys = provider === 'fish' ? ['message', 'detail', 'error'] : ['detail', 'error']
      const message = keys.map(key => body[key]).find(item => typeof item === 'string' && item) || `${label} TTS request failed (HTTP ${status})`
      const upstreamCode = typeof body.code === 'string' && body.code ? body.code : `HTTP_${status}`
      await assert.rejects(request(provider, streaming), error => error.code === `${provider}-api-error` && error.status === status
        && error.message === message && error.upstreamCode === upstreamCode)
    }), { seed: 0x78b3b1, numRuns: 300 })
  await fc.assert(fc.asyncProperty(fc.constantFrom('fish', 'breeze'), fc.boolean(), fc.constantFrom('', 'null', '[]', 'invalid json', 'x'.repeat(65537)),
    async (provider, streaming, body) => {
      status = 502; raw = body
      const label = provider === 'fish' ? 'Fish Audio' : 'Breeze'
      await assert.rejects(request(provider, streaming), error => error.code === `${provider}-api-error` && error.status === 502
        && error.message === `${label} TTS request failed (HTTP 502)` && error.upstreamCode === 'HTTP_502')
    }), { seed: 0x78b3b2, numRuns: 50 })
})

test('generated missing, invalid and chunked provider audio preserve responses and limits', async t => {
  let body, declaredLength
  t.mock.method(globalThis, 'fetch', async () => new Response(body(), { status: 200,
    headers: declaredLength === undefined ? {} : { 'content-length': String(declaredLength) } }))
  await fc.assert(fc.asyncProperty(fc.constantFrom('fish', 'breeze'), fc.boolean(), async (provider, streaming) => {
    body = () => null; declaredLength = undefined
    const message = streaming ? `invalid-${provider}-response` : `${provider === 'fish' ? 'Fish Audio' : 'Breeze'} returned an empty audio response.`
    await assert.rejects(request(provider, streaming), error => error.code === `invalid-${provider}-response` && error.status === 502 && error.message === message)
  }), { seed: 0x78b3b3, numRuns: 16 })
  await fc.assert(fc.asyncProperty(fc.constantFrom('fish', 'breeze'), fc.constantFrom('wav', 'mp3'), fc.uint8Array({ maxLength: 100 }),
    fc.integer({ min: 1, max: 20 }), fc.constantFrom('valid', 'invalid', 'over-limit'), fc.boolean(),
    async (provider, format, payload, width, kind, announceLength) => {
      let bytes
      if (kind === 'invalid') bytes = Buffer.concat([Buffer.from('invalid'), Buffer.from(payload)])
      else if (format === 'mp3') bytes = Buffer.concat([Buffer.from('ID3'), Buffer.from(payload)])
      else {
        bytes = Buffer.alloc(44 + payload.length)
        bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVE', 8)
        bytes.write('fmt ', 12); bytes.writeUInt32LE(16, 16); bytes.write('data', 36); bytes.writeUInt32LE(payload.length, 40)
        bytes.set(payload, 44)
      }
      const limit = kind === 'over-limit' ? bytes.length - 1 : bytes.length
      declaredLength = announceLength ? bytes.length : undefined
      body = () => new ReadableStream({ start(controller) {
        for (let offset = 0; offset < bytes.length; offset += width) controller.enqueue(bytes.subarray(offset, offset + width))
        controller.close()
      } })
      if (kind === 'valid') assert.deepEqual(await request(provider, false, format, limit), bytes)
      else {
        const code = kind === 'invalid' ? 'invalid-audio-format' : 'audio-too-large'
        const message = kind === 'invalid' ? `${provider === 'fish' ? 'Fish Audio' : 'Breeze'} returned an invalid audio format.`
          : `${provider === 'fish' ? 'Fish Audio' : 'Breeze audio'} exceeds the configured limit.`
        await assert.rejects(request(provider, false, format, limit), { code, message, status: kind === 'invalid' ? 502 : 413 })
      }
    }), { seed: 0x78b3b4, numRuns: 150 })
  await fc.assert(fc.asyncProperty(fc.constantFrom('fish', 'breeze'), fc.uint8Array({ maxLength: 120 }), fc.integer({ min: 1, max: 20 }),
    async (provider, bytes, width) => {
      declaredLength = undefined
      body = () => new ReadableStream({ start(controller) {
        for (let offset = 0; offset < bytes.length; offset += width) controller.enqueue(bytes.subarray(offset, offset + width))
        controller.close()
      } })
      const response = await request(provider, true)
      assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes)
    }), { seed: 0x78b3b5, numRuns: 80 })
})

test('generated oversized Fish and Breeze responses do not await stuck cancellation', async t => {
  let response
  t.mock.method(globalThis, 'fetch', async () => response())
  await fc.assert(fc.asyncProperty(fc.constantFrom('fish', 'breeze'), fc.integer({ min: 1, max: 8192 }), async (provider, limit) => {
    const gate = Promise.withResolvers()
    let cancels = 0, timer
    const body = new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array([1])) },
      cancel() { cancels += 1; return gate.promise },
    })
    response = () => new Response(body, { headers: { 'content-length': String(limit + 1) } })
    const settings = resolveTtsSettings({ provider, fishEnabled: true, breezeEnabled: true, fishApiKey: 'fish-test', breezeApiKey: 'breeze-test' })
    const request = provider === 'fish' ? synthesizeFish(settings, '测试', 'wav', limit, new AbortController().signal)
      : synthesizeBreeze(settings, '测试', 'wav', limit, new AbortController().signal)
    try {
      const outcome = await Promise.race([
        request.then(value => ({ value }), error => ({ error })),
        new Promise(resolve => { timer = setTimeout(() => resolve({ timeout: true }), 1000) }),
      ])
      assert.equal(outcome.timeout, undefined)
      assert.equal(outcome.error?.code, 'audio-too-large')
      assert.equal(outcome.error?.status, 413)
      assert.equal(cancels, 1)
      assert.equal(body.locked, false)
    } finally { clearTimeout(timer); gate.resolve() }
  }), { seed: 0xed30bbb, numRuns: 50 })
})
