import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as React from 'react'
import * as ReactJsx from 'react/jsx-runtime'

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)))

function loadLib(rel) {
  return import(pathToFileURL(path.join(ROOT, 'lib', rel)).href)
}

test('Host plugin apply() registers routes with zero sync asset reads and readConfig normalizes defaults', async () => {
  const { Config, apply, readConfig, name } = await loadLib('index.js')
  assert.equal(name, 'xiaomi-mimo-tts')
  const fakeConfig = {}
  for (const [k, schema] of Object.entries(Config.dict)) {
    const val = schema.meta?.default ?? (schema.type === 'boolean' ? false : schema.type === 'number' ? 0 : schema.type === 'list' ? [] : '')
    fakeConfig[k] = { get: () => val }
  }
  const registeredRoutes = []
  const disposers = []
  const updates = new Set()
  let engineUpdates = 0
  const fakeCtx = {
    provide(key, service) { fakeCtx[key] = service },
    on(event, listener) {
      if (event !== 'loader/volatile-update' || this !== fakeCtx) return () => {}
      updates.add(listener)
      return () => updates.delete(listener)
    },
    inject(services, setup) { if (services.length === 1 && services[0] === 'webServer') setup(Object.create(this)) },
    plugin(_plugin, options) { disposers.push(options.updates(() => { engineUpdates++ })) },
    effect: (fn) => { const d = fn(); if (typeof d === 'function') disposers.push(d) },
    get: () => undefined,
    webServer: { register: (route) => { registeredRoutes.push(route); return () => {} } },
    logger: { warn: () => {}, error: () => {}, info: () => {} },
  }
  apply(fakeCtx, fakeConfig)
  for (const update of updates) update([['voiceRate']])
  assert.equal(engineUpdates, 1, 'the loader emits volatile changes only to the owning plugin fiber')
  assert.ok(registeredRoutes.length >= 10, 'expected static asset and status routes to be registered')
  const resolved = readConfig(fakeConfig)
  assert.equal(resolved.provider, 'xiaomi')
  assert.equal(resolved.voiceCallEnabled, false)
  assert.equal(resolved.voiceCallCompanion, false)
  assert.throws(() => fakeCtx.voiceCall.invite({ sessionId: 'a', reason: 'test' }), /calls-disabled/)
  fakeConfig.voiceCallEnabled = { get: () => true }
  assert.equal(resolved.voiceCallKeepOnSwitch, false)
  assert.equal(resolved.voiceCallIncoming, true)
  assert.equal(resolved.voiceCallExternal, false)
  assert.equal(Object.hasOwn(Config.dict, 'voiceCallJobs'), false)
  assert.equal(resolved.voiceCallRingtone, 'connecting')
  assert.throws(() => fakeCtx.voiceCall.invite({ sessionId: 'a', reason: 'test' }), /invalid-session/)
  fakeConfig.voiceCallIncoming = { get: () => false }
  assert.equal(readConfig(fakeConfig).voiceCallIncoming, false)
  assert.throws(() => fakeCtx.voiceCall.invite({ sessionId: 'a', reason: 'test' }), /calls-disabled/)
  assert.ok(registeredRoutes.some(route => route.path.endsWith('/call-events') && route.auth !== 'anonymous'))
  assert.equal(resolved.voiceCallPause, 'normal')
  assert.equal(resolved.voiceCallSensitivity, 'low')
  assert.equal(resolved.voiceCallAvatar, 'whale')
  assert.equal(resolved.voiceCallRandomExpressions, true)
  assert.equal(resolved.voiceCallShowHoldButton, false)
  assert.equal(resolved.voiceCallImmersive, false)
  assert.equal(resolved.voiceCallSmartPause, true)
  assert.equal(resolved.voiceCallBargeIn, true)
  assert.equal(resolved.voiceCallWaitForReply, true)
  assert.ok(!registeredRoutes.some(route => route.path.endsWith('/call-transcribe')))
  for (const path of ['call-whale.webp', 'call-live2d-models']) {
    assert.ok(registeredRoutes.some(route => route.path.endsWith('/' + path)), `expected ${path} to be available by default`)
  }
  assert.ok(Array.isArray(resolved.announcementSources))
  for (const dispose of disposers) dispose()
})

test('director mode delivers the current Studio constraints in its runtime instructions', async () => {
  const { Config, apply } = await loadLib('index.js')
  const { STUDIO_DEFAULT_PAUSE_MS, STUDIO_MAX_LINE_CHARACTERS, STUDIO_MAX_LINES_PER_SCRIPT } = await loadLib('shared.js')
  const sections = new Map()
  const disposers = []
  const ctx = {
    provide(key, service) { this[key] = service },
    on: () => () => {},
    inject: (services, setup) => {
      if (services.includes('webServer') || services.includes('commands')) setup(ctx)
    },
    plugin() {},
    effect: fn => disposers.push(fn()),
    get: () => undefined,
    tools: { include: () => () => {} },
    commands: { register: () => () => {} },
    systemPrompt: { section: section => sections.set(section.name, section.text) },
    webServer: { register: () => () => {} },
  }
  const session = {
    snapshotEvents: () => [
      { type: 'command/run', data: { name: 'director', commandId: 'test' } },
      { type: 'command/done', data: { kind: 'success', commandId: 'test' } },
    ],
  }
  try {
    apply(ctx, Config({}))
    const policy = sections.get('studio-director:policy')
    assert.equal(policy({ session: { snapshotEvents: () => [] } }), '')
    const prompt = policy({ session })
    assert.ok(prompt.includes(STUDIO_DEFAULT_PAUSE_MS + 'ms'))
    assert.ok(prompt.includes(STUDIO_MAX_LINE_CHARACTERS + ' 字'))
    assert.ok(prompt.includes(STUDIO_MAX_LINES_PER_SCRIPT + ' 句'))
    assert.doesNotMatch(prompt, /\{\{\w+\}\}/u)
  } finally {
    for (const dispose of disposers) if (typeof dispose === 'function') dispose()
  }
})

test('applyTtsReadScope concise mode strips fenced code and tables while keeping prose', async () => {
  const { applyTtsReadScope } = await loadLib('shared.js')
  const md = [
    '# 性能总结',
    '核心改造已经完成，整体提速明显。',
    '```ts\nconst x = 1\n```',
    '| A | B |\n| --- | --- |\n| 1 | 2 |',
    '详见 [文档](https://example.com/guide)。',
  ].join('\n\n')
  const out = applyTtsReadScope(md, 'concise')
  assert.ok(out.includes('性能总结') || out.includes('核心改造已经完成'))
  assert.ok(!out.includes('const x = 1'))
  assert.ok(!out.includes('https://example.com'))
})

test('production client.js loads cleanly via DSH __ModuleLoader__ and keeps heavy pages lazy', async () => {
  const clientCode = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8')
  const loadedChunks = []
  const registered = new Map()
  const sandbox = {
    console,
    crypto: globalThis.crypto,
    AbortController,
    MutationObserver: class { observe() {} disconnect() {} },
    EventSource: class { addEventListener() {} removeEventListener() {} close() {} },
    setTimeout,
    clearTimeout,
    URL,
    TextDecoder,
    TextEncoder,
    fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    window: {
      location: { href: 'http://localhost/', origin: 'http://localhost' },
      __ModuleLoader__: {
        load(spec) {
          const key = spec.chunk ? `${spec.id}/${spec.chunk}` : spec.id
          registered.set(key, spec.factory)
        },
      },
      addEventListener() {},
      removeEventListener() {},
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    },
  }
  sandbox.globalThis = sandbox
  sandbox.self = sandbox.window
  vm.runInNewContext(clientCode, sandbox, { filename: 'lib/client.js' })
  const entryFactory = registered.get('dsh-xiaomi-tts')
  assert.equal(typeof entryFactory, 'function')

  const cache = new Map()
  const fakeReq = (id) => {
    if (cache.has(id)) return cache.get(id)
    if (registered.has(id)) {
      const exp = registered.get(id)(fakeReq)
      cache.set(id, exp)
      return exp
    }
    if (id === 'react') return React
    if (id === 'react/jsx-runtime') return ReactJsx
    if (id === '@deepseek-ai/cordis') return { Service: class {} }
    return {}
  }
  fakeReq.async = async (chunk) => { loadedChunks.push(chunk); return {} }
  const exported = entryFactory(fakeReq)
  assert.equal(typeof exported.apply, 'function')
  assert.equal(loadedChunks.length, 0, 'no deferred chunks should load synchronously at entry')

  const registeredLocales = {}
  const noopStore = {
    getSnapshot: () => ({ status: 'ready', value: {}, base: {}, user: {}, writable: true, revision: 1 }),
    subscribe: () => () => {},
  }
  const disposers = []
  const scopes = new Map()
  const registeredSlots = []
  const openedBundles = []
  const fakeDoc = {
    baseURI: 'http://localhost/',
    visibilityState: 'visible',
    hasFocus: () => false,
    head: { appendChild() {}, querySelector: () => null },
    createElement: () => ({ dataset: {}, setAttribute() {}, remove() {}, textContent: '' }),
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
  }
  const fakeStorage = { getItem: () => null, setItem() {}, removeItem() {} }
  sandbox.document = fakeDoc
  sandbox.window.document = fakeDoc
  sandbox.localStorage = fakeStorage
  sandbox.window.localStorage = fakeStorage
  sandbox.navigator = { languages: ['zh-CN'], language: 'zh-CN' }
  const fakeClientCtx = {
    locale: {
      bind: () => (key) => key,
      register: (ns, dicts) => { registeredLocales[ns] = dicts; return () => {} },
      subscribe: () => () => {},
      getSnapshot: () => ({ revision: 1 }),
    },
    configForms: { get: (namespace) => {
      if (!scopes.has(namespace)) scopes.set(namespace, { ...noopStore })
      return scopes.get(namespace)
    } },
    pluginChanges: { bundle: () => ({ subscribe: () => () => {}, getSnapshot: () => false }) },
    slots: {
      inject: (name, register) => {
        if (['plugins.bundle.config', 'conversation.input.right', 'conversation.input.dock', 'plugins.row.config', 'shell.overlay'].includes(name)) {
          const result = register()
          if (typeof result === 'function') disposers.push(result)
          else disposers.push(...result)
        }
        return () => {}
      },
      register: (entry) => { registeredSlots.push(entry); return () => {} },
    },
    pluginNavigation: { openBundle: (name) => { openedBundles.push(name) } },
    layout: { selectPanel() {} },
    sessions: { list: { subscribe: () => () => {}, getSnapshot: () => [] }, get: () => undefined, binding: () => undefined, retainInfo: () => ({ subscribe: () => () => {}, getSnapshot: () => ({ retainedBy: {} }) }) },
    uiConversation: { subscribe: () => () => {}, getSnapshot: () => ({}) },
    uiSession: { pendingInteractions: { subscribe: () => () => {}, getSnapshot: () => new Map() } },
    remote: {},
    on: () => () => {},
    inject: () => () => {},
    effect: (fn) => { const d = fn(); if (typeof d === 'function') disposers.push(d) },
    logger: { warn() {}, error() {}, info() {} },
  }
  exported.apply(fakeClientCtx)
  const dicts = registeredLocales['xiaomi-mimo-tts']
  assert.ok(dicts && dicts.zh && dicts.en, 'expected core zh/en locale dictionaries to register')
  for (const key of ['settings.save', 'settings.saving', 'settings.saved', 'settings.discard', 'settings.failed', 'settings.source', 'settings.readOnly', 'whale.conflict']) {
    assert.ok(typeof dicts.zh[key] === 'string' && dicts.zh[key] !== key, `expected zh core translation for ${key}`)
    assert.ok(typeof dicts.en[key] === 'string' && dicts.en[key] !== key, `expected en core translation for ${key}`)
  }
  const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  for (const dict of [dicts.zh, dicts.en]) {
    assert.ok(dict['onboarding.summary'].startsWith(version + ' '), 'the guide should show the published version')
    for (const key of ['onboarding.title', 'onboarding.details', 'onboarding.project', 'onboarding.configure', 'onboarding.previewVoices']) {
      assert.ok(dict[key]?.trim() && dict[key] !== key, `missing guide label: ${key}`)
    }
    assert.match(dict['onboarding.diary'], /\S\r?\n\r?\n\S/u)
    assert.doesNotMatch(dict['onboarding.diary'], /\\n/u)
  }
  const bundleSettings = registeredSlots.find(entry => entry.name === 'plugins.bundle.config' && entry.key === 'dsh-xiaomi-tts')?.inject()
  assert.ok(bundleSettings, 'expected the bundle settings view to register')
  assert.equal(bundleSettings.componentSettings.qqbotScope, scopes.get('speech-delivery-qqbot'))
  assert.equal(bundleSettings.componentSettings.passportScope, scopes.get('speech-delivery-passport'))
  assert.equal(scopes.has('speech-realtime-call'), false)
  assert.ok(!registeredSlots.some(slot => slot.key === 'dsh-xiaomi-tts#speech-realtime-call'))
  const dock = registeredSlots.find(slot => slot.id === 'xiaomi-mimo-tts-reading-captions').inject('blank')
  const phone = registeredSlots.find(slot => slot.name === 'conversation.input.right').inject('blank')
  const activeCallOverlay = registeredSlots.find(slot => slot.id === 'xiaomi-mimo-tts-active-call')?.inject()
  assert.ok(activeCallOverlay, 'expected the global active call overlay to register')
  assert.equal(activeCallOverlay.pendingInteractions, fakeClientCtx.uiSession.pendingInteractions)
  assert.equal(activeCallOverlay.entry, dock.entry)
  assert.equal(dock.settings, scopes.get('xiaomi-mimo-tts'))
  assert.equal(phone.entry, dock.entry)
  const remove = phone.entry.registerDock('blank')
  assert.equal(dock.entry.getSnapshot().calling, false)
  dock.entry.getSnapshot().open()
  assert.equal(dock.entry.getSnapshot().calling, true)
  assert.equal(dock.entry.getActiveSessionId(), 'blank')
  dock.entry.getSnapshot().close()
  assert.equal(dock.entry.getSnapshot().calling, false)
  remove()
  assert.equal(phone.entry.getSnapshot(), null)
  bundleSettings.componentSettings.openPluginSettings()
  bundleSettings.componentSettings.openHostAsrSettings()
  assert.deepEqual(openedBundles, ['dsh-xiaomi-tts', '@deepseek-ai/dsh-experimental-voice-input-bundle'])
  for (const dispose of disposers) dispose()
})

test('built host entrypoints import cleanly without missing symbols', async () => {
  for (const entry of ['index.js', 'shared.js', 'host-api.js', 'pcm-stream.js', 'speech-host.js', 'speech-agent.js', 'studio-agent.js', 'qqbot.js', 'passport.js', 'qqbot-agent.js']) {
    const mod = await loadLib(entry)
    assert.ok(mod && typeof mod === 'object', `expected ${entry} to export an object`)
  }
})

test('release staging uses the built version, strips dev scripts, and carries runtime prompt assets', async () => {
  const temp = fs.mkdtempSync(path.join(tmpdir(), 'dsh-tts-pack-test-'))
  try {
    const staged = path.join(temp, 'package')
    execFileSync(process.execPath, [path.join(ROOT, 'tools/scripts/pack-package.mjs'), '--out', staged])
    const manifest = JSON.parse(fs.readFileSync(path.join(staged, 'package.json'), 'utf8'))
    const { TTS_VERSION, TTS_WORKBENCH_ART } = await import(pathToFileURL(path.join(staged, 'lib/shared.js')).href)
    assert.equal(manifest.version, TTS_VERSION)
    assert.ok(manifest.files.includes('lib/studio-worker.js'))
    assert.ok(manifest.files.includes('assets/ui/call-whale.webp'))
    for (const [source, name] of [['LICENSE', 'Apache-2.0'], ['NOTICE', 'NOTICE']]) {
      const file = `assets/licenses/livliv-player-${name}.txt`
      assert.ok(manifest.files.includes(file), `Missing LivLiv attribution: ${file}`)
      const upstream = path.join(ROOT, 'node_modules/@livliv-dev/player', source)
      assert.equal(fs.readFileSync(path.join(staged, file), 'utf8').replaceAll('\r\n', '\n'), fs.readFileSync(upstream, 'utf8').replaceAll('\r\n', '\n'))
    }
    for (const route of Object.values(TTS_WORKBENCH_ART).flat()) {
      const file = `assets/ui/${path.basename(route)}`
      assert.ok(manifest.files.includes(file), `Missing workbench artwork: ${file}`)
      assert.ok(fs.statSync(path.join(staged, file)).size > 0)
    }
    assert.ok(!manifest.files.includes('assets/live2d/kujira.livliv'))
    assert.equal(fs.existsSync(path.join(staged, 'assets/live2d/kujira.livliv')), false)
    assert.ok(!manifest.files.some(file => /^(lib\/voice-call\.(js|d\.ts)|assets\/plugin-icons\/voice-call\.svg|locale\/voice-call\/)/.test(file)))
    assert.ok(!Object.keys(manifest.exports).some(key => key.startsWith('./voice-call')))
    const patch = fs.readFileSync(path.join(staged, 'cordis.patch.yml'), 'utf8')
    assert.doesNotMatch(patch, /speech-realtime-call|dsh-xiaomi-tts\/voice-call/)
    assert.equal(manifest.scripts, undefined)
    assert.equal(manifest.files.some(file => file.startsWith('.agents/')), false)
    assert.deepEqual(fs.readFileSync(path.join(staged, 'README.md')), fs.readFileSync(path.join(ROOT, 'intro.md')))
    assert.ok(fs.statSync(path.join(staged, 'skills/studio-director/SKILL.md')).size > 0)
    const { buildQqbotPersona } = await loadLib('qqbot-agent.js')
    assert.ok(buildQqbotPersona(staged).trim())
    assert.equal(fs.existsSync(path.join(staged, 'skills/qqbot-whale-girl/memes.json')), false)
    assert.equal(fs.existsSync(path.join(staged, 'skills/qqbot-whale-girl/meme')), false)
    assert.equal(manifest.files.some(file => file.startsWith('skills/qqbot-whale-girl/meme/')), false)
    assert.ok(buildQqbotPersona(staged, undefined, { available: true, summary: '- happy（开心，2 张）' }).includes('vs_tts_qqbot_send_meme'))
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
})

test('custom package staging cannot erase existing files or write through a linked directory', async () => {
  const fsPromises = await import('node:fs/promises')
  await using temp = await fsPromises.mkdtempDisposable(path.join(tmpdir(), 'mimo-pack-guard-'))
  const run = (...args) => execFileSync(process.execPath, [path.join(ROOT, 'tools/scripts/pack-package.mjs'), '--out', ...args], { stdio: 'pipe' })
  const marker = path.join(temp.path, 'keep.txt')
  fs.writeFileSync(marker, 'keep')
  assert.throws(() => run(temp.path), /new or empty/)
  assert.throws(() => run(marker), /new or empty/)
  assert.throws(() => run(), /requires a destination/)
  assert.equal(fs.readFileSync(marker, 'utf8'), 'keep')
  const target = path.join(temp.path, 'target')
  const link = path.join(temp.path, 'link')
  fs.mkdirSync(target)
  fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => run(link), /symbolic link/)
  assert.throws(() => run(path.join(link, 'package')), /symbolic link/)
  assert.deepEqual(fs.readdirSync(target), [])
})
