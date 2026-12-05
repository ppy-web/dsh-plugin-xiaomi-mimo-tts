import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { enforceContentLengthLimit, readJsonBody, readLimitedResponseBytes, readLimitedResponseText } = await loadClientModule('src/host/http.ts')
const { readLimitedXiaomiResponse } = await loadClientModule('src/host/audio-decode.ts')
const SEED = 0xed30bb0

function split(bytes, sizes) {
  const chunks = []
  let offset = 0, index = 0
  while (offset < bytes.length) {
    const size = sizes[index++ % sizes.length]
    if (size === 0) chunks.push(new Uint8Array())
    const end = Math.min(bytes.length, offset + Math.max(1, size))
    chunks.push(bytes.subarray(offset, end))
    offset = end
  }
  return chunks
}

function streamed(chunks, rejectCancel = false, failAt = -1, failure = new Error('read-failed')) {
  const trace = { reads: 0, cancels: 0, releases: 0 }
  return {
    trace,
    response: {
      body: { getReader() { return {
        async read() {
          const index = trace.reads++
          if (index === failAt) throw failure
          return index < chunks.length ? { done: false, value: chunks[index] } : { done: true }
        },
        cancel() {
          trace.cancels += 1
          if (rejectCancel === 'throw') throw new Error('cancel-threw')
          if (rejectCancel === 'hang') return new Promise(() => {})
          return rejectCancel ? Promise.reject(new Error('cancel-failed')) : Promise.resolve()
        },
        releaseLock() { trace.releases += 1 },
      } } },
      arrayBuffer() { throw new Error('unexpected arrayBuffer') },
      text() { throw new Error('unexpected text') },
    },
  }
}

test('generated response chunks respect byte limits, cancellation and reader release', async () => {
  await fc.assert(fc.asyncProperty(
    fc.uint8Array({ maxLength: 128 }), fc.array(fc.integer({ min: 0, max: 16 }), { minLength: 1, maxLength: 10 }),
    fc.integer({ min: 0, max: 128 }), fc.boolean(),
    async (bytes, sizes, limit, rejectCancel) => {
      const chunks = split(bytes, sizes), input = streamed(chunks, rejectCancel), failure = new Error('generated-limit')
      if (bytes.length <= limit) assert.deepEqual(await readLimitedResponseBytes(input.response, limit, () => failure), Buffer.from(bytes))
      else await assert.rejects(readLimitedResponseBytes(input.response, limit, () => failure), error => error === failure)
      assert.equal(input.trace.cancels, bytes.length > limit ? 1 : 0)
      assert.equal(input.trace.releases, 1)
      let consumed = 0, expectedReads = chunks.length + 1
      for (const [index, chunk] of chunks.entries()) {
        consumed += chunk.length
        if (consumed > limit) { expectedReads = index + 1; break }
      }
      assert.equal(input.trace.reads, expectedReads)
    },
  ), { seed: SEED, numRuns: 400 })
})

test('generated response text decodes only the bounded byte prefix regardless of chunking', async () => {
  await fc.assert(fc.asyncProperty(
    fc.uint8Array({ maxLength: 128 }), fc.array(fc.integer({ min: 0, max: 16 }), { minLength: 1, maxLength: 10 }),
    fc.integer({ min: 0, max: 128 }), fc.boolean(),
    async (bytes, sizes, limit, rejectCancel) => {
      const input = streamed(split(bytes, sizes), rejectCancel)
      const actual = await readLimitedResponseText(input.response, limit)
      assert.equal(actual, new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, limit)))
      assert.equal(input.trace.cancels, bytes.length > limit ? 1 : 0)
      assert.equal(input.trace.releases, 1)
    },
  ), { seed: SEED + 1, numRuns: 400 })
})

test('generated reader failures propagate and always release the lock', async () => {
  await fc.assert(fc.asyncProperty(
    fc.uint8Array({ maxLength: 80 }), fc.array(fc.integer({ min: 1, max: 12 }), { minLength: 1, maxLength: 8 }), fc.nat(), fc.boolean(),
    async (bytes, sizes, target, asText) => {
      const chunks = split(bytes, sizes), failure = new Error('generated-read-failure')
      const input = streamed(chunks, false, target % (chunks.length + 1), failure)
      const result = asText ? readLimitedResponseText(input.response, bytes.length) : readLimitedResponseBytes(input.response, bytes.length)
      await assert.rejects(result, error => error === failure)
      assert.equal(input.trace.releases, 1)
    },
  ), { seed: SEED + 2, numRuns: 200 })
})

test('bodyless response fallback preserves byte limits and UTF-8 truncation', async () => {
  await fc.assert(fc.asyncProperty(fc.string({ maxLength: 80 }), fc.integer({ min: 0, max: 100 }), async (value, limit) => {
    const bytes = Buffer.from(value)
    const response = { body: null, arrayBuffer: async () => Uint8Array.from(bytes).buffer, text: async () => value }
    if (bytes.length <= limit) assert.deepEqual(await readLimitedResponseBytes(response, limit), bytes)
    else await assert.rejects(readLimitedResponseBytes(response, limit), { message: 'response-too-large' })
    assert.equal(await readLimitedResponseText(response, limit), bytes.length <= limit ? value : new TextDecoder().decode(bytes.subarray(0, limit)))
  }), { seed: SEED + 3, numRuns: 200 })
})

test('a stuck or throwing cancel cannot hide a size-limit result or retain the reader', async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom('hang', 'throw'), fc.boolean(), async (cancelMode, asText) => {
    const input = streamed([new Uint8Array([65, 66])], cancelMode), failure = new Error('generated-limit')
    const reading = asText ? readLimitedResponseText(input.response, 1) : readLimitedResponseBytes(input.response, 1, () => failure)
    const observed = reading.then(value => ({ value }), error => ({ error }))
    let timer
    try {
      const outcome = await Promise.race([observed, new Promise(resolve => { timer = setTimeout(() => resolve({ timeout: true }), 1000) })])
      assert.equal(outcome.timeout, undefined)
      if (asText) assert.equal(outcome.value, 'A')
      else assert.equal(outcome.error, failure)
      assert.equal(input.trace.cancels, 1)
      assert.equal(input.trace.releases, 1)
    } finally { clearTimeout(timer) }
  }), { seed: SEED + 4, numRuns: 20 })
})

test('native response streams release their lock while source cancellation is pending', async () => {
  for (const asText of [false, true]) {
    const gate = Promise.withResolvers()
    let cancellations = 0, timer
    const body = new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array([65, 66])) },
      cancel() { cancellations += 1; return gate.promise },
    })
    const response = { body, arrayBuffer() { throw new Error('unexpected arrayBuffer') }, text() { throw new Error('unexpected text') } }
    const failure = new Error('generated-limit')
    const reading = asText ? readLimitedResponseText(response, 1) : readLimitedResponseBytes(response, 1, () => failure)
    try {
      const outcome = await Promise.race([
        reading.then(value => ({ value }), error => ({ error })),
        new Promise(resolve => { timer = setTimeout(() => resolve({ timeout: true }), 1000) }),
      ])
      assert.equal(outcome.timeout, undefined)
      if (asText) assert.equal(outcome.value, 'A')
      else assert.equal(outcome.error, failure)
      assert.equal(cancellations, 1)
      assert.equal(body.locked, false)
    } finally { clearTimeout(timer); gate.resolve() }
  }
})

test('requested end-of-read cancellation runs once after success or reader failure', async () => {
  await fc.assert(fc.asyncProperty(fc.uint8Array({ maxLength: 64 }), fc.boolean(), fc.boolean(), async (bytes, fail, rejectCancel) => {
    const failure = new Error('generated-read-failure')
    const input = streamed([bytes], rejectCancel, fail ? 0 : -1, failure)
    const reading = readLimitedResponseBytes(input.response, bytes.length, () => new Error('unexpected-limit'), { cancelOnFinish: true })
    if (fail) await assert.rejects(reading, error => error === failure)
    else assert.deepEqual(await reading, Buffer.from(bytes))
    assert.equal(input.trace.cancels, 1)
    assert.equal(input.trace.releases, 1)
  }), { seed: SEED + 5, numRuns: 100 })
})

test('readJsonBody and readLimitedXiaomiResponse reject invalid limits and missing-chunk failures cancel readers', async () => {
  for (const limit of [NaN, -1, Infinity, 0.5]) {
    let resumed = false
    const req = { resume() { resumed = true }, iterator() { assert.fail('invalid limit must not read request') } }
    await assert.rejects(readJsonBody(req, limit), { message: 'request-body-too-large' })
    assert.equal(resumed, true)

    let cancels = 0
    const controller = new AbortController()
    const body = new ReadableStream({ start(stream) { stream.enqueue(new Uint8Array([123, 125])) }, cancel() { cancels += 1 } })
    await assert.rejects(readLimitedXiaomiResponse(new Response(body), limit, controller), { code: 'xiaomi-response-too-large' })
    assert.equal(controller.signal.aborted, true)
    assert.equal(cancels, 1)
    assert.equal(body.locked, false)
  }

  let cancels = 0, released = 0, reads = 0
  const response = {
    body: { getReader: () => ({
      read: async () => reads++ === 0 ? { done: false, value: undefined } : { done: true },
      cancel: async () => { cancels += 1 },
      releaseLock: () => { released += 1 },
    }) },
    arrayBuffer: async () => new ArrayBuffer(0),
    text: async () => '',
  }
  await assert.rejects(readLimitedResponseBytes(response, 64, undefined, { rejectMissingChunk: true }), { message: 'missing-response-chunk' })
  assert.equal(cancels, 1)
  assert.equal(released, 1)
})

test('generated content lengths reject only valid decimal values above the limit', () => {
  fc.assert(fc.property(fc.nat(1000000), fc.integer({ min: 0, max: 1000000 }), fc.integer({ min: 0, max: 5 }), fc.boolean(), (size, limit, zeros, hasBody) => {
    let cancels = 0, errors = 0
    const failure = new Error('generated-limit')
    const response = {
      headers: { get: () => '0'.repeat(zeros) + String(size) },
      body: hasBody ? { cancel() { cancels += 1; return Promise.reject(new Error('cancel-failed')) } } : null,
    }
    const check = () => enforceContentLengthLimit(response, limit, () => { errors += 1; return failure })
    if (size > limit) assert.throws(check, error => error === failure)
    else assert.doesNotThrow(check)
    assert.equal(errors, size > limit ? 1 : 0)
    assert.equal(cancels, hasBody && size > limit ? 1 : 0)
  }), { seed: SEED + 6, numRuns: 300 })

  fc.assert(fc.property(fc.constantFrom(null, '', '-1', '+1', '1.5', '1e9', 'NaN', '1,2', '1 2'), value => {
    let cancels = 0
    const response = { headers: { get: () => value }, body: { cancel() { cancels += 1; return Promise.resolve() } } }
    assert.doesNotThrow(() => enforceContentLengthLimit(response, 0, () => new Error('unexpected-limit')))
    assert.equal(cancels, 0)
  }), { seed: SEED + 7, numRuns: 100 })
})

test('invalid response limits reject without consuming a body', async () => {
  await fc.assert(fc.asyncProperty(
    fc.constantFrom(-1, 0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1), fc.boolean(), fc.boolean(), fc.constantFrom(false, true, 'throw', 'hang'),
    async (limit, asText, hasBody, cancelMode) => {
      const input = streamed([new Uint8Array([1, 2])], cancelMode)
      const response = hasBody ? input.response : { body: null, arrayBuffer() { throw new Error('unexpected-read') }, text() { throw new Error('unexpected-read') } }
      const failure = new Error('invalid-limit')
      const reading = asText ? readLimitedResponseText(response, limit) : readLimitedResponseBytes(response, limit, () => failure)
      await assert.rejects(reading, error => asText ? error.message === 'invalid-response-limit' : error === failure)
      assert.equal(input.trace.reads, 0)
      assert.equal(input.trace.cancels, hasBody ? 1 : 0)
      assert.equal(input.trace.releases, hasBody ? 1 : 0)
    },
  ), { seed: SEED + 8, numRuns: 100 })
})

test('invalid declared-length limits reject before reading headers and cancel the body', () => {
  fc.assert(fc.property(fc.constantFrom(-1, 0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1), limit => {
    let reads = 0, cancellations = 0
    const body = new ReadableStream({ cancel() { cancellations += 1 } })
    const response = { headers: { get() { reads += 1; return null } }, body }
    const failure = new Error('invalid-limit')
    assert.throws(() => enforceContentLengthLimit(response, limit, () => failure), error => error === failure)
    assert.equal(reads, 0)
    assert.equal(cancellations, 1)
    assert.equal(body.locked, false)
  }), { seed: SEED + 9, numRuns: 50 })
})
