import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createServer } from 'node:http'
import { once } from 'node:events'
import test from 'node:test'
import WebSocket from 'ws'
import './support/host-fixtures.mjs'

const { BreezeBidiSession, breezeBidiEndpoint, splitUtf8Chunks } = await import('../src/host/breeze-bidi.ts')
const { registerSynthesisRoutes } = await import('../src/host/synthesis-routes.ts')
const { resolveTtsSettings } = await import('../src/utils/settings.ts')
const { BREEZE_TTS_2_6_MODEL, supportsDuplexTts, duplexMaxTextLength } = await import('../src/types/providers.ts')
const { TTS_DUPLEX_ROUTE, BREEZE_BIDI_MAX_TEXT_LENGTH, BREEZE_BIDI_MAX_CHUNK_UTF8_BYTES } = await import('../src/constants.ts')

class Socket extends EventEmitter {
  readyState = WebSocket.CONNECTING
  sent = []
  open() { this.readyState = WebSocket.OPEN; this.emit('open') }
  send(data, callback) { this.sent.push(typeof data === 'string' ? JSON.parse(data) : data); callback?.() }
  receive(frame) { this.emit('message', Buffer.from(JSON.stringify(frame)), false) }
  pcm(bytes) { this.emit('message', Buffer.from(bytes), true) }
  close() { this.readyState = WebSocket.CLOSED; this.emit('close') }
  terminate() { this.close() }
}

function start(t, patch = {}) {
  const settings = resolveTtsSettings({
    provider: 'breeze', breezeEnabled: true, breezeModel: BREEZE_TTS_2_6_MODEL, breezeApiKey: 'brz_test_key', ...patch,
  })
  const socket = new Socket()
  const controller = new AbortController()
  const audio = []
  const requests = []
  const session = new BreezeBidiSession({
    connect(headers, url) { requests.push({ headers, url }); return socket },
    onAudio(chunk) { audio.push(chunk) },
    signal: controller.signal,
    settings,
  })
  t.after(() => session.cancel())
  socket.open()
  return { session, socket, controller, audio, requests }
}

test('Breeze 2.6 bidi session negotiates session/turn lifecycle, aligns PCM samples, and closes cleanly', async t => {
  const { session, socket, requests, audio } = start(t, {
    breezeVoice: 'voc_a/b ?#', voiceRate: 1.3, breezeInstruction: ' 温暖清晰 ', requestTimeoutMs: 60_000,
  })
  const [{ headers, url }] = requests
  const parsed = new URL(url)
  assert.equal(parsed.origin + parsed.pathname, 'wss://api.breeze.blue/v1/text-to-speech/voc_a%2Fb%20%3F%23/stream-input-bidi')
  assert.equal(parsed.searchParams.get('model_id'), 'breeze-tts-2.6')
  assert.equal(parsed.searchParams.get('speed'), '1.3')
  assert.equal(parsed.searchParams.get('instructions'), '温暖清晰')
  assert.equal(parsed.searchParams.get('inactivity_timeout_seconds'), '60')
  assert.equal(headers['xi-api-key'], 'brz_test_key')

  assert.throws(() => session.append('too early'), { code: 'invalid-session-state' })
  socket.receive({ type: 'session.ready' })
  assert.equal(socket.sent.length, 1)
  assert.equal(socket.sent[0].type, 'turn.start')
  const turnId = socket.sent[0].turn_id
  assert.match(turnId, /^[a-f0-9-]{36}$/u)

  socket.receive({ type: 'turn.started', turn_id: turnId })
  await session.ready

  session.append('你好，')
  socket.receive({ type: 'audio.started', turn_id: turnId })
  socket.pcm([1, 2, 3])
  socket.receive({ type: 'response.word_timestamps', turn_id: turnId, word_timestamps: [] })
  socket.receive({ type: 'pong' })
  socket.receive({ type: 'audio.started', turn_id: 'other-turn' })
  session.append('[轻笑]世界。')

  const done = session.finish()
  assert.deepEqual(socket.sent.slice(1), [
    { type: 'text.append', turn_id: turnId, text: '你好，' },
    { type: 'text.append', turn_id: turnId, text: '[轻笑]世界。' },
    { type: 'turn.end', turn_id: turnId },
  ])

  socket.pcm([4, 5, 6])
  socket.receive({ type: 'usage.committed', turn_id: turnId })
  socket.receive({ type: 'turn.done', turn_id: turnId })
  await done
  assert.deepEqual(socket.sent.at(-1), { type: 'session.close' })
  assert.equal(socket.readyState, WebSocket.CLOSED)
  assert.deepEqual(audio.map(b => [...b]), [[1, 2], [3, 4, 5, 6]])
})

test('Breeze 2.6 splits large text.append payloads within 2048 UTF-8 bytes and enforces the 2000-character turn limit', async t => {
  const { session, socket } = start(t)
  socket.receive({ type: 'session.ready' })
  const turnId = socket.sent[0].turn_id
  socket.receive({ type: 'turn.started', turn_id: turnId })
  await session.ready

  const longChinese = '你'.repeat(1000)
  session.append(longChinese)
  const appends = socket.sent.filter(frame => frame.type === 'text.append')
  assert.equal(appends.length, 2)
  for (const frame of appends) {
    assert.ok(Buffer.byteLength(frame.text, 'utf8') <= BREEZE_BIDI_MAX_CHUNK_UTF8_BYTES)
  }
  assert.equal(appends.map(frame => frame.text).join(''), longChinese)

  // Emoji surrogate pairs are never split across UTF-8 chunk boundaries.
  const emojiChunks = splitUtf8Chunks('😀'.repeat(600), 2048)
  assert.equal(emojiChunks.join(''), '😀'.repeat(600))
  assert.ok(emojiChunks.every(chunk => Buffer.byteLength(chunk, 'utf8') <= 2048))

  // A turn exceeding 2000 characters fails cleanly with text-too-long.
  assert.throws(() => session.append('好'.repeat(1001)), { code: 'text-too-long' })
  await assert.rejects(session.done, { code: 'text-too-long' })
  assert.equal(duplexMaxTextLength('breeze', 12_000), BREEZE_BIDI_MAX_TEXT_LENGTH)
  assert.equal(duplexMaxTextLength('breeze', 500), 500)
})

test('Breeze 2.6 endpoint rejects path-traversal voice IDs and caps long instructions to 1000 code points', () => {
  for (const badVoice of ['', '   ', '.', '..']) {
    const settings = resolveTtsSettings({ provider: 'breeze', breezeModel: BREEZE_TTS_2_6_MODEL, breezeVoice: badVoice })
    assert.throws(() => breezeBidiEndpoint(settings), { code: 'voice-unavailable' })
  }
  const longInstruction = '😀'.repeat(1200)
  const url = new URL(breezeBidiEndpoint(resolveTtsSettings({
    provider: 'breeze', breezeModel: BREEZE_TTS_2_6_MODEL, breezeVoice: 'voc_ok', breezeInstruction: longInstruction,
  })))
  assert.equal(Array.from(url.searchParams.get('instructions')).length, 1000)
})

test('Breeze 2.6 sends keepalive pings, handles abort with turn.cancel, and times out cleanly', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })

  const active = start(t, { requestTimeoutMs: 40_000 })
  active.socket.receive({ type: 'session.ready' })
  const turnId = active.socket.sent[0].turn_id
  active.socket.receive({ type: 'turn.started', turn_id: turnId })
  await active.session.ready
  t.mock.timers.tick(15_000)
  assert.deepEqual(active.socket.sent.at(-1), { type: 'ping' })

  active.session.append('你好')
  const pending = active.session.finish()
  active.controller.abort()
  await assert.rejects(pending, { code: 'tts-canceled' })
  assert.deepEqual(active.socket.sent.slice(-2), [
    { type: 'turn.cancel', turn_id: turnId },
    { type: 'session.close' },
  ])
  active.socket.pcm([1, 2])
  assert.deepEqual(active.audio, [])

  const timedOut = start(t, { requestTimeoutMs: 5000 })
  const ready = assert.rejects(timedOut.session.ready, { code: 'tts-timeout' })
  t.mock.timers.tick(5000)
  await ready
  assert.equal(timedOut.socket.readyState, WebSocket.CLOSED)
})

test('Breeze 2.6 maps handshake and runtime protocol errors accurately', async t => {
  // HTTP 400 MODEL_NOT_SUPPORTED maps to resource-unavailable.
  const unsupported = start(t)
  const response = new EventEmitter()
  response.statusCode = 400
  response.resume = () => {}
  unsupported.socket.emit('unexpected-response', {}, response)
  response.emit('data', Buffer.from(JSON.stringify({ ok: false, code: 'MODEL_NOT_SUPPORTED', detail: 'Model unavailable' })))
  response.emit('end')
  await assert.rejects(unsupported.session.ready, { code: 'resource-unavailable', upstreamCode: 'MODEL_NOT_SUPPORTED' })

  // HTTP 401 maps to api-key-rejected.
  const unauthorized = start(t)
  unauthorized.socket.emit('unexpected-response', {}, { statusCode: 401, resume() {} })
  await assert.rejects(unauthorized.session.ready, { code: 'api-key-rejected' })

  // Runtime JSON errors & framing checks.
  for (const [emit, expected] of [
    [s => s.receive({ type: 'error', code: 'CAPACITY_EXCEEDED', message: 'Busy' }), { code: 'rate-limited', upstreamCode: 'CAPACITY_EXCEEDED' }],
    [s => s.receive({ type: 'error', code: 'BILLING_INSUFFICIENT_CREDITS', message: 'No credits' }), { code: 'quota-exceeded', upstreamCode: 'BILLING_INSUFFICIENT_CREDITS' }],
    [s => s.receive({ type: 'error', code: 'IDLE_TIMEOUT', message: 'Idle' }), { code: 'tts-timeout', upstreamCode: 'IDLE_TIMEOUT' }],
    [s => s.receive({ type: 'turn.done', turn_id: s.sent[0].turn_id }), { code: 'stream-audio-empty' }],
    [s => { s.pcm([1]); s.receive({ type: 'turn.done', turn_id: s.sent[0].turn_id }) }, { code: 'invalid-pcm-sample' }],
    [s => s.receive({ type: 'session.ready' }), { code: 'breeze-unexpected-event' }],
    [s => s.close(), { code: 'breeze-connection-closed' }],
  ]) {
    const { socket, session } = start(t)
    socket.receive({ type: 'session.ready' })
    const turnId = socket.sent[0].turn_id
    socket.receive({ type: 'turn.started', turn_id: turnId })
    await session.ready
    session.append('Hello')
    const result = session.finish()
    emit(socket)
    await assert.rejects(result, expected)
  }
})

test('duplex synthesis route connects Breeze 2.6 and rejects Breeze 2.0 models', async t => {
  assert.equal(supportsDuplexTts('breeze', BREEZE_TTS_2_6_MODEL), true)
  assert.equal(supportsDuplexTts('breeze', 'breeze-tts-2'), false)
  assert.equal(supportsDuplexTts('breeze', 'breeze-tts-2-multilingual'), false)

  const settings = resolveTtsSettings({
    provider: 'breeze', breezeEnabled: true, breezeModel: BREEZE_TTS_2_6_MODEL, breezeApiKey: 'brz_route_key',
  })
  const upgrades = new Map()
  const disposers = []
  let upstreamSocket
  let turnEnded = Promise.withResolvers()
  registerSynthesisRoutes({
    get() {},
    effect: setup => disposers.push(setup()),
    webServer: {
      register() { return () => {} },
      registerUpgrade(route) { upgrades.set(route.path, route); return () => upgrades.delete(route.path) },
    },
  }, () => settings, {
    connectBreeze() {
      upstreamSocket = new Socket()
      const origSend = upstreamSocket.send.bind(upstreamSocket)
      upstreamSocket.send = (data, callback) => {
        origSend(data, callback)
        if (upstreamSocket.sent.at(-1)?.type === 'turn.end') turnEnded.resolve()
      }
      queueMicrotask(() => {
        upstreamSocket.open()
        upstreamSocket.receive({ type: 'session.ready' })
        const turnId = upstreamSocket.sent[0].turn_id
        upstreamSocket.receive({ type: 'turn.started', turn_id: turnId })
      })
      return upstreamSocket
    },
  })

  const server = createServer()
  server.on('upgrade', (req, socket, head) => { upgrades.get(req.url.split('?')[0])?.handler(req, socket, head) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  const wsUrl = `ws://127.0.0.1:${server.address().port}${TTS_DUPLEX_ROUTE}`
  t.after(async () => {
    for (const dispose of disposers.reverse()) dispose()
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
  })

  // Breeze 2.0 must be rejected by the duplex route.
  const rejected = new WebSocket(wsUrl, { headers: { origin } })
  await once(rejected, 'open')
  rejected.send(JSON.stringify({ type: 'start', selection: { provider: 'breeze', model: 'breeze-tts-2', voice: 'voc_rh6e8hdbraz6' } }))
  const [errorPayload] = await once(rejected, 'message')
  assert.equal(JSON.parse(errorPayload.toString()).error, 'streaming-model-unsupported')

  // Breeze 2.6 completes a full duplex turn through the host upgrade route.
  const client = new WebSocket(wsUrl, { headers: { origin } })
  await once(client, 'open')
  client.send(JSON.stringify({ type: 'start', selection: { provider: 'breeze', model: BREEZE_TTS_2_6_MODEL, voice: 'voc_rh6e8hdbraz6', voiceRate: 1.1 } }))
  const [readyPayload] = await once(client, 'message')
  assert.deepEqual(JSON.parse(readyPayload.toString()), { type: 'ready', format: 'pcm', sampleFormat: 's16le', sampleRate: 24000, channels: 1 })

  const chunks = []
  const donePromise = new Promise((resolve, reject) => {
    client.on('message', (data, binary) => {
      if (binary) { chunks.push(Buffer.from(data)); return }
      const msg = JSON.parse(data.toString())
      if (msg.type === 'done') resolve()
      else if (msg.type === 'error') reject(new Error(msg.error))
    })
  })
  client.send(JSON.stringify({ type: 'text', text: '[轻笑]你好世界。' }))
  client.send(JSON.stringify({ type: 'finish' }))
  await turnEnded.promise
  const turnId = upstreamSocket.sent[0].turn_id
  assert.deepEqual(upstreamSocket.sent.slice(1), [
    { type: 'text.append', turn_id: turnId, text: '[轻笑]你好世界.' },
    { type: 'turn.end', turn_id: turnId },
  ])
  upstreamSocket.pcm([10, 20, 30, 40])
  upstreamSocket.receive({ type: 'turn.done', turn_id: turnId })
  await donePromise
  assert.deepEqual(Buffer.concat(chunks), Buffer.from([10, 20, 30, 40]))
})
