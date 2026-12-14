import assert from 'node:assert/strict'
import test from 'node:test'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)))

function loadLib(rel) {
  return import(pathToFileURL(path.join(ROOT, 'lib', rel)).href)
}

function binaryStreamResponse(chunks) {
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
  return new Response(body, { headers: { 'content-type': 'application/octet-stream' } })
}

test('drainPcmResponse coalesces tiny odd-sized binary PCM chunks without losing bytes', async () => {
  const { drainPcmResponse } = await loadLib('pcm-stream.js')
  const rawChunks = []
  let seq = 0
  for (let i = 0; i < 400; i += 1) {
    const size = i % 3 === 0 ? 27 : i % 3 === 1 ? 91 : 63
    const buf = new Uint8Array(size)
    for (let j = 0; j < size; j += 1) buf[j] = (seq++) & 0xff
    rawChunks.push(buf)
  }
  const expected = Buffer.concat(rawChunks)
  const expectedAligned = expected.subarray(0, expected.length - (expected.length & 1))

  const received = []
  const ok = await drainPcmResponse(
    binaryStreamResponse(rawChunks),
    new AbortController().signal,
    pcm => { assert.ok(pcm instanceof Uint8Array); received.push(Buffer.from(pcm)) },
  )

  assert.equal(ok, true)
  assert.ok(received.length < 20, `expected tiny chunks to be coalesced, got ${received.length} chunks`)
  assert.ok(received.every(chunk => chunk.length % 2 === 0))
  assert.deepEqual(Buffer.concat(received), expectedAligned)
})

test('drainPcmResponse flushes short binary PCM streams on completion', async () => {
  const { drainPcmResponse } = await loadLib('pcm-stream.js')
  const chunk = new Uint8Array(100)
  for (let i = 0; i < chunk.length; i += 1) chunk[i] = i
  const received = []
  const ok = await drainPcmResponse(
    binaryStreamResponse([chunk.subarray(0, 37), chunk.subarray(37)]),
    new AbortController().signal,
    pcm => { assert.ok(pcm instanceof Uint8Array); received.push(Buffer.from(pcm)) },
  )
  assert.equal(ok, true)
  assert.equal(received.length, 1)
  assert.deepEqual(received[0], Buffer.from(chunk))
})

test('drainPcmResponse cancels its pending read when playback stops', { timeout: 1000 }, async () => {
  const { drainPcmResponse } = await loadLib('pcm-stream.js')
  const controller = new AbortController()
  let canceled = false
  const body = new ReadableStream({
    start(stream) { stream.enqueue(Uint8Array.of(1, 2, 3)) },
    cancel() { canceled = true },
  })
  const response = new Response(body, { headers: { 'content-type': 'application/octet-stream' } })
  const received = []
  const ok = await drainPcmResponse(response, controller.signal, pcm => {
    received.push(Buffer.from(pcm))
    controller.abort()
  })
  assert.equal(ok, true)
  assert.equal(canceled, true)
  assert.equal(body.locked, false)
  assert.deepEqual(received, [Buffer.from([1, 2])])
})

test('SSE aligns samples across events and requires a clean end marker', async () => {
  const { drainPcmResponse } = await loadLib('pcm-stream.js')
  const event = bytes => 'data: ' + JSON.stringify({ choices: [{ delta: { audio: { data: Buffer.from(bytes).toString('base64') } } }] }) + '\n\n'
  const audio = event([1]) + event([2, 3, 4])
  const done = 'data: [DONE]\n\n'
  const received = []
  const read = data => drainPcmResponse(new Response(data), new AbortController().signal, bytes => { received.push(bytes) })
  assert.equal(await read(audio + done), true)
  assert.deepEqual(Buffer.concat(received), Buffer.from([1, 2, 3, 4]))
  await assert.rejects(read(audio), /stream-incomplete/)
  await assert.rejects(read(event([1]) + done), /stream-incomplete/)
  await assert.rejects(read(done + audio), /stream-after-done/)
})

test('abort cancels a stalled PCM reader before the first sample', { timeout: 1000 }, async () => {
  const { drainPcmResponse } = await loadLib('pcm-stream.js')
  const controller = new AbortController()
  const body = new ReadableStream()
  const pending = drainPcmResponse(new Response(body), controller.signal, assert.fail)
  controller.abort()
  assert.equal(await pending, false)
  assert.equal(body.locked, false)
})
