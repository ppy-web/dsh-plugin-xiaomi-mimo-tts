import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import WebSocket from 'ws'
import './support/host-fixtures.mjs'

const { DoubaoSession } = await import('../src/host/doubao.ts')
const { decodeDoubaoFrame, DoubaoEvent } = await import('../src/host/doubao-protocol.ts')
const { prepareSpeechRequest, synthesizeCompleteAudio } = await import('../src/host/complete-synthesis.ts')
const { resolveTtsSettings } = await import('../src/utils/settings.ts')
const { DOUBAO_V3_MODEL } = await import('../src/types/providers.ts')

class Socket extends EventEmitter {
  readyState = WebSocket.CONNECTING
  sent = []
  open() { this.readyState = WebSocket.OPEN; this.emit('open') }
  send(data, callback) { this.sent.push(typeof data === 'string' ? JSON.parse(data) : data); callback() }
  receive(frame) { this.emit('message', Buffer.from(JSON.stringify(frame)), false) }
  audio(bytes) { this.receive({ event: 'audio', audio: Buffer.from(bytes).toString('base64') }) }
  final(reason = 'CLOSED') { this.receive({ event: 'final', is_final: true, reason: 'TTS_STREAM_FINAL_REASON_' + reason }) }
  close() { this.readyState = WebSocket.CLOSED; this.emit('close') }
  terminate() { this.close() }
}

function start(t, patch = {}, format = 'pcm') {
  const settings = resolveTtsSettings({ provider: 'doubao', doubaoModel: DOUBAO_V3_MODEL, doubaoApiKey: 'test-key', ...patch })
  const socket = new Socket()
  const controller = new AbortController()
  const audio = []
  const requests = []
  const session = new DoubaoSession({
    connect(headers, url) { requests.push({ headers, url }); return socket },
    onAudio(chunk) { audio.push(chunk) },
    signal: controller.signal, settings, format,
  })
  t.after(() => session.cancel())
  socket.open()
  return { session, socket, controller, audio, requests }
}

test('Doubao 3.0 uses JSON, a single voice path segment, inline tags, and a separate close acknowledgement', async t => {
  const { session, socket, requests, audio } = start(t, { doubaoV3Voice: 'role/a ?#', voiceRate: 1.4, doubaoInstruction: ' 温柔自然 ' })
  const [{ headers, url }] = requests
  assert.equal(url, 'wss://voice.cn-beijing.volces.com/api/v3/text-to-speech/role%2Fa%20%3F%23/streaming-input')
  assert.deepEqual(Object.keys(headers).sort(), ['X-Api-Key', 'X-Request-Id'])
  assert.equal(headers['X-Api-Key'], 'test-key')
  assert.match(headers['X-Request-Id'], /^[a-f0-9-]{36}$/u)
  assert.deepEqual(socket.sent, [{
    event: 'init', model_id: 'doubao-seed-tts-3.0', language_code: 'auto',
    output_format: { format: 'pcm', sample_rate: 24000 },
    voice_settings: { speed: 1.4, instructions: ['温柔自然'] }, enable_inline_tag: true,
  }])
  assert.throws(() => session.append('early'), { code: 'invalid-session-state' })
  socket.receive({ event: 'ready' })
  await session.ready
  session.append('[开心]你好')
  socket.audio([1, 2, 3])
  session.append('[chuckles] Hi!')
  const done = session.finish()
  assert.deepEqual(socket.sent.slice(1), [
    { event: 'text', content: '[开心]你好' }, { event: 'text', content: '[chuckles] Hi!' }, { event: 'close' },
  ])
  socket.final('FLUSHED')
  assert.equal(socket.readyState, WebSocket.OPEN)
  socket.receive({ event: 'alignment', words: [] })
  socket.audio([4, 5, 6])
  socket.final()
  await done
  assert.equal(socket.readyState, WebSocket.CLOSED)
  assert.deepEqual(audio.map(b => [...b]), [[1, 2], [3, 4, 5, 6]])
})

test('Doubao 3.0 buffers complete WAV and MP3 output through the same session protocol', async () => {
  const { text, settings } = prepareSpeechRequest(resolveTtsSettings({ doubaoApiKey: 'test-key' }), {
    provider: 'doubao', model: DOUBAO_V3_MODEL, text: '[开心]早上好！[轻笑]', speechInstruction: '自然',
  })
  for (const format of ['wav', 'mp3']) {
    const socket = new Socket()
    const result = synthesizeCompleteAudio(settings, text, format, new AbortController(), { connectDoubao: () => socket })
    socket.open()
    assert.equal(socket.sent[0].output_format.format, format === 'wav' ? 'pcm' : 'mp3')
    socket.receive({ event: 'ready' })
    await Promise.resolve()
    assert.equal(socket.sent[1].content, '[开心]早上好![轻笑]')
    assert.equal(socket.sent[2].event, 'close')
    const payload = format === 'wav' ? [1, 2, 3, 4] : [73, 68, 51, 4, 0, 0, 0, 0, 0, 0, 1]
    socket.audio(payload)
    socket.final()
    const bytes = await result
    if (format === 'wav') {
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
      assert.equal(bytes.readUInt32LE(24), 24000)
    }
    assert.deepEqual([...bytes.subarray(format === 'wav' ? 44 : 0)], payload)
  }
})

test('the 3.0 session times out on a missing ready or final event and stops the socket', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const waiting = start(t)
  const ready = assert.rejects(waiting.session.ready, { code: 'tts-timeout' })
  t.mock.timers.tick(10000)
  await ready
  assert.equal(waiting.socket.readyState, WebSocket.CLOSED)
  const active = start(t, { requestTimeoutMs: 5000 })
  active.socket.receive({ event: 'ready' })
  await active.session.ready
  active.session.append('Hello')
  const done = assert.rejects(active.session.finish(), { code: 'tts-timeout' })
  active.socket.audio([1, 2])
  t.mock.timers.tick(5000)
  await done
  assert.deepEqual(active.socket.sent.at(-1), { event: 'interrupt' })
  assert.equal(active.socket.readyState, WebSocket.CLOSED)
})

test('abort during output interrupts 3.0 and ignores late audio', async t => {
  const { socket, controller, session, audio } = start(t)
  socket.receive({ event: 'ready' })
  await session.ready
  session.append('你好')
  const result = session.finish()
  controller.abort()
  await assert.rejects(result, { code: 'tts-canceled' })
  assert.deepEqual(socket.sent.at(-1), { event: 'interrupt' })
  socket.audio([1, 2])
  assert.deepEqual(audio, [])
})

test('a 3.0 authentication failure never retries a V2 or Agent Plan endpoint', async t => {
  const { socket, session, requests } = start(t)
  socket.emit('unexpected-response', {}, { statusCode: 401, resume() {} })
  await assert.rejects(session.ready, { code: 'api-key-rejected' })
  assert.equal(requests.length, 1)
})

test('Doubao 3.0 rejects malformed, truncated and out-of-order output, preserving upstream error IDs', async t => {
  for (const [emit, code] of [
    [s => s.receive({ event: 'audio', audio: '???=' }), 'invalid-audio-base64'],
    [s => s.emit('message', Buffer.alloc(1), true), 'doubao-invalid-frame'],
    [s => s.receive({ event: 'ready' }), 'doubao-unexpected-event'],
    [s => s.close(), 'doubao-connection-closed'],
    [s => s.final(), 'stream-audio-empty'],
    [s => { s.audio([1]); s.final() }, 'invalid-pcm-sample'],
    [s => s.receive({ event: 'error', error: { type: 'not_found', code: 'voice_not_found' } }), 'voice-unavailable'],
  ]) {
    const { socket, session } = start(t)
    socket.receive({ event: 'ready' })
    await session.ready
    session.append('Hello')
    const result = session.finish()
    emit(socket)
    await assert.rejects(result, { code })
  }
  const { socket, session } = start(t)
  socket.receive({ event: 'error', error: { type: 'rate_limit_error', code: 'rate_limit_exceeded', request_id: 'req-1' } })
  await assert.rejects(session.ready, { code: 'rate-limited', upstreamCode: 'rate_limit_exceeded', requestId: 'req-1' })
})

test('2.0 standard and clone retain their respective binary resources and Agent Plan routing', t => {
  for (const [model, key, path] of [['seed-tts-2.0', 'test-key', '/api/v3/tts/bidirection'], ['seed-icl-2.0', 'ark-test-key', '/api/v3/plan/tts/bidirection']]) {
    const { requests, socket } = start(t, { doubaoModel: model, doubaoApiKey: key, doubaoClonedVoice: 'S_test' })
    assert.equal(requests[0].headers['X-Api-Resource-Id'], model)
    assert.equal(requests[0].url, 'wss://openspeech.bytedance.com' + path)
    assert.equal(decodeDoubaoFrame(socket.sent[0]).event, DoubaoEvent.StartConnection)
  }
})
