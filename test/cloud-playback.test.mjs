import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import './support/host-fixtures.mjs'

const { resolveTtsSettings } = await import('../src/shared.ts')
const { streamPcmAudio } = await import('../src/pcm-stream.ts')
const { LiveSpeechController } = await import('../src/client/playback/live-speech-controller.ts')
const { LocalSpeechController } = await import('../src/client/playback/local-speech-controller.ts')
const { PlaybackController } = await import('../src/client/playback/playback-controller.ts')
const { RealtimeSpeechSession } = await import('../src/client/playback/realtime-speech-session.ts')
const { handleReadAloudClick, playCompletedReply } = await import('../src/client/playback/read-aloud-playback.ts')
const { fallbackReason, requestCloudAudio } = await import('../src/client/playback/cloud-synthesis.ts')

const breeze = { provider: 'breeze', voice: 'voice-60' }
const pcm = () => new Response(new Uint8Array([1, 2, 3, 4]), { headers: { 'content-type': 'application/octet-stream' } })
const failure = (status, error = 'breeze-api-error', upstreamCode) =>
  Response.json({ error, upstreamCode, message: 'private provider detail' }, { status })

function playbackFixture(t, options = {}) {
  const utterances = [], notices = [], states = []
  const speechSynthesis = {
    getVoices: () => [{ voiceURI: 'system', lang: 'zh-CN' }],
    speak: utterance => utterances.push(utterance),
    cancel() {},
  }
  for (const [name, value] of Object.entries({
    window: { speechSynthesis, setTimeout, clearTimeout },
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text } },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : Reflect.deleteProperty(globalThis, name))
  }
  const settings = resolveTtsSettings({
    provider: 'breeze', breezeEnabled: true, breezeVoice: breeze.voice, localSpeechMode: 'auto',
    readScope: 'full', savingReplay: false, ...options,
  })
  const live = new LiveSpeechController()
  const local = new LocalSpeechController()
  const playback = new PlaybackController()
  for (const controller of [live, local, playback]) controller.activateSession('s')
  live.configure(settings)
  live.setStateChangeListener((id, mid, status, error) => states.push({ status, error }))
  const stopListening = local.subscribeFallback((reason, engine) => notices.push({ reason, engine }))
  t.after(async () => {
    stopListening()
    local.dispose()
    playback.dispose()
    await live.dispose()
  })
  const request = { sessionId: 's', messageId: 'm', turn: 1, text: '这是一次语音测试。', apiKeySupported: true, settings, live, local, playback }
  return { request, utterances, notices, states }
}

test('only a ready matching engine overrides a stale negative API key event', async t => {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { useApiKeySupported } = await import('../src/client/conversation/api-key-status.ts')
  const { apiKeyStatusStore } = await import('../src/client/settings/api-key-status-store.ts')
  const { engineStateStore } = await import('../src/client/engine-state.ts')
  let status = 'missing'
  const engine = { provider: 'breeze', ready: true }
  t.mock.method(engineStateStore, 'getSnapshot', () => ({ status: 'ready', engine }))
  t.mock.method(apiKeyStatusStore, 'getSnapshot', () => status)
  const KeyStatus = ({ provider }) => String(useApiKeySupported(true, provider))
  const result = provider => renderToStaticMarkup(createElement(KeyStatus, { provider }))
  assert.equal(result('breeze'), 'true')
  assert.equal(result('fish'), 'false')
  engine.ready = false
  assert.equal(result('breeze'), 'false')
  status = 'unavailable'
  assert.equal(result('breeze'), 'null')
})

test('a transient failure before any PCM retries the identical Breeze request just once', async t => {
  const bodies = [], audio = []
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    bodies.push(JSON.parse(init.body))
    return bodies.length === 1 ? failure(503) : pcm()
  })
  await streamPcmAudio('test', new AbortController().signal, data => audio.push([...data]), breeze)
  assert.deepEqual(bodies, [{ text: 'test', ...breeze }, { text: 'test', ...breeze }])
  assert.deepEqual(audio, [[1, 2, 3, 4]])
})

test('Shift regeneration skips a stale missing-key result and reports the fallback only when it speaks', async t => {
  const { request, utterances, notices } = playbackFixture(t, { savingReplay: true })
  const bodies = []
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    bodies.push(JSON.parse(init.body))
    return failure(401)
  })
  handleReadAloudClick({ ...request, bypassArchive: true, apiKeySupported: false }, {
    sessionId: 's', messageId: 'm', source: 'complete', status: 'paused', fromArchive: true,
  })
  await tick()
  assert.equal(bodies.length, 1)
  assert.equal(bodies[0].provider, 'breeze')
  assert.equal(bodies[0].voice, breeze.voice)
  assert.equal(utterances.length, 1)
  assert.deepEqual(notices, [])
  utterances[0].onstart()
  assert.deepEqual(notices, [{ reason: 'auth', engine: 'browser' }])
  utterances[0].onend()
  await tick()
})

test('real-time speech retries a network failure once and announces a single switch for the turn', async t => {
  const { request, notices, utterances } = playbackFixture(t)
  let attempts = 0
  t.mock.method(globalThis, 'fetch', async () => { attempts++; throw new TypeError('network') })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const speech = new RealtimeSpeechSession(request.live, request.local)
  speech.activate('s')
  speech.configure({ localSpeechMode: 'auto', apiKeySupported: true, readScope: 'full' })
  const finishStep = step => {
    speech.observe('s', 1, step, request.text)
    speech.finish('s', { turn: 1, step, messageId: 'm' + step, text: request.text, interrupted: false })
  }
  finishStep(0)
  await tick()
  assert.equal(attempts, 1)
  assert.equal(utterances.length, 0)
  t.mock.timers.tick(500)
  await tick()
  assert.equal(attempts, 2)
  assert.equal(utterances.length, 1)
  utterances[0].onstart()
  utterances[0].onend()
  await tick()
  finishStep(1)
  await tick()
  assert.equal(utterances.length, 2)
  utterances[1].onstart()
  utterances[1].onend()
  assert.equal(attempts, 2)
  assert.deepEqual(notices, [{ reason: 'network', engine: 'browser' }])
})

test('a canceled backoff never submits another request or starts a local voice', async t => {
  const { request, utterances, notices } = playbackFixture(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const fetch = t.mock.method(globalThis, 'fetch', async () => failure(504))
  playCompletedReply(request, true)
  await tick()
  request.live.cancelSession('s')
  t.mock.timers.tick(500)
  await tick()
  assert.equal(fetch.mock.callCount(), 1)
  assert.deepEqual(utterances, [])
  assert.deepEqual(notices, [])
})

test('a stream that breaks after PCM never repeats the segment or switches to local speech', async t => {
  const { request, utterances, notices, states } = playbackFixture(t)
  const data = JSON.stringify({ choices: [{ delta: { audio: { data: 'AQIDBA==' } } }] })
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('data: ' + data + '\n\n'))
  const chunks = []
  t.mock.method(request.live.audio, 'enqueueBytes', async bytes => { chunks.push([...bytes]) })
  playCompletedReply(request, true)
  await tick()
  assert.deepEqual(chunks, [[1, 2, 3, 4]])
  assert.equal(fetch.mock.callCount(), 1)
  assert.deepEqual(states.at(-1), { status: 'error', error: 'stream-incomplete' })
  assert.deepEqual(utterances, [])
  assert.deepEqual(notices, [])
})

test('a later tool step failing after streamed audio does not replay the turn in a different voice', async t => {
  const { request, utterances, notices, states } = playbackFixture(t)
  const speech = new RealtimeSpeechSession(request.live, request.local)
  speech.activate('s')
  speech.configure({ localSpeechMode: 'auto', apiKeySupported: true, readScope: 'full' })
  const chunks = []
  t.mock.method(request.live.audio, 'enqueueBytes', async bytes => { chunks.push([...bytes]) })
  const fetch = t.mock.method(globalThis, 'fetch', async () => chunks.length ? failure(401) : pcm())
  for (const step of [0, 1]) {
    speech.observe('s', 1, step, request.text)
    speech.finish('s', { turn: 1, step, messageId: 'm' + step, text: request.text, interrupted: false })
    await tick()
  }
  assert.deepEqual(chunks, [[1, 2, 3, 4]])
  assert.equal(fetch.mock.callCount(), 2)
  assert.deepEqual(states.at(-1), { status: 'error', error: 'api-key-rejected' })
  assert.deepEqual(utterances, [])
  assert.deepEqual(notices, [])
})

test('disabled local speech, engine changes and cancellations never trigger a fallback', async t => {
  const { request, utterances, notices, states } = playbackFixture(t)
  for (const [mode, status, error] of [
    ['disabled', 401, 'api-key-rejected'], ['auto', 409, 'speech-engine-changed'], ['auto', 499, 'tts-canceled'],
  ]) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => failure(status, error))
    playCompletedReply({ ...request, settings: { ...request.settings, localSpeechMode: mode } }, true)
    await tick()
    assert.equal(fetch.mock.callCount(), 1)
    assert.deepEqual(states.at(-1), { status: 'error', error })
    assert.deepEqual(utterances, [])
    assert.deepEqual(notices, [])
    fetch.mock.restore()
  }
})

test('missing credentials, rate limits, authentication and exhausted quota are not transient', async t => {
  for (const [status, code, upstream, reason] of [
    [409, 'api-key-not-configured', undefined, 'credentials'],
    [403, 'breeze-api-error', undefined, 'auth'],
    [402, 'breeze-api-error', undefined, 'quota'],
    [403, 'breeze-api-error', 'insufficient_balance', 'quota'],
    [429, 'breeze-api-error', 'insufficient_quota', 'quota'],
    [429, 'breeze-api-error', undefined, 'rate'],
    [400, 'voice-required', undefined, 'voice'],
  ]) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => failure(status, code, upstream))
    await assert.rejects(requestCloudAudio('/tts', breeze, new AbortController().signal, res => res.blob()), error => {
      assert.equal(fallbackReason(error), reason)
      assert.doesNotMatch(error.message, /private/)
      return true
    })
    assert.equal(fetch.mock.callCount(), 1)
    fetch.mock.restore()
  }
})

test('complete and segmented playback carry the failure reason and respect the cloud-only policy', async t => {
  const { request } = playbackFixture(t)
  const calls = []
  const fetch = t.mock.method(globalThis, 'fetch', async () => failure(429))
  for (const play of ['toggle', 'segmented']) {
    const controller = request.playback
    await controller[play]('s', 'm', request.text, false, reason => calls.push([play, reason]))
    await controller[play]('s', 'm', request.text, false)
    assert.equal(controller.getSnapshot().status, 'error')
    assert.equal(controller.getSnapshot().error, 'rate-limited')
  }
  assert.equal(fetch.mock.callCount(), 4)
  assert.deepEqual(calls, [['toggle', 'rate'], ['segmented', 'rate']])
})

test('explicit local-first playback never claims a cloud failure', async t => {
  const { request, utterances, notices } = playbackFixture(t, { localSpeechMode: 'local-first' })
  const fetch = t.mock.method(globalThis, 'fetch', async () => failure(401))
  playCompletedReply(request, false)
  await tick()
  assert.equal(utterances.length, 1)
  utterances[0].onstart()
  utterances[0].onend()
  assert.deepEqual(notices, [])
  assert.equal(fetch.mock.callCount(), 0)
})
