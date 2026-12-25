import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { serveRoutes, jsonHeaders } from './support/host-fixtures.mjs'

const { VoiceGate } = await import('../src/client/call/voice-gate.ts')
const { CallSession } = await import('../src/client/call/call-session.ts')
const { faceTransitionDuration, pickWhaleFace } = await import('../src/client/call/whale-face.ts')
const { AutomaticReading } = await import('../src/client/conversation/automatic-reading.ts')
const { PlaybackController } = await import('../src/client/playback/playback-controller.ts')
const { createCallModelDirectoryHandler, registerCallRoutes } = await import('../src/host/call-recognition.ts')
const { buildStoreZip } = await import('../src/host/qqbot-meme-zip.ts')
const { CALL_ASR_ROUTE, CALL_LIVE2D_DIRECTORY_ROUTE, CALL_LIVE2D_MODEL_ROUTE, CALL_LIVE2D_MODELS_ROUTE, CALL_WHALE_ROUTE } = await import('../src/constants.ts')
const { CallTurns, matchesPlayback } = await import('../src/client/call/call-turns.ts')
const { CALL_PAUSE_MS, DEFAULT_CALL_SETTINGS } = await import('../src/types/voice-call.ts')
const whale = new URL('../assets/ui/call-whale.webp', import.meta.url)
const live2d = new URL('../assets/live2d/kujira.livliv', import.meta.url)

const frame = value => new Int16Array(320).fill(value)
test('saving a director draft preserves newer in-call preferences and inherits the default when switched off', async () => {
  const { resolveTtsSettings } = await import('../src/utils/settings.ts')
  const { editDraft, EMPTY_DRAFT } = await import('../src/client/settings/draft.ts')
  const { saveSettingsDraft } = await import('../src/client/settings/save-settings.ts')
  const base = resolveTtsSettings(undefined)
  assert.equal(base.voiceCallEnabled, false)
  assert.equal(base.voiceCallCompanion, false)
  assert.equal(resolveTtsSettings({ voiceCallCompanion: true }).voiceCallEnabled, false)
  const preferences = { voiceCallPause: 'longPause', voiceCallSensitivity: 'high', voiceCallSmartPause: false, voiceCallBargeIn: false }
  for (const enabled of [true, false]) {
    const value = { ...base, voiceCallEnabled: !enabled }
    const draft = editDraft(EMPTY_DRAFT, { voiceCallEnabled: enabled }, 'set', {
      accepted: field => value[field], overridden: field => field === 'voiceCallEnabled' && !enabled,
    })
    const user = enabled ? preferences : { ...preferences, voiceCallEnabled: true }
    const writes = []
    const scope = {
      getSnapshot: () => ({ value: { ...value, ...preferences }, base, user, revision: 2 }),
      mutate: async (ops, revision) => { writes.push({ ops, revision }); return true },
    }
    await saveSettingsDraft(scope, { ...value, ...draft.values }, draft.changes, draft.keys, false, draft.openApiToken)
    const path = ['voiceCallEnabled']
    assert.deepEqual(writes, [{ ops: [enabled ? { op: 'set', path, value: true } : { op: 'unset', path }], revision: 2 }])
  }
})

test('the workbench saves incoming-call and input switches in one draft', async () => {
  const { resolveTtsSettings } = await import('../src/utils/settings.ts')
  const { editDraft, EMPTY_DRAFT } = await import('../src/client/settings/draft.ts')
  const { saveSettingsDraft } = await import('../src/client/settings/save-settings.ts')
  const base = resolveTtsSettings(undefined)
  const changes = {
    voiceCallIncoming: false,
    voiceCallCompanion: true,
    voiceCallSmartPause: false,
    voiceCallShowHoldButton: true,
    voiceCallKeepOnSwitch: true,
  }
  const draft = editDraft(EMPTY_DRAFT, changes, 'set', { accepted: field => base[field], overridden: () => false })
  const writes = []
  const scope = {
    getSnapshot: () => ({ value: base, base, user: {}, revision: 1 }),
    mutate: async ops => { writes.push(...ops); return true },
  }
  await saveSettingsDraft(scope, { ...base, ...draft.values }, draft.changes, draft.keys)
  assert.ok(writes.every(op => op.op === 'set'))
  assert.deepEqual(Object.fromEntries(writes.map(op => [op.path[0], op.value])), changes)
})

test('call ringtones use seamless uisfx loop cues and stop cleanly on switch or hangup', async t => {
  const { CALL_TONES, DEFAULT_CALL_PREFERENCES } = await import('../src/types/voice-call.ts')
  const { getCue, getPlaybackMode } = await import('../src/client/sound-effects/runtime.js')
  const { createSoundEffectsController } = await import('../src/client/sound-effects/index.ts')
  assert.equal(DEFAULT_CALL_PREFERENCES.voiceCallRingtone, 'connecting')
  for (const tone of CALL_TONES) {
    assert.equal(getPlaybackMode(tone), 'loop', `${tone} must be a loop cue`)
    assert.equal(getCue(tone).loop, true)
  }
  const sources = []
  class FakeGain {
    gain = { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} }
    connect() {}
    disconnect() {}
  }
  class FakeAudioContext {
    sampleRate = 24000
    currentTime = 0
    state = 'running'
    destination = {}
    createGain() { return new FakeGain() }
    createBuffer(channels, length) {
      const data = Array.from({ length: channels }, () => new Float32Array(length))
      return { getChannelData: i => data[i] }
    }
    createBufferSource() {
      const listeners = new Map()
      const node = {
        buffer: null,
        loop: false,
        playbackRate: { value: 1 },
        started: false,
        stopped: false,
        connect() {},
        disconnect() {},
        addEventListener(type, fn) { listeners.set(type, fn) },
        start() { this.started = true },
        stop() { this.stopped = true; listeners.get('ended')?.() },
      }
      sources.push(node)
      return node
    }
    async close() { this.state = 'closed' }
  }
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { AudioContext: FakeAudioContext } })
  t.after(() => prevWindow ? Object.defineProperty(globalThis, 'window', prevWindow) : Reflect.deleteProperty(globalThis, 'window'))
  const controller = createSoundEffectsController()
  t.after(() => controller.dispose())
  const stopFirst = controller.playRingtone('connecting')
  assert.equal(sources.length, 1)
  assert.equal(sources[0].started, true)
  assert.equal(sources[0].loop, true)
  const stopSecond = controller.playRingtone('loading')
  assert.equal(sources.length, 2)
  assert.equal(sources[0].stopped, true)
  assert.equal(sources[1].started, true)
  assert.equal(sources[1].loop, true)
  stopFirst()
  assert.equal(sources[1].stopped, false)
  stopSecond()
  assert.equal(sources[1].stopped, true)
})

test('the saved host toggle controls call routes without remounting on preference updates', () => {
  const routes = new Map()
  let enabled = false
  let update, dispose
  registerCallRoutes({
    effect(install) { dispose = install() },
    webServer: { register(route) {
      assert.ok(!routes.has(route.path))
      routes.set(route.path, route)
      return () => routes.delete(route.path)
    } },
  }, () => enabled, fn => { update = fn; return () => { update = null } }, whale)
  const preview = routes.get(CALL_LIVE2D_MODELS_ROUTE)
  assert.ok(preview)
  assert.equal(routes.has(CALL_ASR_ROUTE), false)
  enabled = true
  update()
  assert.deepEqual(new Set(routes.keys()), new Set([CALL_ASR_ROUTE, CALL_WHALE_ROUTE, CALL_LIVE2D_MODEL_ROUTE, CALL_LIVE2D_MODELS_ROUTE, CALL_LIVE2D_DIRECTORY_ROUTE]))
  assert.equal(routes.get(CALL_LIVE2D_DIRECTORY_ROUTE).auth, 'required')
  const asr = routes.get(CALL_ASR_ROUTE)
  update()
  assert.equal(routes.get(CALL_ASR_ROUTE), asr)
  enabled = false
  update()
  assert.equal(routes.has(CALL_ASR_ROUTE), false)
  assert.equal(routes.size, 4)
  assert.equal(routes.get(CALL_LIVE2D_MODELS_ROUTE), preview)
  enabled = true
  update()
  assert.equal(routes.size, 5)
  dispose()
  assert.equal(routes.size, 0)
  assert.equal(update, null)
})

test('disabling calls aborts an in-flight recognizer without affecting the host recognition service', async t => {
  let enabled = true
  let notify
  const started = Promise.withResolvers()
  const host = {
    snapshot: () => ({ selection: { providerId: 'demo' }, providers: [{ id: 'demo', preparation: { phase: 'ready' } }] }),
    resolve: input => input,
    transcribe(_, signal) { started.resolve(signal); return new Promise(() => {}) },
  }
  const url = await serveRoutes(t, null, ctx => registerCallRoutes({ ...ctx, get: () => host }, () => enabled,
    update => { notify = update; return () => {} }, whale))
  const response = await fetch(url + CALL_WHALE_ROUTE)
  assert.equal(response.headers.get('content-type'), 'image/webp')
  assert.ok((await response.arrayBuffer()).byteLength > 0)
  const request = fetch(url + CALL_ASR_ROUTE, { method: 'POST', body: frame(1234), headers: { ...jsonHeaders, 'content-type': 'application/octet-stream' } })
  const signal = await started.promise
  enabled = false
  notify()
  assert.ok(signal.aborted)
  assert.equal((await request).status, 504)
  enabled = true
  notify()
  assert.equal((await fetch(url + CALL_ASR_ROUTE)).status, 200)
})

// Reproduce the two decaying sine notes of dsh-completion-notifier 0.1.0
// through the same 16 kHz, 20 ms frames delivered by the microphone worklet.
function completionChime(offset = 0, gain = 1) {
  const note = (t, hz) => {
    if (t < 0 || t >= .65) return 0
    const envelope = .28 * (.0001 / .28) ** (t < .02 ? 1 - t / .02 : (t - .02) / .58)
    return envelope * Math.sin(2 * Math.PI * hz * t)
  }
  return Array.from({ length: 42 }, (_, index) => Int16Array.from({ length: 320 }, (_, i) => {
    const t = (index * 320 + i - offset) / 16000
    return 32767 * gain * (note(t, 880) + note(t - .14, 1174.66))
  }))
}

test('completion chimes never interrupt a reply or send phantom speech to recognition', async t => {
  const { call, port, setRunning, requests, prompts, views, interrupts, speak, automaticReading } = mockCall(t)
  await call.start()
  await speak('开始')
  call.configure({ ...DEFAULT_CALL_SETTINGS, voiceCallSensitivity: 'low' })
  const before = interrupts()
  for (const running of [true, false]) {
    setRunning(running)
    for (const data of completionChime(93)) port.onmessage({ data })
    for (let i = 0; i < 45; i++) port.onmessage({ data: frame(0) })
    assert.equal(interrupts(), before)
    assert.equal(requests.length, 1)
    assert.equal(prompts.length, 1)
    assert.equal(views.at(-1).phase, 'idle')
    assert.equal(automaticReading.allowsReply('a', 1, 0), true)
  }
  await speak('好')
  assert.equal(prompts.at(-1).content[0].text, '好')
})

test('chime suppression tolerates noise and does not impose a deaf period on real speech', () => {
  for (const sensitivity of ['veryLow', 'low', 'medium', 'high']) {
    for (const playing of [true, false]) {
      const gate = new VoiceGate()
      gate.configure({ ...DEFAULT_CALL_SETTINGS, voiceCallSensitivity: sensitivity })
      for (const [i, data] of completionChime(241, 1.8).entries()) {
        const noisy = data.map((value, j) => value + 100 * Math.sin((i * 320 + j) * 2.23))
        assert.equal(gate.push(noisy, playing), undefined)
      }
      assert.equal(gate.speaking, false)
    }
  }
  const gate = new VoiceGate()
  const events = []
  for (const [i, data] of completionChime(31).entries()) {
    // A voiced vowel with several harmonics starts during the second note.
    const mixed = data.map((value, j) => {
      const phase = 2 * Math.PI * 185 * (i * 320 + j) / 16000
      return i < 9 || i >= 23 ? value : value + 6000 * Math.sin(phase) + 3200 * Math.sin(3 * phase) + 1800 * Math.sin(4 * phase)
    })
    const event = gate.push(mixed, true)
    if (event) events.push([i, event])
  }
  assert.equal(events.length, 1)
  assert.equal(events[0][1], 'start')
  assert.ok(events[0][0] >= 9 && events[0][0] < 23)
})

test('each pause preference ends a turn at its advertised delay', () => {
  for (const delay of Object.values(CALL_PAUSE_MS)) {
    const gate = new VoiceGate(delay)
    for (let i = 0; i < 12; i++) gate.push(frame(3000), false)
    for (let ms = 20; ms < delay; ms += 20) assert.equal(gate.push(frame(0), false), undefined)
    assert.ok(gate.push(frame(0), false) instanceof ArrayBuffer)
  }
})

test('voice onset rejects taps and weak playback leakage, keeps pre-roll and joins short pauses', () => {
  const gate = new VoiceGate()
  const events = []
  const feed = (value, n, playing = false) => {
    for (let i = 0; i < n; i++) {
      const event = gate.push(frame(value), playing)
      if (event) events.push(event)
    }
  }
  feed(0, 80)
  feed(8000, 3)
  feed(0, 50)
  feed(700, 80, true)
  feed(3000, 8, true)
  assert.deepEqual(events, [])
  feed(3000, 1, true)
  feed(0, 26)
  feed(3000, 10)
  feed(0, 39)
  assert.deepEqual(events, ['start'])
  feed(0, 1)
  assert.equal(events.length, 2)
  const pcm = new Int16Array(events[1])
  assert.equal(pcm[0], 700)
  assert.equal(pcm.filter(sample => sample === 3000).length, 19 * 320)
  feed(3000, 1500)
  assert.ok(events.at(-1).chunk instanceof ArrayBuffer)
  assert.ok(events.at(-1).chunk.byteLength <= 960000)
  feed(0, 40)
  assert.ok(events.at(-1) instanceof ArrayBuffer)
})

test('call route enforces origin, readiness and PCM bounds before handing a WAV to the host', async t => {
  let ready = false
  const recordings = []
  const host = {
    snapshot: () => ({ selection: { providerId: 'demo' }, providers: ready ? [{ id: 'demo', preparation: { phase: 'ready' } }] : [] }),
    resolve: input => input,
    async transcribe({ audio }) { recordings.push(audio); return { text: '  听到了  ' } },
  }
  const baseUrl = await serveRoutes(t, null, ctx => registerCallRoutes({ ...ctx, get: () => host }, () => true, () => () => {}, whale, live2d))
  const url = baseUrl + CALL_ASR_ROUTE
  const modelRes = await fetch(baseUrl + CALL_LIVE2D_MODEL_ROUTE)
  assert.equal(modelRes.status, 200)
  const modelBytes = new Uint8Array(await modelRes.arrayBuffer())
  assert.equal(modelBytes[0], 0x50)
  assert.equal(modelBytes[1], 0x4b)
  const post = (body, headers) => fetch(url, { method: 'POST', body, headers: { ...jsonHeaders, 'content-type': 'application/octet-stream', ...headers } })
  assert.equal((await fetch(url)).status, 503)
  ready = true
  assert.deepEqual(await (await fetch(url)).json(), { ready: true })
  assert.equal((await post(frame(1), { origin: 'https://example.com' })).status, 403)
  assert.equal((await post(frame(1), { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await post(new Uint8Array(13))).status, 400)
  assert.equal((await post(new Uint8Array(960002))).status, 413)
  assert.deepEqual(await (await post(frame(1234))).json(), { text: '听到了' })
  assert.equal(recordings.length, 1)
  assert.equal(recordings[0].readUInt32LE(24), 16000)
  assert.equal(recordings[0].readInt16LE(44), 1234)
})

test('manual Live2D model is detected and reloaded without restarting', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-call-model-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = join(root, 'livliv')
  await mkdir(dir)
  await writeFile(join(root, 'outside.livliv'), 'ignored outside the model directory')
  const path = join(dir, 'kujira.livliv')
  const base = await serveRoutes(t, null, ctx => registerCallRoutes(ctx, () => true, () => () => {}, whale, pathToFileURL(path)))
  const url = base + CALL_LIVE2D_MODEL_ROUTE
  const listUrl = base + CALL_LIVE2D_MODELS_ROUTE
  const head = () => fetch(url, { method: 'HEAD' })
  assert.deepEqual(await (await fetch(listUrl)).json(), { directory: dir, models: [] })
  const missing = await head()
  assert.equal(missing.status, 404)
  assert.equal(decodeURIComponent(missing.headers.get('x-dsh-model-directory')), dir)
  await writeFile(path, 'invalid model')
  assert.equal((await head()).status, 422)
  assert.equal((await fetch(url)).status, 422)
  const model = await readFile(live2d)
  await writeFile(path, model)
  const ready = await head()
  assert.equal(ready.status, 200)
  assert.equal(ready.headers.get('cache-control'), 'no-store')
  assert.equal(Number(ready.headers.get('content-length')), model.length)
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), model)
  // A different ZIP package larger than the old 2 MiB limit is accepted and streamed.
  const custom = buildStoreZip([{ name: 'model.json', data: '{}' }, { name: 'textures/image.webp', data: Buffer.alloc(2 * 1024 * 1024) }])
  const otherName = '鲸鱼 #1.LIVLIV'
  await writeFile(join(dir, otherName), custom)
  await writeFile(join(dir, 'notes.txt'), 'ignored')
  await mkdir(join(dir, 'folder.livliv'))
  assert.deepEqual(await (await fetch(listUrl)).json(), { directory: dir, models: ['kujira.livliv', otherName] })
  const otherUrl = url + '?' + new URLSearchParams({ name: otherName })
  assert.deepEqual(Buffer.from(await (await fetch(otherUrl)).arrayBuffer()), custom)
  assert.equal((await fetch(url + '?' + new URLSearchParams({ name: '../notes.txt' }))).status, 400)
  assert.equal((await fetch(url + '?' + new URLSearchParams({ name: 'missing.livliv' }))).status, 404)
  assert.equal((await fetch(url + '?name=kujira.livliv&name=other.livliv')).status, 400)
  await writeFile(path, custom)
  assert.equal((await head()).status, 200)
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), custom)
  const withComment = Buffer.concat([custom, Buffer.from([0x50, 0x4b, 0x05, 0x06])])
  withComment.writeUInt16LE(4, custom.length - 2)
  await writeFile(path, withComment)
  assert.equal((await head()).status, 200)
  await writeFile(path, custom.subarray(0, custom.length - 10))
  assert.equal((await head()).status, 422)
  await writeFile(path, 'replacement')
  assert.equal((await head()).status, 422)
  await rm(path)
  assert.equal((await head()).status, 200)
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), custom)
  await rm(join(dir, otherName))
  assert.equal((await head()).status, 404)
  assert.equal((await fetch(url, { headers: { origin: 'https://example.com' } })).status, 403)
})

test('the default Live2D route scans the livliv subdirectory', async t => {
  const base = await serveRoutes(t, null, ctx => registerCallRoutes(ctx, () => true, () => () => {}, whale))
  const response = await fetch(base + CALL_LIVE2D_MODELS_ROUTE)
  assert.equal(response.status, 200)
  assert.equal((await response.json()).directory, join(homedir(), '.dsh-xiaomi-tts', 'livliv'))
})

test('opening the model directory is owner-only and creates only the fixed directory', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-call-open-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const directory = join(root, 'model directory')
  const opened = []
  let principal = 'owner'
  let fail = false
  const handler = createCallModelDirectoryHandler({ directory, prepare: async () => {}, launch: async path => { if (fail) throw new Error('no desktop'); opened.push(path) } })
  const server = createServer((req, res) => void handler(req, res, { principal: { kind: principal } }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }))
  const url = `http://127.0.0.1:${server.address().port}/`
  assert.equal((await fetch(url)).status, 405)
  principal = 'guest'
  assert.equal((await fetch(url, { method: 'POST', headers: jsonHeaders })).status, 403)
  principal = 'owner'
  assert.equal((await fetch(url, { method: 'POST', headers: { ...jsonHeaders, origin: 'https://example.com' } })).status, 403)
  assert.equal(opened.length, 0)
  assert.equal((await fetch(url, { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ path: root }) })).status, 200)
  assert.equal((await stat(directory)).isDirectory(), true)
  assert.deepEqual(opened, [directory])
  fail = true
  assert.equal((await fetch(url, { method: 'POST', headers: jsonHeaders })).status, 500)
})

function mockCall(t, incoming, extra = {}) {
  const track = { getSettings: () => ({ deviceId: 'default' }), enabled: true, stop() { this.stopped = true }, addEventListener() {} }
  const port = { close() { this.closed = true } }
  const requests = []
  const prompts = []
  const views = []
  let interrupted = 0
  let steered = 0
  let cancelled = 0
  let caption = { sessionId: null }
  let focused = true
  let running = false
  let removed = false
  let allowed = true
  let onSwitch
  const sessionListeners = new Set()
  const notifySession = () => { for (const listener of sessionListeners) listener() }
  const automaticReading = new AutomaticReading()
  const globals = {
    AudioWorkletNode: class { port = port; disconnect() {} },
    AudioContext: class {
      audioWorklet = { async addModule() {} }
      async resume() {}
      async close() {}
      createMediaStreamSource() { return { connect() {} } }
    },
    window: new EventTarget(),
    navigator: { mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }) } },
    fetch: async (_, options) => {
      if (!options.body) return Response.json({ ready: true })
      const response = Promise.withResolvers()
      requests.push({ ...response, signal: options.signal })
      return response.promise
    },
  }
  for (const [name, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => descriptor ? Object.defineProperty(globalThis, name, descriptor) : Reflect.deleteProperty(globalThis, name))
  }
  const binding = { session: {
    getSnapshot: () => ({ openState: 'open', running, removed }),
    subscribe(listener) { sessionListeners.add(listener); return () => sessionListeners.delete(listener) },
    async cancel() { cancelled++; running = false; notifySession(); return { ok: true } },
    async prompt(content, mode, signal, id) {
      prompts.push({ content, mode, ...(id ? { id } : {}) }); running = true; notifySession()
      return extra.submit ? extra.submit(id, signal) : { ok: true }
    },
    ...(extra.submit ? { beginSubmission: () => ({ requestId: 'call-test-request', abandon() {} }) } : {}),
  } }
  const call = new CallSession({
    incoming,
    keepOnSwitch: extra.keepOnSwitch,
    ready: extra.ready,
    appendDraft: extra.appendDraft,
    checkSubmission: extra.checkSubmission,
    canPrompt: () => allowed,
    sessions: { binding: () => binding, retainInfo: () => ({
      subscribe(listener) { onSwitch = listener; return () => {} },
      getSnapshot: () => ({ retainedBy: { mainView: focused ? 1 : 0 } }),
    }) },
    sessionId: 'a', observedTurns: { getSnapshot: () => ({ sessionId: 'a', turn: running ? 1 : null }) }, automaticReading, stopAllPlayback: () => interrupted++, onSteer: () => steered++,
    captions: { getSnapshot: () => caption },
    playback: { getSnapshot: () => ({ status: running ? 'playing' : 'idle' }) },
    audioFocus: { canPlay: () => true, subscribe: () => () => {}, claim() {} },
  }, state => views.push(state))
  const say = () => { for (let i = 0; i < 60; i++) port.onmessage({ data: frame(i < 20 ? 5000 : 0) }) }
  t.after(() => call.close())
  async function speak(text) {
    const index = requests.length
    say()
    assert.equal(requests.length, index + 1)
    requests[index].resolve(Response.json({ text }))
    await tick()
  }
  return {
    call, say, speak, cancelled: () => cancelled, steered: () => steered,
    setRunning(value) { running = value; notifySession() },
    setRemoved(value) { removed = value; notifySession() },
    setAllowed(value) { allowed = value; call.syncCanPrompt(value) },
    setCaption(text) { caption = { sessionId: 'a', text, paused: false } },
    track, port, prompts, requests, views, automaticReading, interrupts: () => interrupted,
    switchAway() { focused = false; onSwitch() },
    switchBack() { focused = true; onSwitch() },
  }
}

test('microphone cycles through awake open, awake muted, resting, and awake open without losing drafts', async t => {
  const { call, track, views } = mockCall(t)
  await call.start()
  call.hold()
  assert.equal(call.beginDraftEdit(), true)
  call.updateDraft('keep my draft')
  call.endDraftEdit()
  for (const [muted, resting, enabled] of [[true, false, false], [true, true, false], [false, false, true]]) {
    call.cycleMicrophone()
    assert.equal(views.at(-1).muted, muted)
    assert.equal(views.at(-1).resting, resting)
    assert.equal(track.enabled, enabled)
    assert.equal(views.at(-1).transcript, 'keep my draft')
  }
})

test('muting and resting do not strand or duplicate a recognized wait-for-reply turn', async t => {
  const { call, setRunning, speak, say, requests, prompts, views, track } = mockCall(t)
  await call.start()
  setRunning(true)
  await speak('已识别的内容')
  say()
  call.cycleMicrophone()
  assert.equal(views.at(-1).transcript, '已识别的内容')
  assert.equal(requests[1].signal.aborted, true)
  requests[1].resolve(Response.json({ text: '关麦后才到的结果' }))
  await tick()
  assert.deepEqual(prompts, [])
  call.cycleMicrophone()
  setRunning(false)
  await tick()
  assert.deepEqual(prompts, [{ content: [{ type: 'text', text: '已识别的内容' }], mode: 'queue' }])
  assert.equal(track.enabled, false)
  assert.equal(views.at(-1).resting, true)
  assert.equal(views.at(-1).transcript, '')
  call.cycleMicrophone()
  setRunning(false)
  await tick()
  assert.equal(prompts.length, 1)
})

test('switching away does not send a queued turn to a background session', async t => {
  const { call, setRunning, speak, prompts, views, switchAway, switchBack } = mockCall(t, undefined, { keepOnSwitch: true })
  await call.start()
  setRunning(true)
  await speak('等会儿发送')
  switchAway()
  call.setDetached(true)
  setRunning(false)
  await tick()
  assert.deepEqual(prompts, [])
  assert.equal(views.at(-1).transcript, '等会儿发送')
  switchBack()
  call.setDetached(false)
  call.mute(false)
  await tick()
  assert.deepEqual(prompts.map(p => p.content[0].text), ['等会儿发送'])
})

test('automatic mute and session switches never activate rest and a closed call cannot cycle', async t => {
  const { call, views, switchAway, switchBack } = mockCall(t, undefined, { keepOnSwitch: true })
  await call.start()
  call.mute(true)
  assert.equal(views.at(-1).resting, false)
  call.cycleMicrophone()
  assert.equal(views.at(-1).resting, true)
  switchAway()
  call.setDetached(true)
  assert.equal(views.at(-1).muted, true)
  assert.equal(views.at(-1).resting, false)
  switchBack()
  call.setDetached(false)
  call.mute(false)
  assert.equal(views.at(-1).resting, false)
  call.close()
  const count = views.length
  call.cycleMicrophone()
  assert.equal(views.length, count)
})

test('incoming calls greet only after the microphone and Host are ready and end exactly once', async t => {
  const events = []
  const ready = Promise.withResolvers()
  const { call, track, prompts, views } = mockCall(t, {
    connected: () => { events.push('connecting'); return ready.promise },
    greet: () => events.push('greet'),
    end: () => events.push('end'),
  })
  const started = call.start()
  await tick()
  assert.deepEqual(events, ['connecting'])
  assert.equal(views.at(-1).since, 0)
  ready.resolve()
  await started
  assert.deepEqual(events, ['connecting', 'greet'])
  assert.ok(views.at(-1).since)
  assert.equal(prompts.length, 0)
  call.close()
  call.close()
  assert.deepEqual(events, ['connecting', 'greet', 'end'])
  assert.ok(track.stopped)
})

test('an expired invitation releases the mic and never plays the greeting', async t => {
  let ended = false
  const { call, track, views } = mockCall(t, {
    connected: async () => { throw new Error('expired') },
    greet: () => assert.fail('unexpected greeting'),
    end: () => { ended = true },
  })
  await call.start()
  assert.equal(views.at(-1).error, 'unavailable')
  assert.ok(ended && track.stopped)
})

test('an outgoing call can read the first typed reply without a microphone turn', async t => {
  const { call, automaticReading, setRunning, requests } = mockCall(t)
  await call.start()
  setRunning(true)
  assert.equal(automaticReading.allowsReply('a', 3, 2), true)
  setRunning(false)
  assert.equal(automaticReading.allowsReply('a', 3, 2), true)
  assert.deepEqual(requests, [])
})

test('a freshly answered call holds automatic reply speech until the user speaks', async t => {
  const { call, speak, automaticReading } = mockCall(t, { async connected() {}, greet() {}, end() {} })
  await call.start()
  assert.equal(automaticReading.allowsReply('a', 3, 2), false)
  await speak('你好')
  assert.equal(automaticReading.allowsReply('a', 3, 2), true)
})

test('a notification greeting owns the playback channel until its opening line finishes', async () => {
  const { voiceCallGreetingMessageId, isVoiceCallGreetingPlayback } = await import('../src/client/call/call-greeting.ts')
  const { PlaybackController } = await import('../src/client/playback/playback-controller.ts')
  const greetingId = voiceCallGreetingMessageId('call-1')
  const view = (status, messageId = greetingId, sessionId = 'a') => ({ sessionId, messageId, source: 'live', status, error: null })
  for (const status of ['loading', 'playing', 'paused']) {
    assert.equal(isVoiceCallGreetingPlayback(view(status), 'a'), true)
  }
  for (const status of ['idle', 'error']) assert.equal(isVoiceCallGreetingPlayback(view(status), 'a'), false)
  assert.equal(isVoiceCallGreetingPlayback(view('playing', 'message-1'), 'a'), false)
  assert.equal(isVoiceCallGreetingPlayback(view('playing', null), 'a'), false)
  assert.equal(isVoiceCallGreetingPlayback(view('playing'), 'b'), false)

  const playback = new PlaybackController()
  playback.activateSession('a')
  playback.updateLivePlayback('a', greetingId, 'playing', 'live')
  assert.equal(isVoiceCallGreetingPlayback(playback.getSnapshot(), 'a'), true)
  playback.updateLivePlayback('a', greetingId, 'idle', 'live')
  assert.equal(isVoiceCallGreetingPlayback(playback.getSnapshot(), 'a'), false)
})

test('hands-free turns preserve order during slow recognition and steer a running reply', async t => {
  const { call, say, prompts, requests, views, automaticReading, interrupts } = mockCall(t)
  call.configure({ ...DEFAULT_CALL_SETTINGS, voiceCallWaitForReply: false })
  await call.start()
  assert.equal(automaticReading.getCall(), 'a')
  say()
  say()
  assert.equal(requests.length, 1)
  requests[0].resolve(Response.json({ text: '第一句' }))
  await tick()
  assert.equal(requests.length, 2)
  requests[1].resolve(Response.json({ text: '第二句' }))
  await tick()
  say()
  assert.equal(interrupts(), 4)
  requests[2].resolve(Response.json({ text: ' ' }))
  await tick()
  assert.deepEqual(prompts, [
    { content: [{ type: 'text', text: '第一句' }], mode: 'queue' },
    { content: [{ type: 'text', text: '第二句' }], mode: 'steer' },
  ])
  assert.equal(views.at(-1).phase, 'idle')
  call.close()
  assert.equal(automaticReading.getCall(), null)
})

for (const action of ['mute', 'hang up', 'switch']) test(action + ' drops both delayed recognition and buffered speech', async t => {
  const { call, say, track, port, prompts, requests, switchAway } = mockCall(t)
  await call.start()
  say()
  say()
  if (action === 'mute') call.mute(true)
  else if (action === 'switch') switchAway()
  else call.close()
  assert.equal(requests[0].signal.aborted, true)
  requests[0].resolve(Response.json({ text: 'late' }))
  await tick()
  assert.deepEqual(prompts, [])
  assert.equal(requests.length, 1)
  if (action === 'mute') {
    assert.equal(track.enabled, false)
    call.mute(false)
    say()
    assert.equal(requests.length, 2)
    call.close()
  }
  assert.equal(track.stopped, true)
  assert.equal(port.closed, true)
})

test('quiet speakers and noisy rooms can use different voice thresholds', async () => {
  const { resolveTtsSettings } = await import('../src/utils/settings.ts')
  assert.equal(resolveTtsSettings({ voiceCallSensitivity: 'veryLow' }).voiceCallSensitivity, 'veryLow')
  for (const [sensitivity, expected] of [['veryLow', 0], ['low', 0], ['medium', 0], ['high', 1]]) {
    const gate = new VoiceGate()
    gate.configure({ ...DEFAULT_CALL_SETTINGS, voiceCallSensitivity: sensitivity })
    const onsets = Array.from({ length: 10 }, () => gate.push(frame(430), false)).filter(v => v === 'start')
    assert.equal(onsets.length, expected)
  }
  // Moderate office noise (~0.029 RMS) triggers low but is rejected by veryLow.
  for (const [sensitivity, expected] of [['veryLow', 0], ['low', 1]]) {
    const gate = new VoiceGate()
    gate.configure({ ...DEFAULT_CALL_SETTINGS, voiceCallSensitivity: sensitivity })
    const onsets = Array.from({ length: 12 }, () => gate.push(frame(950), false)).filter(v => v === 'start')
    assert.equal(onsets.length, expected)
  }
  // Short loud tap (140 ms) is ignored by veryLow, while sustained close speech (200 ms) triggers cleanly.
  const veryLowGate = new VoiceGate()
  veryLowGate.configure({ ...DEFAULT_CALL_SETTINGS, voiceCallSensitivity: 'veryLow' })
  assert.equal(Array.from({ length: 7 }, () => veryLowGate.push(frame(1400), false)).filter(v => v === 'start').length, 0)
  for (let i = 0; i < 6; i++) veryLowGate.push(frame(0), false)
  assert.equal(Array.from({ length: 10 }, () => veryLowGate.push(frame(1400), false)).filter(v => v === 'start').length, 1)
})

test('dictation holds utterances across mute and requires an explicit send', async t => {
  const { call, speak, prompts, views, automaticReading, setRunning } = mockCall(t)
  await call.start()
  await speak('先听我说完。')
  await speak('第一件事。')
  await speak('第二件事。')
  assert.equal(views.at(-1).holding, true)
  assert.equal(views.at(-1).transcript, '第一件事。第二件事。')
  assert.equal(automaticReading.allowsReply('a', 2), false)
  assert.equal(prompts.length, 0)
  await speak('我说完了！')
  assert.deepEqual(prompts.map(p => p.content[0].text), ['第一件事。第二件事。'])
  call.hold()
  await speak('这段仍保留')
  call.mute(true)
  call.mute(false)
  assert.equal(prompts.length, 1)
  assert.equal(views.at(-1).transcript, '这段仍保留')
  assert.equal(views.at(-1).holding, true)
  setRunning(false)
  call.send()
  await tick()
  assert.deepEqual(prompts.map(p => p.content[0].text), ['第一件事。第二件事。', '这段仍保留'])
})

test('draft transfer keeps a blocked copy, applies only once, and does not send it', async t => {
  let allowed = false
  const seen = []
  const { call, speak, views, prompts } = mockCall(t, undefined, { appendDraft(binding, text) {
    seen.push({ binding, text }); return allowed ? 'applied' : 'blocked'
  } })
  await call.start(); call.hold(); await speak('原会话草稿')
  call.transferDraft()
  assert.equal(views.at(-1).transcript, '原会话草稿')
  allowed = true; call.transferDraft(); call.transferDraft()
  assert.equal(seen.length, 2)
  assert.equal(seen[0].binding, seen[1].binding)
  assert.equal(views.at(-1).transcript, '')
  assert.equal(prompts.length, 0)
})

test('editing pauses capture and grace submission, drops late recognition, and explicitly sends corrected text', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { call, speak, say, requests, track, views, prompts } = mockCall(t)
  assert.equal(call.beginDraftEdit(), false)
  await call.start()
  await speak('还有')
  say(); say()
  assert.equal(requests.length, 2)
  assert.equal(call.beginDraftEdit(), true)
  assert.equal(call.beginDraftEdit(), true)
  assert.equal(track.enabled, false)
  assert.equal(views.at(-1).muted, false)
  assert.equal(requests[1].signal.aborted, true)
  call.updateDraft('手动修正')
  requests[1].resolve(Response.json({ text: '迟到结果' }))
  await tick()
  say()
  t.mock.timers.tick(2600)
  await tick()
  assert.equal(requests.length, 2)
  assert.equal(views.at(-1).transcript, '手动修正')
  assert.deepEqual(prompts, [])
  call.endDraftEdit()
  assert.equal(track.enabled, true)
  assert.equal(views.at(-1).holding, true)
  call.updateDraft('编辑结束后忽略')
  t.mock.timers.tick(2600)
  assert.deepEqual(prompts, [])
  call.send()
  await tick()
  assert.deepEqual(prompts.map(p => p.content[0].text), ['手动修正'])
})

test('editing replaces queued plus held text without duplicates and never flushes automatically', async t => {
  const { call, speak, views, prompts, setRunning } = mockCall(t)
  await call.start()
  setRunning(true)
  await speak('排队原文。')
  call.hold()
  await speak('追加原文。')
  assert.equal(views.at(-1).transcript, '排队原文。追加原文。')
  assert.equal(call.beginDraftEdit(), true)
  call.updateDraft('合并后修订。')
  setRunning(false)
  call.configure({ ...DEFAULT_CALL_SETTINGS, voiceCallWaitForReply: false })
  call.endDraftEdit()
  await tick()
  assert.deepEqual(prompts, [])
  call.send()
  await tick()
  assert.deepEqual(prompts.map(p => p.content[0].text), ['合并后修订。'])
})

test('empty editing stays held, restores mute, and send/discard release edit capture', async t => {
  const { call, speak, say, requests, track, views, prompts } = mockCall(t)
  await call.start()
  call.hold()
  await speak('清空我')
  call.mute(true)
  assert.equal(call.beginDraftEdit(), true)
  call.updateDraft('')
  call.endDraftEdit()
  assert.equal(track.enabled, false)
  assert.equal(views.at(-1).holding, true)
  assert.equal(views.at(-1).transcript, '')
  call.mute(false)
  call.beginDraftEdit()
  call.send()
  await tick()
  assert.equal(track.enabled, true)
  assert.deepEqual(prompts, [])
  call.beginDraftEdit()
  call.updateDraft('丢弃编辑')
  call.discard()
  assert.equal(track.enabled, true)
  assert.equal(views.at(-1).transcript, '')
  say()
  assert.equal(requests.length, 2)
})

test('edited transfer reports success, preserves blocked edits and resumes only after applying', async t => {
  let allowed = false
  const seen = []
  const { call, track, views, prompts } = mockCall(t, undefined, { appendDraft(_, text) {
    seen.push(text); return allowed ? 'applied' : 'blocked'
  } })
  await call.start()
  call.beginDraftEdit()
  call.updateDraft('编辑后的长文')
  assert.equal(call.transferDraft(), false)
  assert.equal(track.enabled, false)
  assert.equal(views.at(-1).transcript, '编辑后的长文')
  allowed = true
  assert.equal(call.transferDraft(), true)
  assert.equal(call.transferDraft(), false)
  assert.equal(track.enabled, true)
  assert.deepEqual(seen, ['编辑后的长文', '编辑后的长文'])
  assert.deepEqual(prompts, [])
})

test('closing during editing preserves the corrected draft for reconnection without reopening capture', async t => {
  const { call, track, prompts } = mockCall(t)
  await call.start()
  call.beginDraftEdit()
  call.updateDraft('挂断前编辑内容')
  call.close()
  call.endDraftEdit()
  assert.equal(track.enabled, false)
  assert.equal(track.stopped, true)
  const views = []
  const reconnected = new CallSession(call.options, view => views.push(view))
  t.after(() => reconnected.close())
  await reconnected.start()
  assert.equal(views.at(-1).transcript, '挂断前编辑内容')
  assert.equal(views.at(-1).holding, true)
  assert.deepEqual(prompts, [])
})

for (const outcome of ['rejected', 'accepted', 'composer-blocked']) {
  test(`failed call submission settles silently (${outcome})`, async t => {
    const drafts = []
    const checks = []
    let sends = 0
    const { call, speak, views, prompts, setRunning } = mockCall(t, undefined, {
      submit: async () => {
        if (++sends > 1) return { ok: true }
        if (outcome === 'accepted') throw new Error('lost response')
        return { ok: false }
      },
      checkSubmission: async (sessionId, requestId) => {
        checks.push([sessionId, requestId])
        return outcome === 'accepted'
      },
      appendDraft: (_binding, text) => {
        drafts.push(text)
        return outcome === 'composer-blocked' ? 'blocked' : 'applied'
      },
    })
    await call.start()
    await speak('这条送达不明。')
    assert.deepEqual(checks, [['a', 'call-test-request']])
    assert.deepEqual(drafts, outcome === 'accepted' ? [] : ['这条送达不明。'])
    assert.equal(prompts.length, 1)
    assert.equal(views.at(-1).error, undefined)
    assert.equal(views.at(-1).transcript, '')
    assert.equal(views.at(-1).phase, 'idle')
    setRunning(false)
    await speak('下一句。')
    assert.deepEqual(prompts.map(prompt => prompt.content[0].text), ['这条送达不明。', '下一句。'])
  })
}

test('incomplete speech stays pending, merges with its continuation and respects disabled smart pause', async t => {
  const { call, speak, prompts, views, setRunning } = mockCall(t)
  await call.start()
  await speak('我觉得可以，因为…')
  assert.equal(prompts.length, 0)
  assert.equal(views.at(-1).phase, 'waiting')
  await speak('今天正好有空。')
  assert.equal(prompts[0].content[0].text, '我觉得可以，因为…今天正好有空。')
  setRunning(false)
  await speak('那个，让我想想。')
  assert.equal(views.at(-1).phase, 'waiting')
  call.discard()
  call.configure({ ...DEFAULT_CALL_SETTINGS, voiceCallSmartPause: false })
  await speak('然后')
  assert.deepEqual(prompts.map(p => p.content[0].text), ['我觉得可以，因为…今天正好有空。', '然后'])
})

test('an unfinished clause auto-submits once after the grace period and cannot fire after hang up', async t => {
  const { call, speak, prompts } = mockCall(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await call.start()
  await speak('还有')
  t.mock.timers.tick(2499)
  assert.equal(prompts.length, 0)
  t.mock.timers.tick(1)
  await tick()
  assert.equal(prompts[0].content[0].text, '还有')
  await speak('比如')
  call.close()
  t.mock.timers.tick(2600)
  assert.equal(prompts.length, 1)
})

test('discarding dictation aborts pending recognition, late completion cannot send', async t => {
  const { call, say, requests, views, prompts } = mockCall(t)
  await call.start()
  call.hold()
  say()
  call.discard()
  assert.equal(requests[0].signal.aborted, true)
  requests[0].resolve(Response.json({ text: '这句不要发' }))
  await tick()
  assert.equal(prompts.length, 0)
  assert.equal(views.at(-1).transcript, '')
})

test('a long turn is recognized in pieces without sending a partial instruction', async t => {
  const { call, port, requests, views, prompts } = mockCall(t)
  await call.start()
  for (let i = 0; i < 1600; i++) port.onmessage({ data: frame(5000) })
  assert.equal(requests.length, 1)
  requests[0].resolve(Response.json({ text: 'long first part' }))
  await tick()
  assert.equal(prompts.length, 0)
  assert.equal(views.at(-1).phase, 'listening')
  for (let i = 0; i < 40; i++) port.onmessage({ data: frame(0) })
  requests[1].resolve(Response.json({ text: 'second part' }))
  await tick()
  assert.equal(prompts[0].content[0].text, 'long first part second part')
})

test('barge-in can be disabled, filters caption echoes, allows same-turn steer replies and never silently cancels the running task', async t => {
  const { call, speak, say, prompts, requests, automaticReading, cancelled, steered, setCaption, views } = mockCall(t)
  await call.start()
  await speak('开始')
  automaticReading.observeStep('a', 1, 0)
  call.configure({ ...DEFAULT_CALL_SETTINGS, voiceCallBargeIn: false })
  say()
  assert.equal(requests.length, 1)
  call.configure({ ...DEFAULT_CALL_SETTINGS, voiceCallWaitForReply: false })
  setCaption('这是正在播报的文字。')
  await speak('这是正在播报的文字')
  assert.equal(views.at(-1).note, 'echo')
  assert.equal(prompts.length, 1)
  await speak('换个例子。')
  assert.equal(prompts.at(-1).mode, 'steer')
  assert.equal(steered(), 1)
  assert.equal(automaticReading.allowsReply('a', 1, 0), false)
  assert.equal(automaticReading.allowsReply('a', 1, 1), true)
  assert.equal(automaticReading.allowsReply('a', 2, 0), true)
  assert.equal(automaticReading.allowsReply('b', 1, 0), true)
  call.stopSpeech()
  assert.equal(automaticReading.allowsReply('a', 1, 1), false)
  assert.equal(cancelled(), 0)
  await call.cancelTask()
  assert.equal(cancelled(), 1)
  call.close()
  assert.equal(automaticReading.allowsReply('a', 1, 0), true)
})

test('steady ambient noise self-calibrates out of lockup while real speech still triggers', () => {
  const gate = new VoiceGate()
  const events = []
  for (let i = 0; i < 180; i++) {
    const event = gate.push(frame(600), false)
    if (event) events.push(event)
  }
  assert.deepEqual(events, ['start', 'cancel'])
  assert.equal(gate.speaking, false)
  for (let i = 0; i < 40; i++) assert.equal(gate.push(frame(600), false), undefined)
  let speechStart = false
  for (let i = 0; i < 10; i++) if (gate.push(frame(4000), false) === 'start') speechStart = true
  assert.equal(speechStart, true)
})

test('empty trailing chunk after long speech still submits buffered draft and adapts noise', async t => {
  const { call, port, requests, prompts } = mockCall(t)
  await call.start()
  for (let i = 0; i < 1600; i++) port.onmessage({ data: frame(5000) })
  requests[0].resolve(Response.json({ text: '长段前半句' }))
  await tick()
  for (let i = 0; i < 40; i++) port.onmessage({ data: frame(0) })
  requests[1].resolve(Response.json({ text: '   ' }))
  await tick()
  assert.deepEqual(prompts.map(p => p.content[0].text), ['长段前半句'])
})

test('rearmCallSteer lets a completed steer reply re-enter automatic playback tracking', () => {
  const playback = new PlaybackController()
  playback.activateSession('a')
  playback.observeSession('a', true, null, false, { chat: 1, observed: 1, duringRun: true, armed: true })
  playback.resetAutomaticPlayback()
  playback.rearmCallSteer('a')
  playback.observeSession('a', true, null, false, { chat: 1, observed: 1, duringRun: true, armed: true })
  playback.observeSession('a', false, 'msg-2', false, { chat: 1, observed: 1, duringRun: true, armed: true })
  assert.equal(playback.claimAutomaticPlayback('a', 'msg-2'), true)
})

test('calls queue transcripts by default without steering until the running turn finishes', async t => {
  const { call, speak, prompts, views, setRunning, automaticReading, interrupts } = mockCall(t)
  await call.start()
  setRunning(true)
  const before = interrupts()
  await speak('先记下第一点。')
  assert.equal(interrupts(), before)
  assert.equal(prompts.length, 0)
  assert.equal(views.at(-1).phase, 'queued')
  assert.equal(views.at(-1).transcript, '先记下第一点。')
  assert.equal(automaticReading.allowsReply('a', 1, 0), true)
  await speak('还有第二点。')
  assert.equal(prompts.length, 0)
  assert.equal(views.at(-1).phase, 'queued')
  assert.equal(views.at(-1).transcript, '先记下第一点。还有第二点。')
  setRunning(false)
  await tick()
  assert.deepEqual(prompts, [{ content: [{ type: 'text', text: '先记下第一点。还有第二点。' }], mode: 'queue' }])
  await speak('等会儿再发这句。')
  assert.equal(prompts.length, 1)
  assert.equal(views.at(-1).phase, 'queued')
  call.discard()
  assert.equal(views.at(-1).phase, 'idle')
  assert.equal(views.at(-1).transcript, '')
  setRunning(false)
  await tick()
  assert.equal(prompts.length, 1)
  setRunning(true)
  await speak('马上发这句。')
  assert.equal(views.at(-1).phase, 'queued')
  call.send(true)
  await tick()
  assert.deepEqual(prompts[1], { content: [{ type: 'text', text: '马上发这句。' }], mode: 'steer' })
})

test('whale stage face selector keeps steady eyes during speech and paces cover-fade transitions', () => {
  assert.equal(pickWhaleFace('idle', { mouthDrive: 0, previous: 'smile', blinking: false, joyful: false }), 'smile')
  assert.equal(pickWhaleFace('idle', { mouthDrive: 0, previous: 'smile', blinking: true, joyful: false }), 'blink')
  assert.equal(pickWhaleFace('listening', { mouthDrive: 0, previous: 'smile', blinking: false, joyful: false }), 'listen')
  assert.equal(pickWhaleFace('thinking', { mouthDrive: 0, previous: 'smile', blinking: false, joyful: false }), 'think')
  assert.equal(pickWhaleFace('speaking', { mouthDrive: .3, previous: 'smile', blinking: false, joyful: false }), 'talk')
  assert.equal(pickWhaleFace('speaking', { mouthDrive: .2, previous: 'smile', blinking: false, joyful: false }), 'smile')
  assert.equal(pickWhaleFace('speaking', { mouthDrive: .2, previous: 'talk', blinking: false, joyful: false }), 'talk')
  assert.equal(pickWhaleFace('speaking', { mouthDrive: .1, previous: 'talk', blinking: true, joyful: false }), 'blink')
  assert.equal(pickWhaleFace('disabled', { mouthDrive: .8, previous: 'talk', blinking: false, joyful: false }), 'blink')
  assert.equal(pickWhaleFace('error', { mouthDrive: .8, previous: 'talk', blinking: false, joyful: true }), 'error')
  assert.equal(pickWhaleFace('idle', { mouthDrive: 0, previous: 'smile', blinking: false, joyful: true }), 'blink')
  assert.equal(faceTransitionDuration('smile', 'smile'), 0)
  assert.ok(faceTransitionDuration('smile', 'talk') < faceTransitionDuration('smile', 'blink'))
  assert.ok(faceTransitionDuration('smile', 'blink') < faceTransitionDuration('smile', 'think'))
})

test('speech lip sync tracks quiet and loud syllables rapidly and separates vowel shapes', async () => {
  const { SpeechLipSync, syntheticSpeechSample } = await import('../src/client/call/speech-lip-sync.ts')
  const lip = new SpeechLipSync()
  let rmsLevel = 0
  let vowelMode = 'round'
  const sampleRate = 24000
  const fftSize = 256
  const binHz = sampleRate / fftSize
  const analyser = {
    fftSize,
    frequencyBinCount: fftSize / 2,
    context: { sampleRate },
    getFloatTimeDomainData(buf) { buf.fill(rmsLevel) },
    getByteTimeDomainData(buf) { buf.fill(Math.round(128 + rmsLevel * 127)) },
    getFloatFrequencyData(db) {
      db.fill(-90)
      for (let i = 1; i < db.length; i++) {
        const hz = i * binHz
        if (vowelMode === 'round') {
          if (hz >= 300 && hz < 900) db[i] = -10
          else if (hz >= 1800 && hz < 3500) db[i] = -42
        } else {
          if (hz >= 250 && hz < 650) db[i] = -14
          else if (hz >= 650 && hz < 1300) db[i] = -36
          else if (hz >= 1800 && hz < 3500) db[i] = -12
        }
      }
    },
  }

  // Quiet voice syllable (~0.04 RMS): AGC should lift mouth rapidly while keeping bodyEnergy smoother.
  rmsLevel = .04
  vowelMode = 'round'
  let frame
  for (let i = 0; i < 4; i++) frame = lip.update({ speaking: true, dt: 1 / 60, time: i / 60, analyser })
  assert.ok(frame.mouth > .65, `expected fast mouth open, got ${frame.mouth}`)
  assert.ok(frame.bodyEnergy < frame.mouth, 'bodyEnergy should stay smoother than mouth')
  assert.ok(frame.vowel < -.1, `expected round vowel < 0, got ${frame.vowel}`)

  // Switch to bright/wide vowel ('i'/'e')
  vowelMode = 'wide'
  for (let i = 0; i < 6; i++) frame = lip.update({ speaking: true, dt: 1 / 60, time: .1 + i / 60, analyser })
  assert.ok(frame.vowel > .1, `expected wide vowel > 0, got ${frame.vowel}`)

  // Consonant valley between continuous syllables (non-zero RMS) still dips mouth crisply
  rmsLevel = .012
  for (let i = 0; i < 6; i++) frame = lip.update({ speaking: true, dt: 1 / 60, time: .22 + i / 60, analyser })
  assert.ok(frame.mouth < .2, `expected syllable valley dip < 0.2, got ${frame.mouth}`)

  // Next syllable peak snaps mouth open again
  rmsLevel = .04
  for (let i = 0; i < 4; i++) frame = lip.update({ speaking: true, dt: 1 / 60, time: .35 + i / 60, analyser })
  assert.ok(frame.mouth > .65, `expected syllable peak reopen > 0.65, got ${frame.mouth}`)

  // Synthetic fallback alternates between open syllables and pauses
  const samples = Array.from({ length: 120 }, (_, i) => syntheticSpeechSample(i * .03).mouth)
  assert.ok(Math.max(...samples) > .75)
  assert.ok(Math.min(...samples) < .15)
})

test('control words inside ordinary sentences and short repeats remain ordinary speech', () => {
  const turns = new CallTurns()
  assert.equal(turns.accept('请用先听我说完造句。', false, true), 'send')
  assert.equal(turns.take(), '请用先听我说完造句。')
  assert.equal(turns.accept('听我说完。', false, true), 'hold')
  assert.equal(turns.holding, true)
  assert.equal(matchesPlayback('好的', '好的，我知道了。'), false)
  assert.equal(matchesPlayback('我知道了，请继续', '好的，我知道了。请继续。'), true)
})

test('switching mic is transactional, preserves mute, and stops late media after closing', async t => {
  const { call, track, views } = mockCall(t)
  await call.start()
  const media = navigator.mediaDevices
  media.getUserMedia = async () => { throw new Error('unavailable') }
  await call.selectMicrophone('bad')
  assert.equal(views.at(-1).note, 'deviceFailed')
  assert.ok(!track.stopped)
  call.mute(true)
  const replacement = { ...track, getSettings: () => ({ deviceId: 'usb' }) }
  const stream = input => ({ getAudioTracks: () => [input], getTracks: () => [input] })
  media.getUserMedia = async constraints => {
    assert.equal(constraints.audio.deviceId.exact, 'usb')
    return stream(replacement)
  }
  await call.selectMicrophone('usb')
  assert.equal(views.at(-1).deviceId, 'usb')
  assert.equal(replacement.enabled, false)
  assert.equal(track.stopped, true)
  const late = { ...replacement }
  const pending = Promise.withResolvers()
  media.getUserMedia = () => pending.promise
  const switching = call.selectMicrophone('late')
  call.close()
  pending.resolve(stream(late))
  await switching
  assert.equal(replacement.stopped, true)
  assert.equal(late.stopped, true)
})

test('call window opens above the composer and respects immersive control states', async () => {
  const { resolveTtsSettings } = await import('../src/utils/settings.ts')
  const { clampCallWindowPosition, resolveCallWindowPosition } = await import('../src/client/call/call-window-position.ts')
  const {
    IMMERSIVE_HIDE_DELAY_MS, IMMERSIVE_INITIAL_DELAY_MS, IMMERSIVE_TOUCH_HIDE_MS,
    isImmersiveChromePinned, isImmersiveSurface, resolveImmersiveHideDelay, resolveImmersiveIdle,
  } = await import('../src/client/call/call-immersive.ts')
  assert.equal(resolveTtsSettings(undefined).voiceCallShowHoldButton, false)
  assert.equal(resolveTtsSettings({ voiceCallShowHoldButton: true }).voiceCallShowHoldButton, true)
  assert.equal(resolveTtsSettings(undefined).voiceCallImmersive, false)
  assert.equal(resolveTtsSettings({ voiceCallImmersive: true }).voiceCallImmersive, true)
  assert.equal(resolveTtsSettings(undefined).voiceCallRandomExpressions, true)
  assert.equal(resolveTtsSettings({ voiceCallRandomExpressions: false }).voiceCallRandomExpressions, false)
  const baseImmersive = {
    immersive: true, compact: false, configuring: false, hasError: false,
    connecting: false, split: false, hovered: false, keyboardFocused: false, dragging: false,
  }
  assert.equal(isImmersiveSurface(baseImmersive), true)
  assert.equal(isImmersiveSurface({ ...baseImmersive, immersive: false }), false)
  assert.equal(isImmersiveSurface({ ...baseImmersive, compact: true }), false)
  assert.equal(isImmersiveSurface({ ...baseImmersive, configuring: true }), false)
  assert.equal(isImmersiveSurface({ ...baseImmersive, hasError: true }), false)
  assert.equal(isImmersiveChromePinned(baseImmersive), false)
  for (const key of ['connecting', 'split', 'hovered', 'keyboardFocused', 'dragging']) {
    assert.equal(isImmersiveChromePinned({ ...baseImmersive, [key]: true }), true)
    assert.equal(resolveImmersiveIdle({ ...baseImmersive, [key]: true }, false), false)
  }
  assert.equal(resolveImmersiveIdle(baseImmersive, true), false)
  assert.equal(resolveImmersiveIdle(baseImmersive, false), true)
  assert.equal(resolveImmersiveHideDelay({ touchRevealed: false, initialReveal: false }), IMMERSIVE_HIDE_DELAY_MS)
  assert.equal(resolveImmersiveHideDelay({ touchRevealed: false, initialReveal: true }), IMMERSIVE_INITIAL_DELAY_MS)
  assert.equal(resolveImmersiveHideDelay({ touchRevealed: true, initialReveal: true }), IMMERSIVE_TOUCH_HIDE_MS)
  const panel = { width: 296, height: 370 }
  const laptopViewport = { width: 1440, height: 900 }
  assert.deepEqual(resolveCallWindowPosition(panel, laptopViewport), { left: 572, top: 265 })
  assert.deepEqual(resolveCallWindowPosition(panel, laptopViewport, { left: 410, top: 720, width: 780, height: 140 }),
    { left: 652, top: 338 })
  assert.deepEqual(resolveCallWindowPosition(panel, { width: 410, height: 520 }, { left: 0, top: 280, width: 220, height: 100 }),
    { left: 8, top: 8 })
  assert.deepEqual(clampCallWindowPosition({ left: -40, top: 999 }, panel, laptopViewport), { left: 8, top: 522 })
})

test('call window stays below the desktop window-control band and re-reads late chrome markers', async () => {
  const {
    clampCallWindowPosition, clampTopInset, frameTopInsetOf, observeCallFrameChrome, readCallViewport, resolveCallWindowPosition,
  } = await import('../src/client/call/call-window-position.ts')

  const element = (attributes, inline = '', computed = {}) => ({
    hasAttribute: name => attributes.includes(name),
    style: { getPropertyValue: name => name === '--dsh-windows-titlebar-height' ? inline : '' },
    ownerDocument: { defaultView: { getComputedStyle: () => ({ getPropertyValue: name => computed[name] ?? '' }) } },
  })

  assert.equal(clampTopInset(undefined), 0)
  assert.equal(clampTopInset(-3), 0)
  assert.equal(frameTopInsetOf(element(['data-windows-titlebar'], '40px')), 40)
  assert.equal(frameTopInsetOf(element([], '40px')), 0, 'no titlebar marker in a plain browser stays 0')
  assert.equal(frameTopInsetOf(element(['data-windows-titlebar', 'data-fullscreen'], '40px')), 0, 'fullscreen has no titlebar band')
  assert.equal(frameTopInsetOf(element(['data-windows-titlebar'], '', { '--dsh-frame-chrome-top': '48px' })), 48)
  assert.equal(frameTopInsetOf(element(['data-windows-titlebar'], '', { '--dsh-windows-titlebar-height': '36px' })), 36)
  assert.equal(frameTopInsetOf(null), 0)

  const panel = { width: 296, height: 370 }
  const laptopViewport = { width: 1440, height: 900 }
  const chromeViewport = { ...laptopViewport, chromeTopInset: 40 }
  assert.deepEqual(clampCallWindowPosition({ left: 10, top: 0 }, panel, laptopViewport), { left: 10, top: 8 })
  assert.deepEqual(clampCallWindowPosition({ left: 10, top: 0 }, panel, chromeViewport), { left: 10, top: 40 })
  assert.deepEqual(clampCallWindowPosition({ left: -40, top: 0 }, panel, chromeViewport), { left: 8, top: 40 })
  assert.deepEqual(resolveCallWindowPosition(panel, chromeViewport), { left: 572, top: 285 })
  assert.deepEqual(resolveCallWindowPosition(panel, chromeViewport, { left: 410, top: 380, width: 780, height: 140 }),
    { left: 652, top: 40 })

  const titler = element(['data-windows-titlebar'], '40px')
  assert.deepEqual(readCallViewport({ innerWidth: 1440, innerHeight: 900, document: { documentElement: titler } }),
    { width: 1440, height: 900, chromeTopInset: 40, sidebarInset: 0 })
  assert.deepEqual(readCallViewport({ innerWidth: 1440, innerHeight: 900, document: { documentElement: null } }),
    { width: 1440, height: 900, chromeTopInset: 0, sidebarInset: 0 })

  const OriginalMutationObserver = globalThis.MutationObserver
  let observed
  class FakeMutationObserver {
    constructor(callback) { this.callback = callback; observed = this }
    observe(target, options) { this.target = target; this.options = options }
    disconnect() { this.disconnected = true }
  }
  globalThis.MutationObserver = FakeMutationObserver
  try {
    let calls = 0
    const stop = observeCallFrameChrome(() => { calls += 1 }, { nodeType: 1 })
    assert.equal(observed.target.nodeType, 1)
    assert.deepEqual(observed.options.attributeFilter, ['data-windows-titlebar', 'data-fullscreen', 'style'])
    observed.callback([{ attributeName: 'class' }])
    assert.equal(calls, 0)
    observed.callback([{ attributeName: 'data-windows-titlebar' }])
    observed.callback([{ attributeName: 'data-fullscreen' }])
    observed.callback([{ attributeName: 'style' }])
    assert.equal(calls, 3)
    stop()
    assert.equal(observed.disconnected, true)
  } finally {
    if (OriginalMutationObserver === undefined) delete globalThis.MutationObserver
    else globalThis.MutationObserver = OriginalMutationObserver
  }
})

test('CallEntry enforces a single exclusive call, retains the session up front, and guards stale end ids', async () => {
  const { CallEntry } = await import('../src/client/call/call-manager.ts')
  const { resolveTtsSettings } = await import('../src/utils/settings.ts')
  assert.equal(resolveTtsSettings(undefined).voiceCallKeepOnSwitch, false)
  assert.equal(resolveTtsSettings({ voiceCallKeepOnSwitch: true }).voiceCallKeepOnSwitch, true)

  const retained = []
  let released = 0
  const sessions = {
    retain(id, options) {
      retained.push({ id, options })
      return {
        sessionId: id,
        binding: { sessionId: id },
        ready: Promise.resolve(),
        release() { released += 1 },
      }
    },
  }
  const entry = new CallEntry(sessions)
  const activeHistory = []
  const offActive = entry.activeSession.subscribe(() => activeHistory.push(entry.activeSession.getSnapshot()))
  const undockA = entry.registerDock('a')
  assert.equal(entry.getSnapshot()?.sessionId, 'a')
  assert.equal(entry.getSnapshot()?.calling, false)

  assert.equal(entry.start('a'), true)
  const firstId = entry.getActiveCall().id
  assert.equal(retained.length, 1)
  assert.deepEqual(retained[0], { id: 'a', options: { source: 'voiceCall', connection: true, facets: { conversation: true } } })
  assert.equal(entry.getActiveSessionId(), 'a')
  assert.equal(entry.getSnapshot()?.calling, true)

  // Exclusive lock: switching the visible dock to chat B keeps snapshot locked on chat A and rejects a second call.
  undockA()
  const undockB = entry.registerDock('b')
  assert.equal(entry.getSnapshot()?.sessionId, 'a')
  assert.equal(entry.getSnapshot()?.calling, true)
  assert.equal(entry.start('b'), false)
  assert.equal(retained.length, 1)

  // Stale id cannot close a newer call; matching id releases retention and restores docked chat B.
  entry.end(firstId + 999)
  assert.equal(entry.getActiveSessionId(), 'a')
  assert.equal(released, 0)
  entry.end(firstId)
  assert.equal(released, 1)
  assert.equal(entry.getActiveSessionId(), null)
  assert.equal(entry.getSnapshot()?.sessionId, 'b')
  assert.equal(entry.getSnapshot()?.calling, false)
  assert.deepEqual(activeHistory, ['a', null])

  undockB()
  offActive()
  assert.equal(entry.getSnapshot(), null)
})

test('keepOnSwitch preserves the active call across chat switches and aborts cleanly on disable, removal, or revoked permission', async t => {
  const { call, speak, say, prompts, requests, views, switchAway, switchBack, track } = mockCall(t, undefined, { keepOnSwitch: true })
  await call.start()
  switchAway()
  assert.equal(views.at(-1).error, undefined)
  await speak('切走后继续说。')
  assert.deepEqual(prompts, [{ content: [{ type: 'text', text: '切走后继续说。' }], mode: 'queue' }])

  // Disabling keepOnSwitch while detached aborts in-flight recognition and ends the call immediately.
  say()
  assert.equal(requests.length, 2)
  call.setKeepOnSwitch(false)
  assert.equal(requests[1].signal.aborted, true)
  assert.equal(views.at(-1).error, 'focus')
  assert.equal(track.stopped, true)
  switchBack()

  // Removing the background session or losing prompt permission also aborts in-flight ASR cleanly.
  const removedCase = mockCall(t, undefined, { keepOnSwitch: true })
  await removedCase.call.start()
  removedCase.switchAway()
  removedCase.say()
  removedCase.setRemoved(true)
  assert.equal(removedCase.requests[0].signal.aborted, true)
  assert.equal(removedCase.views.at(-1).error, 'focus')

  const deniedCase = mockCall(t, undefined, { keepOnSwitch: true })
  await deniedCase.call.start()
  deniedCase.switchAway()
  deniedCase.say()
  deniedCase.setAllowed(false)
  assert.equal(deniedCase.requests[0].signal.aborted, true)
  assert.equal(deniedCase.views.at(-1).error, 'focus')
})

test('ObservedTurns stays locked on the active call session while mainView switches to another chat', async () => {
  const { ObservedTurns } = await import('../src/client/conversation/observed-turns.ts')
  let mainId = 'a'
  let lockedId = null
  const listListeners = new Set()
  const lockListeners = new Set()
  const turnListeners = new Map([['a', new Set()], ['b', new Set()]])
  const turns = new Map([['a', 1], ['b', 10]])
  const bindings = {
    a: { session: { getSnapshot: () => ({ openState: 'open', running: true }), subscribe: () => () => {} } },
    b: { session: { getSnapshot: () => ({ openState: 'open', running: true }), subscribe: () => () => {} } },
  }
  const retainInfo = id => ({
    getSnapshot: () => ({
      retainedBy: { ...(mainId === id ? { mainView: 1 } : {}), ...(lockedId === id ? { voiceCall: 1 } : {}) },
      retainedFacets: { conversation: (mainId === id ? 1 : 0) + (lockedId === id ? 1 : 0) },
    }),
    subscribe: () => () => {},
  })
  const ctx = {
    sessions: {
      list: {
        getSnapshot: () => ({
          phase: 'ready',
          byId: {
            a: { id: 'a', retainedBy: retainInfo('a').getSnapshot().retainedBy },
            b: { id: 'b', retainedBy: retainInfo('b').getSnapshot().retainedBy },
          },
        }),
        subscribe: fn => { listListeners.add(fn); return () => listListeners.delete(fn) },
      },
      binding: id => bindings[id],
      retainInfo,
    },
    uiConversation: {
      binding: b => {
        const id = b === bindings.a ? 'a' : 'b'
        return {
          openTurn: {
            getSnapshot: () => turns.get(id),
            subscribe: fn => { turnListeners.get(id).add(fn); return () => turnListeners.get(id).delete(fn) },
          },
        }
      },
    },
  }
  const lockSource = {
    getSnapshot: () => lockedId,
    subscribe: fn => { lockListeners.add(fn); return () => lockListeners.delete(fn) },
  }
  const observed = new ObservedTurns()
  const stop = observed.start(ctx, lockSource)
  try {
    lockedId = 'a'
    for (const fn of lockListeners) fn()
    mainId = 'b'
    for (const fn of listListeners) fn()

    // While call is locked on A, turns on B are ignored and new turns on A are observed.
    turns.set('b', 11)
    for (const fn of turnListeners.get('b')) fn()
    assert.equal(observed.getSnapshot().sessionId, 'a')

    turns.set('a', 2)
    for (const fn of turnListeners.get('a')) fn()
    assert.deepEqual(observed.getSnapshot(), { sessionId: 'a', turn: 2, duringRun: true })

    // Releasing the call lock returns turn tracking to mainView (B).
    lockedId = null
    for (const fn of lockListeners) fn()
    turns.set('b', 12)
    for (const fn of turnListeners.get('b')) fn()
    assert.deepEqual(observed.getSnapshot(), { sessionId: 'b', turn: 12, duringRun: true })
  } finally {
    stop()
  }
})

test('call window drag threshold and target filter separate taps from drags cleanly', async () => {
  const { CALL_DRAG_THRESHOLD_PX, exceedsCallDragThreshold, isDraggableCallTarget } = await import('../src/client/call/call-window-position.ts')
  assert.equal(exceedsCallDragThreshold(10, 10, 10, 10), false)
  assert.equal(exceedsCallDragThreshold(10, 10, 13, 13), false)
  assert.equal(exceedsCallDragThreshold(10, 10, 10 + CALL_DRAG_THRESHOLD_PX, 10), true)
  assert.equal(exceedsCallDragThreshold(0, 0, 3, 4), true)
  assert.equal(isDraggableCallTarget(null), true)
  const OriginalElement = globalThis.Element
  class FakeElement {
    constructor(blocked) { this.blocked = blocked }
    closest() { return this.blocked ? this : null }
  }
  globalThis.Element = FakeElement
  try {
    assert.equal(isDraggableCallTarget(new FakeElement(false)), true)
    assert.equal(isDraggableCallTarget(new FakeElement(true)), false)
  } finally {
    if (OriginalElement === undefined) delete globalThis.Element
    else globalThis.Element = OriginalElement
  }
})

test('call settings writes apply optimistically, coalesce rapid edits, skip no-ops, follow in-flight updates, and roll back on failure', async () => {
  const { createCallSettingsWrites, getCallSettingsWrites } = await import('../src/client/settings/call-settings-writes.ts')
  const base = { ...DEFAULT_CALL_SETTINGS, voiceCallRingtone: 'connecting' }
  let value = { ...base }
  let writable = true
  const mutations = []
  let nextResolver = null
  let nextResult = 'accept'
  const applyOps = ops => {
    const next = { ...value }
    for (const op of ops) {
      const key = op.path[0]
      next[key] = op.op === 'set' ? op.value : base[key]
    }
    value = next
  }
  const scope = {
    getSnapshot: () => ({ status: 'ready', writable, base, value }),
    mutate: ops => new Promise((resolve, reject) => {
      mutations.push(ops)
      const finish = () => {
        if (nextResult === 'throw') { reject(new Error('boom')); return }
        if (nextResult === 'accept') { applyOps(ops); resolve(true); return }
        resolve(false)
      }
      if (nextResolver === 'hold') nextResolver = finish
      else queueMicrotask(finish)
    }),
  }
  const writes = createCallSettingsWrites(scope, 20)
  const notifications = []
  const off = writes.subscribe(() => notifications.push(writes.getSnapshot()))
  try {
    // 1. Rapid edits coalesce into one mutate and immediately reflect in optimistic patch.
    writes.set('voiceCallImmersive', true)
    writes.set('voiceCallSensitivity', 'high')
    writes.set('voiceCallRingtone', 'loading')
    writes.set('voiceCallSmartPause', false)
    assert.deepEqual(writes.getSnapshot(), {
      patch: { voiceCallImmersive: true, voiceCallSensitivity: 'high', voiceCallRingtone: 'loading', voiceCallSmartPause: false },
      pending: true,
      failed: false,
    })
    assert.equal(mutations.length, 0)

    // 2. Reverting one key back to the host value drops it before flushing.
    writes.set('voiceCallSmartPause', true)
    assert.deepEqual(writes.getSnapshot().patch, { voiceCallImmersive: true, voiceCallSensitivity: 'high', voiceCallRingtone: 'loading' })
    await new Promise(resolve => setTimeout(resolve, 40))
    assert.equal(mutations.length, 1)
    assert.deepEqual(mutations[0], [
      { op: 'set', path: ['voiceCallImmersive'], value: true },
      { op: 'set', path: ['voiceCallSensitivity'], value: 'high' },
      { op: 'set', path: ['voiceCallRingtone'], value: 'loading' },
    ])
    assert.deepEqual(writes.getSnapshot(), { patch: {}, pending: false, failed: false })

    // 3. Toggling a key away and back before debounce clears pending with zero mutate calls.
    writes.set('voiceCallBargeIn', false)
    writes.set('voiceCallBargeIn', true)
    assert.deepEqual(writes.getSnapshot(), { patch: {}, pending: false, failed: false })
    await new Promise(resolve => setTimeout(resolve, 35))
    assert.equal(mutations.length, 1)

    // 4. Changing back to base value emits unset via inheritDefault; immediate flush skips timer.
    writes.set('voiceCallImmersive', false)
    await writes.flush()
    assert.equal(mutations.length, 2)
    assert.deepEqual(mutations[1], [{ op: 'unset', path: ['voiceCallImmersive'] }])

    // 5. Flipping the same key while in-flight keeps the latest value and flushes a follow-up batch.
    nextResolver = 'hold'
    writes.set('voiceCallImmersive', true, 0)
    assert.equal(mutations.length, 3)
    const releaseFirst = nextResolver
    nextResolver = null
    writes.set('voiceCallImmersive', false, 0)
    assert.deepEqual(writes.getSnapshot(), { patch: { voiceCallImmersive: false }, pending: true, failed: false })
    assert.equal(mutations.length, 3)
    releaseFirst()
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(mutations.length, 4)
    assert.deepEqual(mutations[3], [{ op: 'unset', path: ['voiceCallImmersive'] }])
    assert.equal(value.voiceCallImmersive, false)
    assert.deepEqual(writes.getSnapshot(), { patch: {}, pending: false, failed: false })

    // 6. Rejected and thrown mutations clear patch (roll back) and surface failed until next edit.
    nextResult = 'reject'
    writes.set('voiceCallImmersive', true, 0)
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.deepEqual(writes.getSnapshot(), { patch: {}, pending: false, failed: true })
    assert.equal(value.voiceCallImmersive, false)

    nextResult = 'throw'
    writes.set('voiceCallSensitivity', 'low', 0)
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.deepEqual(writes.getSnapshot(), { patch: {}, pending: false, failed: true })
    assert.equal(value.voiceCallSensitivity, 'high')

    // 7. Read-only scopes ignore new writes and drop queued writes as failed on flush.
    nextResult = 'accept'
    writes.set('voiceCallSensitivity', 'medium')
    writable = false
    await writes.flush()
    assert.deepEqual(writes.getSnapshot(), { patch: {}, pending: false, failed: true })
    assert.equal(value.voiceCallSensitivity, 'high')
    writes.set('voiceCallWaitForReply', true)
    assert.deepEqual(writes.getSnapshot().patch, {})

    // 8. getCallSettingsWrites shares one queue per scope.
    assert.equal(getCallSettingsWrites(scope), getCallSettingsWrites(scope))
    assert.notEqual(getCallSettingsWrites(scope), getCallSettingsWrites({ ...scope }))
    assert.ok(notifications.length > 0)
  } finally {
    off()
  }
})

test('single-line call caption marquee skips non-overflow and scales ping-pong timing gently', async () => {
  const {
    CAPTION_MARQUEE_END_HOLD_MS,
    CAPTION_MARQUEE_MIN_TRAVEL_MS,
    CAPTION_MARQUEE_START_HOLD_MS,
    computeCaptionMarquee,
    normalizeSingleLineCaption,
  } = await import('../src/client/call/call-caption-marquee.ts')
  assert.equal(computeCaptionMarquee(120, 188), null)
  assert.equal(computeCaptionMarquee(188, 188), null)
  assert.equal(computeCaptionMarquee(189, 188), null)
  assert.equal(computeCaptionMarquee(0, 188), null)
  assert.equal(computeCaptionMarquee(188, 0), null)
  assert.equal(computeCaptionMarquee(Number.NaN, 188), null)

  const tiny = computeCaptionMarquee(201.2, 188)
  assert.ok(tiny)
  assert.equal(tiny.distance, 14)
  assert.equal(tiny.durationMs, CAPTION_MARQUEE_START_HOLD_MS + CAPTION_MARQUEE_MIN_TRAVEL_MS * 2 + CAPTION_MARQUEE_END_HOLD_MS)
  assert.ok(tiny.startHoldEnd > 0 && tiny.startHoldEnd < tiny.forwardEnd && tiny.forwardEnd < tiny.endHoldEnd && tiny.endHoldEnd < 1)

  const wide = computeCaptionMarquee(318, 188)
  assert.ok(wide)
  assert.equal(wide.distance, 130)
  assert.equal(wide.durationMs, CAPTION_MARQUEE_START_HOLD_MS + 5000 * 2 + CAPTION_MARQUEE_END_HOLD_MS)
  assert.ok(Math.abs(wide.startHoldEnd * wide.durationMs - CAPTION_MARQUEE_START_HOLD_MS) < 1e-6)
  assert.ok(Math.abs((wide.endHoldEnd - wide.forwardEnd) * wide.durationMs - CAPTION_MARQUEE_END_HOLD_MS) < 1e-6)

  assert.equal(normalizeSingleLineCaption('  哈哈哈哈哈，\n\t本来想让你听个   '), '哈哈哈哈哈， 本来想让你听个')
  assert.equal(normalizeSingleLineCaption(' \n\t '), '')
})

test('CallEntry companion mode stays non-exclusive, follows the active dock, and switches in place with voice call', async () => {
  const { CallEntry } = await import('../src/client/call/call-manager.ts')
  const retained = []
  let released = 0
  let failRetain = false
  const sessions = {
    retain(id, options) {
      if (failRetain) throw new Error('retain-failed')
      retained.push({ id, options })
      return { sessionId: id, binding: { sessionId: id }, ready: Promise.resolve(), release() { released += 1 } }
    },
  }
  const entry = new CallEntry(sessions)
  const activeHistory = []
  const off = entry.activeSession.subscribe(() => activeHistory.push(entry.activeSession.getSnapshot()))
  const undockA = entry.registerDock('a')
  assert.equal(entry.getSnapshot()?.companion, false)

  // Start companion: no retention, no exclusive activeSession, calling remains false.
  entry.getSnapshot().openCompanion()
  const first = entry.getActiveCall()
  assert.ok(first)
  assert.equal(first.mode, 'companion')
  assert.equal(first.sessionId, 'a')
  assert.equal(retained.length, 0)
  assert.equal(entry.getActiveSessionId(), null)
  assert.equal(entry.getSnapshot()?.calling, false)
  assert.equal(entry.getSnapshot()?.companion, true)

  // Switching the visible dock moves companion to chat B while keeping the same instance id.
  undockA()
  assert.equal(entry.getActiveCall()?.id, first.id)
  const undockB = entry.registerDock('b')
  assert.equal(entry.getActiveCall()?.id, first.id)
  assert.equal(entry.getActiveCall()?.sessionId, 'b')
  assert.equal(entry.getSnapshot()?.sessionId, 'b')
  assert.equal(entry.getActiveSessionId(), null)

  // Failed retain keeps companion undisturbed; stale id cannot switch modes.
  failRetain = true
  assert.equal(entry.setMode('call', first.id), false)
  assert.equal(entry.getActiveCall()?.mode, 'companion')
  failRetain = false
  assert.equal(entry.setMode('call', first.id + 42), false)
  assert.equal(entry.getActiveCall()?.mode, 'companion')

  // Upgrading companion -> call (including incoming handoff via start) retains session and keeps the same id.
  const incoming = { async connected() {}, greet() {}, end() {} }
  assert.equal(entry.start('b', incoming), true)
  assert.equal(entry.getActiveCall()?.id, first.id)
  assert.equal(entry.getActiveCall()?.mode, 'call')
  assert.equal(entry.getActiveCall()?.incoming, incoming)
  assert.equal(entry.getActiveSessionId(), 'b')
  assert.equal(entry.getSnapshot()?.calling, true)
  assert.equal(entry.getSnapshot()?.companion, false)
  assert.equal(retained.length, 1)
  assert.equal(entry.start('b', undefined, 'companion'), false)

  // Stepping down call -> companion while docked on chat C follows C, releases retention, and clears activeSession.
  undockB()
  const undockC = entry.registerDock('c')
  assert.equal(entry.getActiveCall()?.sessionId, 'b')
  entry.getSnapshot().openCompanion()
  assert.equal(entry.getActiveCall()?.id, first.id)
  assert.equal(entry.getActiveCall()?.mode, 'companion')
  assert.equal(entry.getActiveCall()?.sessionId, 'c')
  assert.equal(entry.getActiveCall()?.incoming, undefined)
  assert.equal(released, 1)
  assert.equal(entry.getActiveSessionId(), null)
  assert.equal(entry.getSnapshot()?.companion, true)
  assert.deepEqual(activeHistory, ['b', null])

  entry.getSnapshot().close()
  assert.equal(entry.getActiveCall(), null)
  undockC()
  off()
})

test('companion-only docks expose the doll shortcut without auto-opening, calling, or retaining a microphone session', async () => {
  const { CallEntry } = await import('../src/client/call/call-manager.ts')
  const retained = []
  let released = 0
  const entry = new CallEntry({
    retain(id) {
      retained.push(id)
      return { sessionId: id, binding: { sessionId: id }, ready: Promise.resolve(), release() { released += 1 } }
    },
  })
  const off = entry.registerDock('a', { calls: false, companion: true })
  assert.equal(entry.getActiveCall(), null)
  assert.equal(entry.getSnapshot()?.callsEnabled, false)
  assert.equal(entry.getSnapshot()?.companionPreferred, true)
  assert.equal(entry.getSnapshot()?.companion, false)
  assert.equal(entry.getSnapshot()?.calling, false)

  entry.getSnapshot().openCompanion()
  const widget = entry.getActiveCall()
  assert.equal(widget?.mode, 'companion')
  assert.equal(entry.getSnapshot()?.companion, true)
  assert.equal(entry.start('a'), false)
  assert.equal(entry.setMode('call', widget.id), false)
  assert.equal(retained.length, 0)
  off()

  const unmount = entry.registerDock('b', { calls: false, companion: true })
  assert.equal(entry.getActiveCall().id, widget.id)
  assert.equal(entry.getActiveCall().sessionId, 'b')
  assert.equal(entry.getActiveSessionId(), null)
  assert.equal(retained.length, 0)

  entry.getSnapshot().close()
  assert.equal(entry.getActiveCall(), null)
  assert.equal(entry.getSnapshot()?.companion, false)
  assert.equal(entry.getSnapshot()?.companionPreferred, true)
  unmount()

  entry.registerDock('b', { calls: true, companion: true })
  assert.equal(entry.getActiveCall(), null)
  entry.getSnapshot().openCompanion()
  const reopened = entry.getActiveCall()
  assert.equal(reopened?.mode, 'companion')
  assert.equal(entry.setMode('call', reopened.id), true)
  assert.equal(entry.getActiveCall()?.id, reopened.id)
  assert.equal(entry.getActiveCall()?.mode, 'call')
  assert.equal(retained.length, 1)
  assert.equal(entry.setMode('companion', reopened.id), true)
  assert.equal(entry.getActiveCall()?.id, reopened.id)
  assert.equal(entry.getActiveCall()?.mode, 'companion')
  assert.equal(released, 1)
  entry.dispose()
})

test('right-edge drag docking applies rubber-band damping, preview hysteresis, unlatch threshold, and dock anchoring', async () => {
  const {
    CALL_DOCK_POINTER_EDGE_PX,
    CALL_DOCK_UNLATCH_PX,
    clampCallWindowPosition,
    resolveCallDragPosition,
    resolveDockedWindowPosition,
    shouldUnlatchDockedDrag,
  } = await import('../src/client/call/call-window-position.ts')

  const panel = { width: 224, height: 320 }
  const orb = { width: 96, height: 112 }
  const viewport = { width: 1280, height: 720, chromeTopInset: 40 }
  const maxLeft = viewport.width - panel.width - 8

  // Non-dockable drags stay strictly clamped with no preview.
  assert.deepEqual(
    resolveCallDragPosition({ left: 2000, top: 0 }, panel, viewport, { dockable: false, pointerX: 1279 }),
    { point: clampCallWindowPosition({ left: 2000, top: 0 }, panel, viewport), dockPreview: null },
  )

  // Inside the viewport: exact coordinates and no preview.
  assert.deepEqual(
    resolveCallDragPosition({ left: 600, top: 200 }, panel, viewport, { dockable: true, pointerX: 680 }),
    { point: { left: 600, top: 200 }, dockPreview: null },
  )

  // Small overshoot below threshold: rubber-band shift, still no preview.
  const slight = resolveCallDragPosition({ left: maxLeft + 10, top: 200 }, panel, viewport, { dockable: true, pointerX: 1200 })
  assert.ok(slight.point.left > maxLeft && slight.point.left < maxLeft + 10)
  assert.equal(slight.dockPreview, null)

  // Larger overshoot triggers preview and bounds rubber-band displacement.
  const maxOvershoot = Math.min(56, Math.max(20, Math.round(panel.width * 0.34)))
  const preview = resolveCallDragPosition({ left: maxLeft + 300, top: 200 }, panel, viewport, { dockable: true, pointerX: 1260 })
  assert.ok(preview.point.left > maxLeft && preview.point.left <= maxLeft + maxOvershoot)
  assert.equal(preview.dockPreview, 'right')

  // Pointer near the right edge strip also triggers preview even with tiny overshoot.
  const edgeTrigger = resolveCallDragPosition(
    { left: maxLeft + 2, top: 200 },
    panel,
    viewport,
    { dockable: true, pointerX: viewport.width - CALL_DOCK_POINTER_EDGE_PX },
  )
  assert.equal(edgeTrigger.dockPreview, 'right')

  // Hysteresis retains preview slightly below the entry threshold, then clears once pulled back further.
  const retained = resolveCallDragPosition({ left: maxLeft + 20, top: 200 }, panel, viewport, { dockable: true, wasPreview: true })
  assert.equal(retained.dockPreview, 'right')
  const released = resolveCallDragPosition({ left: maxLeft + 10, top: 200 }, panel, viewport, { dockable: true, wasPreview: true })
  assert.equal(released.dockPreview, null)

  // Unlatch threshold only fires when docked and dragged leftward far enough.
  assert.equal(shouldUnlatchDockedDrag(1200, 1200, 'right'), false)
  assert.equal(shouldUnlatchDockedDrag(1200, 1200 - (CALL_DOCK_UNLATCH_PX - 1), 'right'), false)
  assert.equal(shouldUnlatchDockedDrag(1200, 1200 - CALL_DOCK_UNLATCH_PX, 'right'), true)
  assert.equal(shouldUnlatchDockedDrag(1200, 1100, null), false)

  // Docked anchoring: compact bar sits flush against the right edge; expanded character sits at maxLeft.
  assert.deepEqual(resolveDockedWindowPosition(0, { width: 24, height: 64 }, viewport, true), { left: 1256, top: 40 })
  assert.deepEqual(resolveDockedWindowPosition(999, orb, viewport, true), { left: 1184, top: 600 })
  assert.deepEqual(resolveDockedWindowPosition(180, panel, viewport, false), { left: maxLeft, top: 180 })

  // Bottom-flush anchoring removes invisible footer/padding gap for docked and companion character modes.
  assert.deepEqual(
    resolveDockedWindowPosition(999, panel, viewport, false, { bottomInset: 96, flushBottom: true }),
    { left: maxLeft, top: 496 },
  )
  assert.deepEqual(
    clampCallWindowPosition({ left: 400, top: 999 }, panel, viewport, { bottomInset: 24, flushBottom: true }),
    { left: 400, top: 424 },
  )
  const bottomFlushDrag = resolveCallDragPosition(
    { left: maxLeft + 200, top: 999 },
    panel,
    viewport,
    { dockable: true, pointerX: 1260, dockBottomInset: 96 },
  )
  assert.equal(bottomFlushDrag.dockPreview, 'right')
  assert.equal(bottomFlushDrag.point.top, 496)
})

test('call window avoids the sidebar column and springs back to the content area after leftward drag', async () => {
  const {
    clampCallWindowPosition,
    clampSidebarInset,
    findCallSidebar,
    readCallViewport,
    resolveCallDragPosition,
    resolveCallWindowPosition,
    sidebarInsetOf,
  } = await import('../src/client/call/call-window-position.ts')

  assert.equal(clampSidebarInset(undefined), 0)
  assert.equal(clampSidebarInset(-12), 0)
  assert.equal(clampSidebarInset(Number.NaN), 0)
  assert.equal(clampSidebarInset(280), 280)

  const makeSidebarDoc = ({ width = 280, right = width, drawer = false, visibility = 'visible' } = {}) => {
    const frame = { hasAttribute: name => drawer && name === 'data-sidebar-drawer' }
    const sidebarCol = {
      parentElement: frame,
      getBoundingClientRect: () => ({ left: right - width, right, width, height: 900, top: 0, bottom: 900 }),
      ownerDocument: { defaultView: { getComputedStyle: () => ({ visibility }) } },
    }
    const sidebarSlot = { parentElement: sidebarCol }
    return {
      documentElement: null,
      querySelector: selector => selector === '[data-slot="sidebar"]' ? sidebarSlot : null,
      sidebarCol,
    }
  }

  const expandedDoc = makeSidebarDoc({ width: 280, right: 280.4 })
  assert.equal(findCallSidebar(expandedDoc), expandedDoc.sidebarCol)
  assert.equal(sidebarInsetOf(expandedDoc), 281)
  assert.deepEqual(readCallViewport({ innerWidth: 1440, innerHeight: 900, document: expandedDoc }),
    { width: 1440, height: 900, chromeTopInset: 0, sidebarInset: 281 })

  // Collapsed desktop sidebar (0px), collapsed Web icon rail (56px), drawer mode, and hidden sidebar.
  assert.equal(sidebarInsetOf(makeSidebarDoc({ width: 0, right: 0 })), 0)
  assert.equal(sidebarInsetOf(makeSidebarDoc({ width: 56, right: 56 })), 56)
  assert.equal(sidebarInsetOf(makeSidebarDoc({ width: 280, right: 280, drawer: true })), 0)
  assert.equal(sidebarInsetOf(makeSidebarDoc({ width: 280, right: 280, visibility: 'hidden' })), 0)
  assert.equal(sidebarInsetOf(null), 0)

  // Fallback to [data-slot="main"] parent container when [data-slot="sidebar"] is absent.
  const mainPanel = { getBoundingClientRect: () => ({ left: 264, right: 1440, width: 1176, height: 900, top: 0, bottom: 900 }) }
  const mainOnlyDoc = { querySelector: selector => selector === '[data-slot="main"]' ? { parentElement: mainPanel } : null }
  assert.equal(findCallSidebar(mainOnlyDoc), mainPanel)
  assert.equal(sidebarInsetOf(mainOnlyDoc), 264)

  const panel = { width: 224, height: 320 }
  const viewport = { width: 1440, height: 900, chromeTopInset: 40, sidebarInset: 280 }
  const minLeft = 280 + 8

  // Initial placement without composer centers inside the content area rather than the full viewport.
  assert.deepEqual(resolveCallWindowPosition(panel, viewport), { left: 748, top: 310 })
  // Clamping keeps the window out of the sidebar.
  assert.deepEqual(clampCallWindowPosition({ left: 40, top: 200 }, panel, viewport), { left: minLeft, top: 200 })
  // Ultra-narrow viewport never pushes the panel off the right edge.
  assert.deepEqual(
    clampCallWindowPosition({ left: 10, top: 200 }, panel, { width: 420, height: 720, sidebarInset: 280 }),
    { left: 188, top: 200 },
  )

  // Dragging into the sidebar applies elastic resistance (both dockable and non-dockable), and release clamps back to content area.
  for (const dockable of [true, false]) {
    const pulled = resolveCallDragPosition({ left: 120, top: 200 }, panel, viewport, { dockable, pointerX: 160 })
    assert.equal(pulled.dockPreview, null)
    assert.ok(pulled.point.left < minLeft && pulled.point.left >= 8, `expected elastic dip into sidebar, got ${pulled.point.left}`)
    const settled = clampCallWindowPosition(pulled.point, panel, viewport)
    assert.equal(settled.left, minLeft)
  }

  // Collapsed Web icon rail (56px) caps left elastic dip at the viewport edge (8px).
  const railViewport = { width: 1280, height: 720, sidebarInset: 56 }
  const railPull = resolveCallDragPosition({ left: -200, top: 180 }, panel, railViewport, { dockable: true })
  assert.ok(railPull.point.left >= 8 && railPull.point.left < 64)
  assert.equal(clampCallWindowPosition(railPull.point, panel, railViewport).left, 64)

  // Without a sidebar, leftward drag stays strictly at the viewport edge.
  const noSidebarViewport = { width: 1280, height: 720, sidebarInset: 0 }
  assert.equal(resolveCallDragPosition({ left: -200, top: 180 }, panel, noSidebarViewport, { dockable: true }).point.left, 8)
})
