import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { probeMoss } = await loadClientModule('src/host/moss.ts')
const SEED = 0xed30bb8

function chunked(value, sizes) {
  const bytes = Buffer.from(value)
  let offset = 0, index = 0
  return new Response(new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) { controller.close(); return }
      const end = Math.min(bytes.length, offset + sizes[index++ % sizes.length])
      controller.enqueue(bytes.subarray(offset, end))
      offset = end
    },
  }))
}

test('generated MOSS health responses preserve UTF-8 across chunk boundaries', async t => {
  let health
  t.mock.method(globalThis, 'fetch', async url => String(url).endsWith('/health') ? health() : new Response(''))
  const text = fc.array(fc.constantFrom('甲', '乙', 'a', '1', ' ', '😀'), { maxLength: 20 }).map(parts => parts.join(''))
  await fc.assert(fc.asyncProperty(text, text, fc.boolean(), fc.array(fc.integer({ min: 1, max: 12 }), { minLength: 1, maxLength: 8 }), async (status, device, loaded, sizes) => {
    health = () => chunked(JSON.stringify({ status, device, cpu_runtime_loaded: loaded }), sizes)
    const result = await probeMoss('http://127.0.0.1:8888', new AbortController().signal)
    assert.equal(result.health.status, status)
    assert.equal(result.health.device, device)
    assert.equal(result.health.cpuRuntimeLoaded, loaded)
    assert.deepEqual(result.voices, [])
  }), { seed: SEED, numRuns: 100 })
})

test('oversized MOSS health responses do not wait for a stuck upstream cancel', async t => {
  let response
  t.mock.method(globalThis, 'fetch', async () => response())
  await fc.assert(fc.asyncProperty(fc.boolean(), async declared => {
    const gate = Promise.withResolvers()
    let cancels = 0, timer
    const body = new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(declared ? 2 : 1024 * 1024 + 1)) },
      cancel() { cancels += 1; return gate.promise },
    })
    response = () => new Response(body, { headers: declared ? { 'content-length': String(1024 * 1024 + 1) } : {} })
    const result = probeMoss('http://127.0.0.1:8888', new AbortController().signal).then(value => ({ value }), error => ({ error }))
    try {
      const outcome = await Promise.race([result, new Promise(resolve => { timer = setTimeout(() => resolve({ timeout: true }), 1000) })])
      assert.equal(outcome.timeout, undefined)
      assert.equal(outcome.error?.code, 'moss-response-too-large')
      assert.equal(cancels, 1)
      assert.equal(body.locked, false)
    } finally { clearTimeout(timer); gate.resolve() }
  }), { seed: SEED + 1, numRuns: 20 })
})

test('MOSS health reading rejects a missing stream chunk as a read failure', async t => {
  let missing, released = 0
  t.mock.method(globalThis, 'fetch', async () => {
    let reads = 0
    return {
      ok: true, status: 200, headers: { get: () => null },
      body: { getReader: () => ({
        read: async () => reads++ === 0 ? { done: false, value: missing } : { done: true },
        cancel: async () => {}, releaseLock: () => { released += 1 },
      }) },
    }
  })
  await fc.assert(fc.asyncProperty(fc.constantFrom(undefined, null), async value => {
    missing = value
    const before = released
    await assert.rejects(probeMoss('http://127.0.0.1:8888', new AbortController().signal), TypeError)
    assert.equal(released, before + 1)
  }), { seed: SEED + 2, numRuns: 30 })
})
