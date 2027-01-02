import assert from 'node:assert/strict'
import { mkdtempDisposable, readFile, unlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import manifest from '../package.json' with { type: 'json' }
import { serveRoutes } from './support/host-fixtures.mjs'

// The bundled host resolves its data directory at import time.
const home = await mkdtempDisposable(join(tmpdir(), 'dsh-go-reading-'))
after(() => home.remove())
const homeKey = process.platform === 'win32' ? 'USERPROFILE' : 'HOME'
const previousHome = process.env[homeKey]
process.env[homeKey] = home.path
assert.equal(homedir(), home.path)
const { apply, Config, readConfig } = await import('../lib/index.js')
if (previousHome === undefined) delete process.env[homeKey]
else process.env[homeKey] = previousHome

const { ArchiveDiskStore } = await import('../src/host/archive-store.ts')
const { registerArchiveRoutes } = await import('../src/host/archive-routes.ts')
const { registerDshGo } = await import('../src/host/dsh-go.ts')
const { encodeWavMono16 } = await import('../src/host/wav-stitcher.ts')
const { TTS_ARCHIVE_AUDIO_ROUTE, TTS_ARCHIVE_LIST_ROUTE } = await import('../src/constants.ts')
const archive = new ArchiveDiskStore({ root: join(home.path, '.dsh-xiaomi-tts', 'archive') })

const scope = { backend: 'dsh', sessionId: 'one', messageId: 'reply' }

function mobile(t, config = {}, recording) {
  const handlers = new Map()
  const register = (id, handler) => {
    assert.ok(!handlers.has(id))
    handlers.set(id, handler)
    return () => handlers.delete(id)
  }
  const dshGo = { on: register, media: register, micro: register, onCapability: handler => register('events', handler) }
  const speech = {
    capabilities: () => ({
      provider: 'external:test', formats: ['mp3'], providers: [],
      engine: { provider: 'external:test', revision: 1, ready: true, maxTextLength: 512 },
    }),
    prepareSynthesis: options => ({ ...options, configFingerprint: 'original' }),
    synthesize: t.mock.fn(async request => ({ data: Buffer.from(request.text), durationMs: 1600 })),
  }
  const disposers = []
  const services = { dshGo, speechSynthesis: speech }
  const ctx = {
    inject(deps, fn) { if (deps.every(name => name in services)) fn(ctx) },
    get: name => services[name],
    effect: setup => disposers.push(setup()),
    dshGo,
  }
  const dispose = () => { while (disposers.length) disposers.pop()() }
  t.after(dispose)
  const settings = Config({ readScope: 'full', ...config })
  if (recording) {
    disposers.push(registerDshGo({ dshGo, getSpeech: () => services.speechSynthesis, current: () => readConfig(settings), ...recording }))
  } else {
    apply(ctx, settings)
  }
  return {
    services, speech, handlers, dispose,
    read: (message, at = scope) => handlers.get('read')({ ...at, message }, { locale: 'en' }),
    media: (key, at = scope, signal = new AbortController().signal) => handlers.get('speech')(at, { key, signal }),
    subscribe: (emit, at = scope) => handlers.get('caption').data(at, emit),
    notify: (instance, event, at = scope) => handlers.get('events')(at, { instance, event }),
  }
}

test('native form groups providers without moving live values, duplicating fields or exposing secrets', () => {
  const form = Config.toJSON()
  const root = form.refs[form.uid]
  assert.equal(Config.type, 'object')
  assert.equal(root.type, 'intersect')
  const [general, ...groups] = root.list.map(id => form.refs[id])
  const visible = section => Object.keys(section.dict).filter(key => !form.refs[section.dict[key]].meta.hidden)
  assert.deepEqual(visible(general).sort(), ['maxTextLength', 'provider', 'readScope', 'savingReplay', 'showReadingCaptions', 'voiceRate'])
  assert.deepEqual(groups.map(group => group.meta.description.en), ['Xiaomi MiMo', 'Doubao', 'Fish Audio', 'Breeze'])
  assert.deepEqual(groups.map(group => visible(group).length), [4, 5, 3, 4])
  const labels = key => Config.dict[key].list.map(item => form.refs[item.uid].meta.description.zh)
  assert.deepEqual(labels('provider'), ['小米', '豆包', '鱼声', 'Breeze'])
  assert.ok(labels('readScope').includes('切片'))
  const allKeys = []
  for (const section of [general, ...groups]) {
    if (section !== general) assert.equal(section.meta.collapse, true)
    for (const [key, id] of Object.entries(section.dict)) {
      allKeys.push(key)
      assert.equal(form.refs[id].meta.volatile, true)
      assert.equal(id, Config.dict[key].uid)
      if (form.refs[id].meta.role === 'secret') assert.equal(form.refs[id].meta.hidden, true)
    }
  }
  assert.deepEqual(allKeys.sort(), Object.keys(Config.dict).sort())
  const config = Config({ showReadingCaptions: true, voice: 'saved voice', fishEnabled: false })
  assert.equal(readConfig(config).voice, 'saved voice')
  assert.equal(config.showReadingCaptions.get(), true)
  assert.equal(config.fishEnabled.get(), false)
  for (let i = 0; i < 20; i++) assert.deepEqual(Config.toJSON(), form)
})

test('the native menu starts independently and resolves the live speech service only on demand', async t => {
  const [action] = manifest.dshGo.contributes['message.actions']
  assert.deepEqual(action.backends, ['*'])
  assert.deepEqual(action.requires, ['audio'])
  const host = mobile(t)
  delete host.services.speechSynthesis
  assert.match((await host.read('Hi')).toast, /not ready/)
  host.services.speechSynthesis = host.speech
  assert.match(host.read('  ').toast, /No text/)
  const [audio, overlay] = host.read('Hi')
  assert.equal(overlay, undefined)
  assert.equal(host.speech.synthesize.mock.callCount(), 0)
  host.subscribe(() => assert.fail('captions are disabled'))()
  host.speech.prepareSynthesis = () => assert.fail('selection must stay bound to the tap')
  await host.media(audio.key)
  const request = host.speech.synthesize.mock.calls[0].arguments[0]
  assert.equal(request.expectedConfigFingerprint, 'original')
  assert.equal(request.engineRevision, 1)
  host.dispose()
  assert.equal(host.handlers.size, 0)
})

test('native media, captions and terminal events use the same backend and message scope', async t => {
  const host = mobile(t, { showReadingCaptions: true })
  const scopes = [scope, { ...scope, backend: 'codex' }, { ...scope, messageId: 'another' }, { ...scope, turnId: 't' }]
  const actions = scopes.map((at, i) => host.read('Clip ' + i, at))
  for (const [i, at] of scopes.entries()) {
    const [audio, overlay] = actions[i]
    assert.equal(overlay.instance, audio.instance)
    if (i > 0) {
      await assert.rejects(host.media(audio.key, scope), /reading-not-found/)
      host.notify(audio.instance, 'audio.stopped', scope)
    }
    const feed = []
    const stop = host.subscribe(value => feed.push(value), at)
    assert.deepEqual(feed, [{ text: 'Clip ' + i, progress: 0 }])
    stop()
    host.notify(overlay.instance, 'overlay.closed', at)
    host.subscribe(() => assert.fail('closed overlay must stay closed'), at)()
    const clip = await host.media(audio.key, at)
    assert.equal(clip.body.toString(), 'Clip ' + i)
    host.notify(audio.instance, 'audio.ended', at)
    await assert.rejects(host.media(audio.key, at), /reading-not-found/)
  }
})

test('unavailable engines and MP3 limits are reported before starting a download', async t => {
  const host = mobile(t, { maxTextLength: 8 })
  const caps = host.speech.capabilities()
  host.speech.capabilities = () => caps
  assert.match((await host.read('More than eight')).toast, /less text/)
  caps.engine.ready = false
  assert.match((await host.read('Hi')).toast, /Set up/)
  caps.engine.ready = true
  host.speech.prepareSynthesis = () => { throw new Error('invalid selection') }
  assert.match((await host.read('Hi')).toast, /Check voice/)
  assert.equal(host.speech.synthesize.mock.callCount(), 0)
})

test('replacing a reading, stopping playback or unloading aborts in-flight synthesis', async t => {
  const host = mobile(t)
  const [first] = host.read('First')
  const download = host.media(first.key)
  const [second] = host.read('Second')
  assert.equal(host.speech.synthesize.mock.calls[0].arguments[0].signal.aborted, true)
  await assert.rejects(download, { name: 'AbortError' })
  host.notify(first.instance, 'audio.stopped')
  await host.media(second.key)
  const stopped = host.media(second.key)
  host.notify(second.instance, 'audio.stopped')
  await assert.rejects(stopped, { name: 'AbortError' })
  const [last] = host.read('Last')
  const unloaded = host.media(last.key)
  host.dispose()
  await assert.rejects(unloaded, { name: 'AbortError' })
})

test('single-line captions advance, unsubscribe independently and expire even without a terminal event', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: 1000 })
  const host = mobile(t, { showReadingCaptions: true })
  const [audio] = host.read('早晨下了一场小雨，石板路上还有水。傍晚太阳出来了，街道变得很热闹。')
  const left = [], right = []
  const stop = host.subscribe(value => left.push(value))
  host.subscribe(value => right.push(value))
  assert.equal(left.length, 1)
  assert.ok(left[0].text.length <= 18)
  await host.media(audio.key)
  stop()
  t.mock.timers.tick(1200)
  assert.equal(left.length, 1)
  assert.notEqual(right.at(-1).text, left[0].text)
  assert.ok(right.at(-1).progress > 0)
  host.notify(audio.instance, 'overlay.closed')
  const count = right.length
  t.mock.timers.tick(2000)
  assert.equal(right.length, count)
  const [noMedia] = host.read('No download')
  host.subscribe(() => {})
  t.mock.timers.tick(10 * 60_000)
  await assert.rejects(host.media(noMedia.key), /reading-not-found/)
})

test('the native menu publishes one merged WAV to the web archive without waiting for playback to end', async t => {
  const host = mobile(t)
  const at = { sessionId: 'native', messageId: 'wav' }
  const origin = await serveRoutes(t, host.speech, ctx => registerArchiveRoutes(ctx, archive))
  const list = async () => (await (await fetch(origin + TTS_ARCHIVE_LIST_ROUTE)).json()).entries.filter(item => item.messageId === at.messageId)
  const provider = 'doubao'
  host.speech.capabilities = () => ({
    provider, formats: ['wav', 'mp3'], providers: [],
    engine: { provider, name: 'Doubao', revision: 1, ready: true, maxTextLength: 6 },
  })
  host.speech.prepareSynthesis = options => ({ ...options, voice: 'Voice', model: 'model', configFingerprint: 'bound' })
  const samples = []
  const spoken = []
  host.speech.synthesize = async ({ text }) => {
    spoken.push(text)
    const part = new Int16Array(240).fill(samples.length + 1)
    samples.push(part)
    return { data: encodeWavMono16(part, 24000) }
  }
  const [audio] = host.read('第一句话。第二句话。', at)
  assert.deepEqual(await list(), [])
  const clip = await host.media(audio.key, at)
  assert.equal(clip.contentType, 'audio/wav')
  assert.ok(samples.length > 1)
  assert.deepEqual(clip.body, encodeWavMono16(Int16Array.from(samples.flatMap(part => [...part])), 24000))
  await t.waitFor(async () => assert.equal((await list()).length, 1), { timeout: 5000 })
  const [record] = await list()
  assert.equal(record.source, 'conversation')
  assert.equal(record.sessionId, at.sessionId)
  assert.equal(record.text, spoken.join(''))
  assert.equal(record.status, 'complete')
  assert.equal(record.format, 'wav')
  assert.equal(record.partCount, samples.length)
  assert.equal(record.durationMs, samples.length * 10)
  assert.equal(record.configFingerprint, 'bound')
  assert.equal(record.engine, 'doubao:model')
  assert.equal(record.voiceRateApplied, true)
  assert.match(record.configLabel, /dsh-Go.*Voice/)
  const download = await fetch(origin + TTS_ARCHIVE_AUDIO_ROUTE + '?id=' + encodeURIComponent(record.id))
  assert.equal(download.status, 200)
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), clip.body)
})

test('native MP3 selections and other backends cannot replace a web reply or one another', async t => {
  const host = mobile(t)
  const at = { backend: 'dsh', sessionId: 'native', messageId: 'mp3' }
  const replyId = 'native:mp3'
  const web = Buffer.from('ID3web')
  await archive.upsertEntry({ id: replyId, replyId, sessionId: at.sessionId, messageId: at.messageId, source: 'conversation', text: 'Full reply' })
  await archive.putAudio(replyId, 'mp3', web)
  let voice
  host.speech.prepareSynthesis = options => ({ ...options, voice, configFingerprint: voice })
  host.speech.synthesize = async ({ text }) => ({ data: Buffer.from('ID3' + voice + text), durationMs: 1250 })
  const clips = async () => (await archive.list()).entries.filter(item => item.messageId === at.messageId && item.id !== replyId)
  for (const [backend, text, name] of [['dsh', 'Full reply', 'full'], ['dsh', 'reply', 'old'], ['codex', 'reply', 'other'], ['dsh', 'reply', 'new']]) {
    voice = name
    const target = { ...at, backend }
    const [audio] = host.read(text, target)
    const clip = await host.media(audio.key, target)
    assert.equal(clip.contentType, 'audio/mpeg')
    await host.media(audio.key, target)
    host.notify(audio.instance, 'audio.ended', target)
  }
  await t.waitFor(async () => {
    assert.deepEqual((await clips()).map(item => item.configFingerprint).sort(), ['full', 'new', 'other'])
  }, { timeout: 5000 })
  for (const record of await clips()) {
    assert.equal(record.replyId, undefined)
    assert.equal(record.voiceRateApplied, false)
    assert.equal(record.durationMs, 1250)
    assert.equal(record.format, 'mp3')
    assert.deepEqual(await readFile((await archive.getAudioFile(record.id)).path), Buffer.from('ID3' + record.configFingerprint + record.text))
  }
  assert.equal((await archive.lookupCompleteReply(replyId)).text, 'Full reply')
  assert.deepEqual(await readFile((await archive.getAudioFile(replyId)).path), web)
})

async function playNative(host, at, message = 'Full reply') {
  const [audio] = await host.read(message, at)
  const clip = await host.media(audio.key, at)
  host.notify(audio.instance, 'audio.ended', at)
  return clip
}

function savedNative(t, at) {
  return t.waitFor(async () => {
    const record = (await archive.list()).entries.find(item => item.sessionId === at.sessionId && item.messageId === at.messageId)
    assert.equal(record?.status, 'complete')
    return archive.getAudioFile(record.id)
  }, { timeout: 5000 })
}

test('native savingReplay matches the spoken text and message scope across voice and format changes', async t => {
  const host = mobile(t, { savingReplay: true })
  const at = { ...scope, messageId: 'reuse' }
  const wav = encodeWavMono16(new Int16Array(240), 24000)
  host.speech.synthesize = t.mock.fn(async ({ format }) => ({ data: format === 'wav' ? wav : Buffer.from('ID3original') }))
  const first = await playNative(host, at, '  Full reply  ')
  const { path } = await savedNative(t, at)
  const caps = host.speech.capabilities()
  host.speech.capabilities = () => ({ ...caps, formats: ['wav'] })
  host.speech.prepareSynthesis = options => ({ ...options, voice: 'new', configFingerprint: 'new' })
  assert.deepEqual(await playNative(host, at), first)
  assert.equal(host.speech.synthesize.mock.callCount(), 1)

  assert.equal((await playNative(host, at, 'reply')).contentType, 'audio/wav')
  for (const change of [{ backend: 'codex' }, { sessionId: 'two' }, { messageId: 'another-reply' }]) {
    assert.equal((await playNative(host, { ...at, ...change })).contentType, 'audio/wav')
  }
  assert.equal(host.speech.synthesize.mock.callCount(), 5)
  const fresh = mobile(t, { savingReplay: false })
  fresh.speech.synthesize = t.mock.fn(async () => ({ data: Buffer.from('ID3replacement') }))
  const replacement = await playNative(fresh, at)
  assert.equal(fresh.speech.synthesize.mock.callCount(), 1)
  await t.waitFor(async () => assert.deepEqual(await readFile(path), replacement.body), { timeout: 5000 })
  assert.deepEqual(await playNative(host, at), replacement)
  assert.equal(host.speech.synthesize.mock.callCount(), 5)
})

test('native savingReplay regenerates corrupt, missing and partial recordings', async t => {
  const host = mobile(t, { savingReplay: true })
  const at = { ...scope, messageId: 'recover' }
  let count = 0
  host.speech.synthesize = async () => ({ data: Buffer.from('ID3' + ++count) })
  const first = await playNative(host, at)
  const { path, record } = await savedNative(t, at)
  for (const invalidate of [
    () => writeFile(path, 'ID3x'),
    () => writeFile(path, Buffer.alloc(first.body.length)),
    () => writeFile(path, 'ID3'),
    () => unlink(path),
    () => archive.putAudio(record.id, 'mp3', first.body, { status: 'partial' }),
  ]) {
    await invalidate()
    const expected = count + 1
    const clip = await playNative(host, at)
    assert.equal(clip.body.toString(), 'ID3' + expected)
    await t.waitFor(async () => {
      assert.equal((await archive.getEntry(record.id)).status, 'complete')
      assert.deepEqual(await readFile(path), clip.body)
    }, { timeout: 5000 })
  }
})

test('native replay sees a queued WAV save and still works when synthesis is unavailable', async t => {
  const host = mobile(t, { savingReplay: true })
  const at = { ...scope, messageId: 'offline' }
  const caps = host.speech.capabilities()
  host.speech.capabilities = () => ({ ...caps, formats: ['wav'] })
  host.speech.synthesize = t.mock.fn(async () => ({ data: encodeWavMono16(new Int16Array(240), 24000) }))
  const clip = await playNative(host, at)
  assert.deepEqual(await playNative(host, at), clip)
  assert.equal(host.speech.synthesize.mock.callCount(), 1)
  host.speech.capabilities = () => ({ ...caps, engine: { ...caps.engine, maxTextLength: 3 } })
  assert.deepEqual(await playNative(host, at), clip)
  assert.match((await host.read('not saved', at)).toast, /less text/)
  delete host.services.speechSynthesis
  assert.deepEqual(await playNative(host, at), clip)
  assert.match((await host.read('not saved', at)).toast, /not ready/)
  assert.equal(host.speech.synthesize.mock.callCount(), 1)
})

test('replacing a reading while the archive is loading never starts a stale synthesis', async t => {
  const lookup = Promise.withResolvers()
  const store = { readCompleteAudio: t.mock.fn(() => lookup.promise) }
  const host = mobile(t, { savingReplay: true }, { archive: store })
  const [audio] = host.read('first')
  const media = host.media(audio.key)
  assert.equal(store.readCompleteAudio.mock.callCount(), 1)
  host.read('second')
  lookup.resolve(null)
  await assert.rejects(media, { name: 'AbortError' })
  assert.equal(host.speech.synthesize.mock.callCount(), 0)
})

test('a slow or failed archive write never blocks playback or duplicates a media retry', async t => {
  const { promise, reject } = Promise.withResolvers()
  const saveCompleteAudio = t.mock.fn(() => promise)
  const warn = t.mock.fn()
  const host = mobile(t, {}, { archive: { saveCompleteAudio }, logger: { warn } })
  const [audio] = host.read('hello')
  assert.equal((await host.media(audio.key)).body.toString(), 'hello')
  await host.media(audio.key)
  assert.equal(saveCompleteAudio.mock.callCount(), 1)
  reject(new Error('disk full'))
  await Promise.resolve()
  assert.equal(warn.mock.callCount(), 1)
  const [cancelled] = host.read('cancel')
  await assert.rejects(host.media(cancelled.key, scope, AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(saveCompleteAudio.mock.callCount(), 1)
})
