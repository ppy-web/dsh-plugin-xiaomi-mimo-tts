import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import './support/host-fixtures.mjs'

const { migrateLegacyPlayback, registerPlaybackMigration } = await import('../src/host/playback-migration.ts')
const { Config, readConfig } = await import('../src/index.ts')
const { resolveTtsSettings } = await import('../src/utils/settings.ts')
const { selectConversationSettings } = await import('../src/client/settings/conversation-settings.ts')
const { autoPlayWriteOps } = await import('../src/client/settings/voice-reading-options.ts')
const { registerDshGo } = await import('../src/host/dsh-go.ts')

const old = { enabled: false, autoPlay: true, announcementSources: ['dsh-pet', 'question-titles', 'approvals'], linkedPlayback: true, voiceCallEnabled: true }
const cached = { apiKey: { __jsExpr: 'process.env.TEST_KEY' }, futureField: 42 }
const muted = { autoPlay: false, announcementSources: [], linkedPlayback: false }

function playback(settings) {
  return { autoPlay: settings.autoPlay, announcementSources: settings.announcementSources, linkedPlayback: settings.linkedPlayback }
}

test('conversion uses the effective row, keeps other fields and is idempotent', () => {
  const current = { ...old, ...cached }
  const converted = migrateLegacyPlayback(current, {})
  assert.deepEqual(converted, { ...muted, ...cached, voiceCallEnabled: true })
  assert.deepEqual(playback(readConfig(Config(old))), muted)
  assert.deepEqual(playback(readConfig(Config(migrateLegacyPlayback(old, {})))), muted)
  assert.equal(Config.dict.enabled.meta.hidden, true)
  assert.equal(migrateLegacyPlayback(converted, {}), converted)
  assert.deepEqual(current, { ...old, ...cached })
  const inherited = { ...old, announcementSources: ['job-results'] }
  const layered = migrateLegacyPlayback(current, inherited)
  assert.deepEqual(layered, { ...converted, enabled: true })
  assert.equal(migrateLegacyPlayback(layered, inherited), layered)
  assert.deepEqual(playback(resolveTtsSettings({ ...inherited, ...layered })), muted)
  const effectiveOn = { ...old, enabled: true }
  assert.equal(migrateLegacyPlayback(effectiveOn, inherited), effectiveOn)
  assert.deepEqual(playback(resolveTtsSettings(effectiveOn)), playback(old))
})

function migrationFixture(t, { writable = true, reject = false } = {}) {
  let resumeStartup
  const startup = new Promise(resolve => { resumeStartup = resolve })
  const entry = { options: { config: { ...old } } }
  const edit = t.mock.fn(async (candidate, change) => {
    assert.equal(candidate, entry)
    const next = change(entry.options.config, old)
    if (reject) throw new Error('Configuration is overridden by a command-line overlay')
    entry.options.config = next
  })
  const warn = t.mock.fn()
  const listeners = new Set()
  let dispose
  const services = { loader: { await: () => startup }, settings: { writable }, configEditor: { edit } }
  const ctx = {
    fiber: { entry }, logger: { warn },
    get: key => services[key],
    inject: (_keys, callback) => callback(ctx),
    effect: callback => { dispose = callback() },
    on: (_event, callback) => { listeners.add(callback); return () => listeners.delete(callback) },
  }
  const mount = () => registerPlaybackMigration(ctx, () => entry.options.config.enabled === false)
  const changed = () => { for (const listener of listeners) listener() }
  t.after(() => dispose?.())
  return { entry, edit, warn, mount, changed, resumeStartup, dispose: () => dispose() }
}

test('startup stays muted before the Loader settles; the editor writes once', async t => {
  const { entry, edit, changed, mount, resumeStartup } = migrationFixture(t)
  mount()
  await setImmediate()
  assert.equal(edit.mock.callCount(), 0)
  assert.deepEqual(playback(resolveTtsSettings(entry.options.config)), muted)
  resumeStartup()
  await setImmediate()
  assert.deepEqual(entry.options.config, { ...muted, enabled: true, voiceCallEnabled: true })
  changed()
  await setImmediate()
  assert.equal(edit.mock.callCount(), 1)
})

test('read-only and overridden profiles retain silence without repeated writes', async t => {
  for (const [options, attempts] of [[{ writable: false }, 0], [{ reject: true }, 1]]) {
    const { entry, edit, warn, changed, mount, resumeStartup } = migrationFixture(t, options)
    mount()
    resumeStartup()
    await setImmediate()
    changed()
    await setImmediate()
    assert.equal(edit.mock.callCount(), attempts)
    assert.equal(warn.mock.callCount(), attempts)
    assert.deepEqual(entry.options.config, old)
    assert.deepEqual(playback(resolveTtsSettings(entry.options.config)), muted)
  }
})

test('disposal and a newer unmute during startup do not write stale settings', async t => {
  for (const disposal of [true, false]) {
    const { entry, edit, mount, resumeStartup, dispose } = migrationFixture(t)
    mount()
    if (disposal) dispose()
    else entry.options.config = { ...old, enabled: true }
    resumeStartup()
    await setImmediate()
    assert.equal(edit.mock.callCount(), 0)
  }
})

test('the Web selector is ready for manual reading while preserving mute; Go returns an audio effect', t => {
  const value = { ...old, readScope: 'full' }
  assert.equal(selectConversationSettings({ status: 'loading', value: { ...value, enabled: true } }).autoPlay, false)
  const web = selectConversationSettings({ status: 'ready', writable: false, value })
  assert.equal(web.ready, true)
  assert.equal(web.autoPlay, false)
  assert.deepEqual(autoPlayWriteOps(true), [{ op: 'set', path: ['autoPlay'], value: true }])
  const handlers = new Map()
  const register = (id, handler) => { handlers.set(id, handler); return () => handlers.delete(id) }
  const stop = registerDshGo({
    dshGo: { on: register, media: register, micro: register, onCapability: () => () => {} },
    getSpeech: () => ({
      capabilities: () => ({ provider: 'xiaomi', formats: ['wav'], providers: [{ id: 'xiaomi', ready: true, maxTextLength: 1000 }] }),
      prepareSynthesis: options => ({ ...options, engineRevision: 1, configFingerprint: 'manual' }),
    }),
    current: () => resolveTtsSettings(value),
  })
  t.after(stop)
  const effects = handlers.get('read')({ sessionId: 'test', message: 'Read me manually.' }, { locale: 'en' })
  assert.equal(effects[0].type, 'audio')
  assert.equal(effects[0].op, 'play')
})
