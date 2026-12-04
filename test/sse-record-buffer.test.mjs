import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { parseSseRecords } = await loadClientModule('src/utils/encoding.ts')
const { SseRecordBuffer } = await loadClientModule('src/utils/sse-records.ts')
const { streamPcmAudio } = await loadClientModule('src/pcm-stream.ts')

test('incremental SSE parsing agrees with the complete parser at arbitrary chunk boundaries', () => {
  const atom = fc.constantFrom('data: A', 'data: 中文', 'data:\tB', 'data: ', ':comment', '\r', '\n', ' ', '\t', '😀', '\ud800', '\udc00')
  const widths = fc.array(fc.integer({ min: 0, max: 30 }), { maxLength: 60 })
  fc.assert(fc.property(fc.array(atom, { maxLength: 100 }), widths, (atoms, lengths) => {
    const text = atoms.join('')
    const chunks = []
    let offset = 0
    for (const length of lengths) { chunks.push(text.slice(offset, offset + length)); offset += length }
    chunks.push(text.slice(offset))
    const parser = new SseRecordBuffer()
    let remainder = ''
    for (const chunk of chunks) {
      const expected = parseSseRecords(remainder + chunk)
      assert.deepEqual(parser.append(chunk), expected.events)
      remainder = expected.remainder
      assert.equal(parser.pendingLength, remainder.length)
    }
    const expected = remainder.trim() ? parseSseRecords(`${remainder}\n\n`).events : []
    assert.deepEqual(parser.finish(), expected)
    assert.equal(parser.pendingLength, 0)
  }), { seed: 0x51eec7, numRuns: 2000 })
})

test('incremental SSE parsing retains trailing carriage returns in event data', () => {
  const parser = new SseRecordBuffer()
  assert.deepEqual(parser.append('data: value\r'), [])
  assert.deepEqual(parser.append('\r\n'), [])
  assert.deepEqual(parser.append('\n'), ['value\r'])
  assert.deepEqual(parser.finish(), [])
})

test('many single-character chunks preserve complete and final SSE records', () => {
  const parser = new SseRecordBuffer()
  const value = 'x'.repeat(5000)
  const text = `data: ${value}\r\r\n\ndata: tail`
  const events = []
  for (const character of text) events.push(...parser.append(character))
  assert.deepEqual(events, [value + '\r'])
  assert.deepEqual(parser.finish(), ['tail'])
  assert.equal(parser.pendingLength, 0)
})

test('PCM transport preserves generated audio events across UTF-8 byte splits and cancellation', async t => {
  let chunks = []
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close() },
  })))
  const audio = fc.array(fc.uint8Array({ minLength: 1, maxLength: 12 }), { minLength: 1, maxLength: 8 })
  const widths = fc.array(fc.integer({ min: 1, max: 17 }), { maxLength: 100 })
  await fc.assert(fc.asyncProperty(audio, widths, fc.boolean(), fc.nat(), async (buffers, lengths, cancel, stop) => {
    const expected = buffers.map(bytes => Buffer.from(bytes).toString('base64'))
    const source = expected.map((data, index) => {
      const value = { choices: [{ delta: { audio: { data }, annotation: '中文😀' } }] }
      return `data: ${JSON.stringify(value)}${index % 2 ? '\r\n\r\n' : '\n\n'}`
    }).join('') + 'data: [DONE]\n\n'
    const bytes = new TextEncoder().encode(source)
    chunks = []
    let offset = 0
    for (const length of lengths) { chunks.push(bytes.subarray(offset, offset + length)); offset += length }
    chunks.push(bytes.subarray(offset))
    const signal = new AbortController()
    const received = []
    const stopAfter = cancel ? 1 + stop % expected.length : expected.length
    await streamPcmAudio('测试', signal.signal, item => {
      received.push(item)
      if (cancel && received.length === stopAfter) signal.abort()
    })
    assert.deepEqual(received, expected.slice(0, stopAfter))
  }), { seed: 0x51eec7, numRuns: 150 })
})
