import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { PcmQueue } = await loadClientModule('src/host/pcm-queue.ts')
const SEED = 0xed30bb1

test('generated PCM writes preserve order and bounded chunks under backpressure', async () => {
  await fc.assert(fc.asyncProperty(fc.uint8Array({ maxLength: 100 }), fc.integer({ min: 1, max: 16 }), async (bytes, limit) => {
    const controller = new AbortController(), queue = new PcmQueue(limit, controller.signal), chunks = []
    const producer = queue.write(bytes).then(() => queue.end(), error => { queue.end(error); throw error })
    try {
      for await (const chunk of queue) {
        assert.ok(chunk.length > 0 && chunk.length <= limit)
        chunks.push(Buffer.from(chunk))
      }
      await producer
      assert.deepEqual(Buffer.concat(chunks), Buffer.from(bytes))
    } finally { controller.abort(); await producer.catch(() => {}) }
  }), { seed: SEED, numRuns: 300 })
})

test('generated PCM batches preserve order across long consumption and later writes', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1200, max: 1600 }), fc.integer({ min: 0, max: 120 }), async (consumed, extra) => {
    const initial = 2500, queue = new PcmQueue(initial + extra, new AbortController().signal)
    const expected = []
    for (let index = 0; index < initial; index += 1) {
      const byte = index % 251
      expected.push(byte)
      queue.push(Uint8Array.of(byte))
    }
    const iterator = queue[Symbol.asyncIterator](), actual = []
    for (let index = 0; index < consumed; index += 1) {
      const item = await iterator.next()
      assert.equal(item.done, false)
      actual.push(item.value[0])
    }
    for (let index = 0; index < extra; index += 1) {
      const byte = (index + 37) % 251
      expected.push(byte)
      queue.push(Uint8Array.of(byte))
    }
    queue.end()
    for await (const item of iterator) actual.push(item[0])
    assert.deepEqual(actual, expected)
  }), { seed: SEED + 7, numRuns: 50 })
})

test('oversized pushes leave the queue usable and accepted bytes are copied', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 32 }), fc.integer({ min: 1, max: 32 }), async (limit, extra) => {
    const queue = new PcmQueue(limit, new AbortController().signal)
    assert.throws(() => queue.push(new Uint8Array(limit + extra)), { code: 'stream-buffer-limit' })
    const bytes = new Uint8Array(limit).fill(7)
    queue.push(bytes)
    bytes.fill(9)
    queue.end()
    const chunks = []
    for await (const chunk of queue) chunks.push(Buffer.from(chunk))
    assert.deepEqual(Buffer.concat(chunks), Buffer.alloc(limit, 7))
  }), { seed: SEED + 1, numRuns: 150 })
})

test('ending or aborting a full queue releases a blocked producer', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 32 }), fc.boolean(), async (limit, abort) => {
    const controller = new AbortController(), queue = new PcmQueue(limit, controller.signal)
    queue.push(new Uint8Array(limit))
    const reason = new Error('generated-abort')
    const pending = queue.write(new Uint8Array(1)).then(() => null, error => error)
    if (abort) controller.abort(reason)
    else queue.end()
    const result = await pending
    if (abort) assert.equal(result, reason)
    else assert.equal(result.code, 'stream-closed')
    if (!abort) {
      const chunks = []
      for await (const chunk of queue) chunks.push(Buffer.from(chunk))
      assert.equal(Buffer.concat(chunks).length, limit)
    }
  }), { seed: SEED + 2, numRuns: 150 })
})

test('every explicit producer failure, including falsy values, reaches the consumer', async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom(undefined, null, false, 0, '', NaN, 'failure', new Error('failure')), async reason => {
    const queue = new PcmQueue(4, new AbortController().signal)
    queue.push(new Uint8Array([1, 2]))
    queue.end(reason)
    let rejected = false
    try { await queue[Symbol.asyncIterator]().next() } catch (error) { rejected = true; assert.ok(Object.is(error, reason)) }
    assert.equal(rejected, true)
  }), { seed: SEED + 3, numRuns: 100 })
})

test('the first terminal signal remains authoritative after repeated endings', async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom(undefined, null, false, 0, '', 'failure', new Error('failure')), async reason => {
    const failed = new PcmQueue(4, new AbortController().signal)
    failed.end(reason)
    failed.end()
    let rejected = false
    try { await failed[Symbol.asyncIterator]().next() } catch (error) { rejected = true; assert.ok(Object.is(error, reason)) }
    assert.equal(rejected, true)

    const completed = new PcmQueue(4, new AbortController().signal)
    completed.end()
    completed.end(reason)
    assert.equal((await completed[Symbol.asyncIterator]().next()).done, true)
  }), { seed: SEED + 4, numRuns: 100 })
})

test('empty writes still observe cancellation and closed queue state', async () => {
  await fc.assert(fc.asyncProperty(fc.boolean(), async abort => {
    const controller = new AbortController(), queue = new PcmQueue(4, controller.signal), reason = new Error('generated-abort')
    if (abort) controller.abort(reason)
    else queue.end()
    const result = await queue.write(new Uint8Array()).then(() => null, error => error)
    if (abort) assert.equal(result, reason)
    else assert.equal(result?.code, 'stream-closed')
  }), { seed: SEED + 5, numRuns: 40 })
})

test('invalid PCM queue limits fail immediately rather than waiting or accepting unbounded data', () => {
  fc.assert(fc.property(
    fc.constantFrom(0, -1, 0.5, -Infinity, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1),
    limit => assert.throws(() => new PcmQueue(limit, new AbortController().signal), { code: 'stream-buffer-limit' }),
  ), { seed: SEED + 6, numRuns: 50 })
})

test('even PCM16 writes keep 16-bit sample alignment even when the queue limit is odd', async () => {
  await fc.assert(fc.asyncProperty(
    fc.uint8Array({ minLength: 2, maxLength: 64 }).map(bytes => bytes.length % 2 === 0 ? bytes : bytes.subarray(0, bytes.length - 1)),
    fc.integer({ min: 1, max: 7 }).map(n => n * 2 + 1),
    async (bytes, limit) => {
      const controller = new AbortController(), queue = new PcmQueue(limit, controller.signal), chunks = []
      const producer = queue.write(bytes).then(() => queue.end(), error => { queue.end(error); throw error })
      try {
        for await (const chunk of queue) {
          assert.equal(chunk.length % 2, 0)
          assert.ok(chunk.length > 0 && chunk.length <= limit)
          chunks.push(Buffer.from(chunk))
        }
        await producer
        assert.deepEqual(Buffer.concat(chunks), Buffer.from(bytes))
      } finally { controller.abort(); await producer.catch(() => {}) }
    },
  ), { seed: SEED + 8, numRuns: 150 })
})
