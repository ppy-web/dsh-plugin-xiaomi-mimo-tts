import assert from 'node:assert/strict'
import test from 'node:test'
import { apply, Config, readConfig } from '../lib/index.js'
import manifest from '../package.json' with { type: 'json' }

const scope = { backend: 'dsh', sessionId: 'one', messageId: 'reply' }

function mobile(t, config = {}) {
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
  apply(ctx, Config({ readScope: 'full', ...config }))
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
  assert.deepEqual(visible(general).sort(), ['maxTextLength', 'provider', 'readScope', 'showReadingCaptions', 'voiceRate'])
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
  assert.match(host.read('Hi').toast, /not ready/)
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

test('unavailable engines and MP3 limits are reported before starting a download', t => {
  const host = mobile(t, { maxTextLength: 8 })
  const caps = host.speech.capabilities()
  host.speech.capabilities = () => caps
  assert.match(host.read('More than eight').toast, /less text/)
  caps.engine.ready = false
  assert.match(host.read('Hi').toast, /Set up/)
  caps.engine.ready = true
  host.speech.prepareSynthesis = () => { throw new Error('invalid selection') }
  assert.match(host.read('Hi').toast, /Check voice/)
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
