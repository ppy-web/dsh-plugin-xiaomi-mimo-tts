import assert from 'node:assert/strict'
import { mkdtempDisposable, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { serveRoutes } from './support/host-fixtures.mjs'

const { waveformLevels, readWavWaveform } = await import('../src/utils/audio-waveform.ts')
const { encodeWavMono16 } = await import('../src/host/wav-stitcher.ts')
const { waveformSource, loadWavePath, emptyWavePath } = await import('../src/client/history/recording-waveform.ts')
const { TTS_ARCHIVE_AUDIO_ROUTE, TTS_STUDIO_AUDIO_ROUTE } = await import('../src/constants.ts')
const { registerArchiveRoutes } = await import('../src/host/archive-routes.ts')
const { registerStudioRoutes } = await import('../src/host/studio-routes.ts')

test('waveform follows loudness and silence, including negative samples and very short recordings', () => {
  const samples = new Int16Array(320).fill(-12000, 80, 160).fill(3000, 160, 240)
  const bars = waveformLevels(samples)
  assert.equal(bars.length, 64)
  assert.ok(bars.slice(0, 16).every(x => x === 0))
  assert.ok(bars.slice(16, 32).every(x => x === 255))
  assert.ok(bars.slice(32, 48).every(x => x > 0 && x < 255))
  assert.ok(bars.slice(48).every(x => x === 0))
  assert.deepEqual(waveformLevels(Float32Array.from(samples, n => n / 32768)), bars)
  assert.deepEqual(waveformLevels(new Int16Array(1)), new Uint8Array(64))
  assert.deepEqual(waveformLevels(new Int16Array([0, -10])), new Uint8Array(64).fill(255, 32))
})

test('long WAVs sample across the full timeline within a fixed read budget', async () => {
  const samples = new Int16Array(4 * 1024 * 1024).fill(12000, 3 * 1024 * 1024)
  const wav = encodeWavMono16(samples, 24000)
  let bytes = 0
  const file = {
    stat: () => ({ size: wav.length }),
    read(buffer, offset, length, position) {
      bytes += length
      return { bytesRead: wav.copy(buffer, offset, position, position + length) }
    },
  }
  assert.deepEqual(await readWavWaveform(file), new Uint8Array(64).fill(255, 48))
  assert.ok(bytes <= 512 * 1024 + 44)
  const blob = new Blob([wav], { type: 'audio/wav' })
  const source = waveformSource({ blob, bytes: blob.size, format: 'wav' })
  assert.notEqual(await loadWavePath(source, new AbortController().signal), emptyWavePath)
})

test('local WAV analysis follows multiple data chunks and recovers after an unreadable clip', async () => {
  const signal = new AbortController().signal
  const invalid = new Blob(['invalid'], { type: 'audio/wav' })
  await assert.rejects(loadWavePath(invalid, signal))
  const padded = Buffer.concat([encodeWavMono16(new Int16Array(32), 16000), Buffer.alloc(8 * 256)])
  padded.writeUInt32LE(padded.length - 8, 4)
  await assert.rejects(loadWavePath(new Blob([padded], { type: 'audio/wav' }), signal), /Too many WAV chunks/)
  const first = encodeWavMono16(new Int16Array(320), 16000)
  const last = encodeWavMono16(new Int16Array(320).fill(400), 16000)
  const chunks = Buffer.concat([first, last.subarray(36)])
  chunks.writeUInt32LE(chunks.length - 8, 4)
  const blob = new Blob([chunks], { type: 'audio/wav' })
  const source = waveformSource({ blob, bytes: blob.size, format: 'wav' })
  const path = await loadWavePath(source, signal)
  assert.equal(path, await loadWavePath(new Blob([encodeWavMono16(new Int16Array(640).fill(400, 320), 16000)], { type: 'audio/wav' }), signal))
  assert.notEqual(path, emptyWavePath)
})

test('archive and studio serve the same compact levels without changing playback responses', async t => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'dsh-wave-'))
  const path = join(dir.path, 'voice.wav')
  const wav = encodeWavMono16(new Int16Array(640).fill(-100, 0, 320), 16000)
  await writeFile(path, wav)
  const base = await serveRoutes(t, {}, ctx => {
    registerArchiveRoutes(ctx, { getAudioFile: async () => ({ path, contentType: 'audio/wav', record: { format: 'wav' } }) })
    registerStudioRoutes({ ...ctx, speechStudio: { subscribe: () => () => {}, getTaskAudioFile: async () => ({ path }) } })
  })
  for (const url of [base + TTS_ARCHIVE_AUDIO_ROUTE + '?id=test&v=1', base + TTS_STUDIO_AUDIO_ROUTE + '?taskId=test']) {
    const source = waveformSource({ audioUrl: url, bytes: wav.length, format: 'wav' })
    const response = await fetch(source)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-length'), '64')
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array(64).fill(255, 0, 32))
    const rendered = await loadWavePath(source, new AbortController().signal)
    assert.notEqual(rendered, emptyWavePath)
    assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), wav)
  }
})

test('stalled or oversized responses leave the queue available for the next waveform', async t => {
  const controller = new AbortController()
  t.mock.method(AbortSignal, 'timeout', () => controller.signal.aborted ? new AbortController().signal : controller.signal)
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (url === '/stalled') {
      controller.abort()
      signal.throwIfAborted()
    }
    if (url === '/oversized') return new Response(null, { headers: { 'content-length': '99999999' } })
    return new Response(new Uint8Array(64), { headers: { 'content-length': '64', 'content-type': 'application/octet-stream' } })
  })
  const signal = new AbortController().signal
  await assert.rejects(loadWavePath('/stalled', signal), { name: 'AbortError' })
  await assert.rejects(loadWavePath('/oversized', signal), /waveform-unavailable/)
  assert.equal(await loadWavePath('/ok', signal), emptyWavePath)
})

test('waveform queue deduplicates requests, tracks audio versions, and skips cancelled or oversized clips', async t => {
  const urls = []
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url)
    return new Response(new Uint8Array(64).fill(urls.length === 1 ? 255 : 0), {
      headers: { 'content-length': '64', 'content-type': 'application/octet-stream' },
    })
  })
  const signal = new AbortController().signal
  const first = waveformSource({ audioUrl: '/audio?id=1&v=1', bytes: 5000, format: 'wav' })
  const second = waveformSource({ audioUrl: '/audio?id=1&v=2', bytes: 5000, format: 'wav' })
  const [a, b] = await Promise.all([loadWavePath(first, signal), loadWavePath(first, signal)])
  assert.equal(a, b)
  assert.equal(urls.length, 1)
  await assert.rejects(loadWavePath(second, AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(urls.length, 1)
  assert.notEqual(await loadWavePath(second, signal), a)
  assert.equal(urls.length, 2)
  assert.equal(waveformSource({ audioUrl: '/large.mp3', bytes: 10 * 1024 * 1024, format: 'mp3' }), undefined)
})
