import assert from 'node:assert/strict'
import test from 'node:test'
import './support/host-fixtures.mjs'

const { resolveTtsSettings } = await import('../src/shared.ts')

test('manual and live requests respect configured text limits for every built-in provider', async () => {
  const { splitSelectionSegments } = await import('../src/client/playback/playback-helpers.ts')
  const { ttsSelection } = await import('../src/types/providers.ts')
  const { prepareSpeechText } = await import('../src/host/complete-synthesis.ts')
  const text = '这一小段文字没有标点'.repeat(18)
  for (const provider of ['xiaomi', 'fish', 'breeze', 'doubao']) {
    const settings = resolveTtsSettings({ provider, maxTextLength: 100, breezeEnabled: true })
    for (const prepared of [true, false]) {
      const parts = splitSelectionSegments(text, ttsSelection(settings), 100, prepared)
      assert.equal(parts.length, 2)
      assert.equal(parts.map(part => prepareSpeechText(settings, part)).join(''), text)
    }
  }
})

test('message playback, streaming and dsh-Go use the same excerpt range', async t => {
  const { handleReadAloudClick, playCompletedReply } = await import('../src/client/playback/read-aloud-playback.ts')
  const { nativeReadingText } = await import('../src/host/dsh-go.ts')
  const { applyTtsLivePlaybackScope, prepareProviderTtsText, TtsFirstSegmentLimiter } = await import('../src/shared.ts')
  t.mock.method(Math, 'random', () => 0)

  const first = `${'甲'.repeat(170)}。`
  const longTail = `${'乙'.repeat(180)}。`
  const playback = { configure() {}, cancelPlayback() {}, beginReplyPreparation: () => () => true }
  const live = { configure() {}, cancelSession() {} }
  const spoken = []
  const local = { playCompleted(_session, _message, text) { spoken.push(text) } }
  for (const provider of ['xiaomi', 'doubao', 'fish', 'breeze']) {
    const settings = resolveTtsSettings({ provider, breezeEnabled: true, readScope: 'smart', localSpeechMode: 'local-first' })
    const prepared = (text) => prepareProviderTtsText(text, settings, true)
    for (const tail of [longTail, '短结语。']) {
      const text = first + tail
      const request = { sessionId: 'session', messageId: 'message', text, settings, playback, live, local }
      handleReadAloudClick(request, { status: 'idle', source: null })
      playCompletedReply(request, true)
      const [manual, automatic] = spoken.splice(0)
      assert.equal(manual, automatic, provider)
      assert.equal(manual, nativeReadingText(text, settings), provider)
      assert.ok(manual.startsWith(prepared(first)), provider)
      assert.ok(!manual.includes(tail.slice(0, 3)), provider)
      assert.equal(manual.includes('后面还有内容'), tail === longTail, provider)

      const limiter = new TtsFirstSegmentLimiter()
      assert.equal(applyTtsLivePlaybackScope(prepared(first), 'smart', limiter, false, undefined, false), prepared(first))
      assert.equal(applyTtsLivePlaybackScope(prepared(text), 'smart', limiter, true, undefined, false), manual)
      assert.equal(nativeReadingText(text, { ...settings, readScope: 'full' }), prepared(text))
    }
  }
})

test('provider splitting preserves speech tags, decimals, punctuation and graphemes', async () => {
  const { splitProviderText } = await import('../src/text/split-provider-text.ts')
  for (const [token, tags] of [['[轻笑]', true], ['（温柔）', true], ['<smile>', ['<smile>', '<sm']], ['12.34', []], ['👨‍👧', []], ['e\u0301', []], ['1️⃣', []]]) {
    const value = '你好世界再见呀' + token + '早上好'
    const parts = splitProviderText(value, 8, tags)
    assert.equal(parts.join(''), value)
    assert.ok(parts.every(part => part.length <= 8))
    assert.ok(parts.some(part => part.includes(token)))
  }
  assert.deepEqual(splitProviderText('第一句话。第二句话。', 7), ['第一句话。', '第二句话。'])
  assert.throws(() => splitProviderText('[轻笑]', 3, true), /text-too-long/)
  assert.throws(() => splitProviderText('abc', 0), /invalid-text-limit/)
})

test('a segmented preview saves the entire recording once across different WAV sample rates', async t => {
  const { PreviewPlayer } = await import('../src/client/playback/preview-player.ts')
  const { engineStateStore } = await import('../src/client/engine-state.ts')
  const { encodeWavMono16, decodeWavMono16 } = await import('../src/host/wav-stitcher.ts')
  const saved = []
  const player = new PreviewPlayer(() => {}, { stopReplay() {}, add(entry) { saved.push(entry) } })
  assert.equal(player.canReplay(), false)
  const played = []
  const original = globalThis.Audio
  const engine = engineStateStore.getSnapshot()
  t.after(async () => {
    await player.dispose()
    if (original) globalThis.Audio = original
    else delete globalThis.Audio
    engineStateStore.publish(engine.status, engine.engine)
  })
  globalThis.Audio = class {
    async play() { played.push(this); setImmediate(() => this.onended?.()) }
    pause() {}
    load() {}
    removeAttribute() {}
  }
  engineStateStore.accept({ revision: 12, provider: 'external:test', name: 'Example', ready: true, formats: ['wav'], streaming: false, maxTextLength: 15 })
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    requests.push(JSON.parse(init.body).text)
    assert.equal(player.getRecording(), null)
    const rate = requests.length === 1 ? 16000 : 24000
    return new Response(encodeWavMono16(new Int16Array(rate / 100).fill(requests.length), rate))
  })
  const text = '这是一段测试文字'.repeat(3)
  await player.play(text, resolveTtsSettings({ localSpeechMode: 'disabled', voiceRate: 1.4 }))
  assert.equal(player.getView().status, 'idle')
  assert.equal(requests.length, 2)
  assert.equal(requests.join(''), text)
  assert.equal(saved.length, 1)
  const recording = player.getRecording()
  assert.equal(recording.text, text)
  assert.equal(saved[0].blob, recording.blob)
  const { samples } = decodeWavMono16(Buffer.from(await recording.blob.arrayBuffer()))
  assert.deepEqual(samples, new Int16Array(480).fill(1).fill(2, 240))
  player.stop()
  player.rejectPreview('mimo', 'save-key-first')
  assert.equal(player.canReplay(), true)
  const urls = t.mock.method(URL, 'createObjectURL')
  await player.replay()
  assert.equal(urls.mock.calls[0].arguments[0], recording.blob)
  assert.equal(played.length, 3)
  assert.equal(played.at(-1).playbackRate, 1.4)
  assert.equal(requests.length, 2)
  assert.equal(saved.length, 1)
  assert.deepEqual(player.getView(), { status: 'idle', source: 'external', error: null })
  const pending = player.replay()
  player.stop()
  await pending
  assert.equal(player.getRecording(), recording)
  assert.equal(player.getView().source, null)
})

test('replay respects cloud speed and a new MOSS preview replaces the last audio', async t => {
  const { PreviewPlayer } = await import('../src/client/playback/preview-player.ts')
  const player = new PreviewPlayer(() => {})
  const { window, Audio } = globalThis
  t.after(async () => {
    await player.dispose()
    if (window) globalThis.window = window
    else delete globalThis.window
    if (Audio) globalThis.Audio = Audio
    else delete globalThis.Audio
  })
  globalThis.window = { setTimeout, clearTimeout }
  const rates = []
  globalThis.Audio = class {
    async play() { rates.push(this.playbackRate); setImmediate(() => this.onended?.()) }
    pause() {}
    load() {}
    removeAttribute() {}
  }
  const fetch = t.mock.method(globalThis, 'fetch', async (_, init) => new Response(JSON.parse(init.body).text))
  const settings = resolveTtsSettings({ provider: 'breeze', breezeEnabled: true, voiceRate: 1.5, localSpeechMode: 'disabled' })
  await player.play('云端', settings)
  await player.replay()
  assert.deepEqual(rates, [1, 1])
  await player.play('本地', { ...settings, localSpeechMode: 'local-first', localVoiceEngine: 'moss', mossBaseURL: 'http://localhost', mossVoice: 'demo' })
  assert.deepEqual(player.getView(), { status: 'idle', source: 'local', error: null })
  assert.equal(await player.getRecording().blob.text(), '本地')
  await player.replay()
  assert.deepEqual(rates, [1, 1, 1.5, 1.5])
  assert.equal(fetch.mock.callCount(), 2)
})

test('browser replay keeps the last completed text, voice and rate across canceled previews', async t => {
  const { PreviewPlayer } = await import('../src/client/playback/preview-player.ts')
  const player = new PreviewPlayer(() => {})
  const voices = [{ voiceURI: 'first', lang: 'zh-CN' }, { voiceURI: 'second', lang: 'en-US' }]
  const spoken = []
  const { window, SpeechSynthesisUtterance } = globalThis
  t.after(async () => {
    await player.dispose()
    if (window) globalThis.window = window
    else delete globalThis.window
    if (SpeechSynthesisUtterance) globalThis.SpeechSynthesisUtterance = SpeechSynthesisUtterance
    else delete globalThis.SpeechSynthesisUtterance
  })
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
  globalThis.window = { speechSynthesis: {
    getVoices: () => voices, cancel() {},
    speak(utterance) { spoken.push(utterance); utterance.onstart(); setImmediate(() => utterance.onend?.()) },
  } }
  const settings = resolveTtsSettings({ localSpeechMode: 'local-first', localVoiceURI: 'first', voiceRate: 1.3 })
  await player.play('保留这句', settings)
  assert.equal(player.canReplay(), true)
  assert.equal(player.getRecording(), null)
  const canceled = player.play('第二句', { ...settings, localVoiceURI: 'second', voiceRate: 1.8 })
  player.stop()
  await canceled
  await player.replay()
  assert.equal(spoken.length, 3)
  assert.equal(spoken[2].text, '保留这句')
  assert.equal(spoken[2].voice, voices[0])
  assert.equal(spoken[2].rate, 1.3)
  assert.equal(player.getView().status, 'idle')
  await player.dispose()
  assert.equal(player.canReplay(), false)
})

test('engine windows ignore superseded responses and clean up in-flight fetches on close', async t => {
  const { EngineStateStore } = await import('../src/client/engine-state.ts')
  const saved = globalThis.EventSource
  const windows = [], requests = []
  globalThis.EventSource = class {
    constructor(url) { assert.match(url, /changes=1/); windows.push(this) }
    close() { this.closed = true }
  }
  t.after(() => { if (saved) globalThis.EventSource = saved; else delete globalThis.EventSource })
  t.mock.method(globalThis, 'fetch', (_, { signal }) => {
    const request = Promise.withResolvers()
    requests.push({ ...request, signal })
    return request.promise
  })
  const stores = [new EngineStateStore(), new EngineStateStore()]
  const stops = stores.map(store => store.start())
  const send = revision => windows.forEach(window => window.onmessage({ data: JSON.stringify({ revision }) }))
  const resolve = (index, revision) => requests[index].resolve(Response.json({
    provider: 'xiaomi', revision, name: 'Test', formats: ['wav'], maxTextLength: 100, ready: true, streaming: true,
  }))
  send(1)
  send(2)
  assert.ok(requests.slice(0, 2).every(request => request.signal.aborted))
  resolve(2, 2); resolve(3, 2); resolve(0, 1); resolve(1, 1)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(stores.map(store => store.getSnapshot().engine.revision), [2, 2])
  send(2)
  assert.equal(requests.length, 4)
  send(3)
  stops.forEach(stop => stop())
  assert.ok(requests.slice(-2).every(request => request.signal.aborted))
  assert.ok(windows.every(window => window.closed))
})

test('draft edits during a pending save survive host acknowledgement, including reverting to the old value', async () => {
  const { editDraft, editOpenApiTokenDraft, pruneDraftEdits, EMPTY_DRAFT } = await import('../src/client/settings/draft.ts')
  const { saveSettingsDraft } = await import('../src/client/settings/save-settings.ts')
  const value = resolveTtsSettings({ voiceVolume: 0.6, voiceRate: 1 })
  const baseline = { accepted: field => value[field], overridden: () => false }
  const pending = Promise.withResolvers()
  const scope = {
    getSnapshot: () => ({ value, user: {}, base: {}, revision: 42 }),
    mutate(ops, revision) {
      assert.equal(revision, 42)
      assert.deepEqual(ops.map(op => op.path[0]).sort(), ['openApiToken', 'voiceRate', 'voiceVolume'])
      return pending.promise
    },
  }
  const saved = editOpenApiTokenDraft(editDraft(EMPTY_DRAFT, { voiceVolume: 0.4, voiceRate: 1.2 }, 'set', baseline), 'token-one')
  const saving = saveSettingsDraft(scope, { ...value, ...saved.values }, saved.changes, saved.keys, false, saved.openApiToken)
  const edited = editOpenApiTokenDraft(editDraft(saved, { voiceVolume: 0.6 }, 'set', baseline, true), 'token-two')
  pending.resolve(true)
  await saving
  const next = pruneDraftEdits(edited, saved.changes)
  assert.deepEqual(next.values, { voiceVolume: 0.6 })
  assert.equal(next.openApiToken, 'token-two')
  assert.deepEqual(Object.keys(next.changes).sort(), ['openApiToken', 'voiceVolume'])
  await assert.rejects(saveSettingsDraft({ ...scope, mutate: async () => false }, { ...value, ...saved.values }, saved.changes, saved.keys, false, saved.openApiToken), { code: 'host-rejected' })
})

test('streamed text waits for a complete external tag or decimal before cutting a chunk', async () => {
  const { takeStreamChunk } = await import('../src/client/playback/stream-progress.ts')
  assert.equal(takeStreamChunk('一二<笑', 3, ['<笑声>']), '')
  assert.equal(takeStreamChunk('一二<笑声>三', 3, ['<笑声>']), '一二<笑声>')
  assert.equal(takeStreamChunk('一二12.36三', 3), '一二12.36')
})
