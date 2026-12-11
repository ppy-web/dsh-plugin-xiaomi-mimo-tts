import assert from 'node:assert/strict'
import test from 'node:test'
import { execFile } from 'node:child_process'
import { mkdir, mkdtempDisposable, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { drainPcmResponse } from '../lib/pcm-stream.js'

const sourceRoot = new URL('../src/', import.meta.url).href
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(sourceRoot) && specifier.startsWith('.') && specifier.endsWith('.js')) {
      return next(specifier.slice(0, -3) + '.ts', context)
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.startsWith(sourceRoot) || !url.endsWith('.ts')) return next(url, context)
    const { source } = next(url, { ...context, format: 'module' })
    return { format: 'module', source: stripTypeScriptTypes(String(source), { mode: 'transform', sourceUrl: url }) }
  },
})

const { StudioDiskStore } = await import('../src/host/studio-store.ts')
const { PassportSession, PassportSessionStore } = await import('../src/passport/session.ts')
const { registerDshGo } = await import('../src/host/dsh-go.ts')
const { registerEngineRoutes } = await import('../src/host/engine-routes.ts')
const { registerSynthesisRoutes } = await import('../src/host/synthesis-routes.ts')
const { HostSpeechService } = await import('../src/host/speech-service.ts')
const { resolveTtsSettings } = await import('../src/shared.ts')
const { TTS_DESKTOP_WRITE_HEADER, TTS_ENGINE_SELECTION_ROUTE, TTS_STREAM_ROUTE } = await import('../src/constants.ts')
const { observeSubagents } = await import('../src/client/announcements/subagents.ts')

test('subagent announcements detect a batched completion without replaying historical results', () => {
  const root = { id: 'parent', running: false, retainedBy: { mainView: 1 } }
  const child = { id: 'child', parentId: root.id, origin: 'subagent', running: false, retainedBy: {} }
  const fresh = { ...child, id: 'fresh', projectionValues: { subagentTiming: { settledMs: 0 } } }
  const rewind = { ...fresh, id: 'rewind', origin: 'rewind' }
  const list = { phase: 'ready', byId: { parent: root, child, fresh, rewind }, projectionsBySession: {} }
  const announcements = []
  let notify
  const stop = observeSubagents({ list: { getSnapshot: () => list, subscribe(listener) { notify = listener; return () => {} } } },
    key => key, { signal: new AbortController().signal, emit: event => announcements.push(event) })
  const setTiming = subagentTiming => { child.projectionValues = { subagentTiming }; notify() }

  try {
    setTiming({ settledMs: 0, lastTurnCompleted: true, lastTurnEndedAt: 100 })
    assert.equal(announcements.length, 0, 'late initial projection is only a baseline')

    setTiming({ settledMs: 0, lastTurnCompleted: true, lastTurnEndedAt: 200 })
    notify()
    assert.equal(announcements.length, 1, 'a new final frame is announced once, even without an active frame')
    assert.match(announcements[0].text, /subagentCompleted$/u)

    fresh.projectionValues = rewind.projectionValues = { subagentTiming: { settledMs: 0, lastTurnCompleted: true, lastTurnEndedAt: 250 } }
    notify()
    assert.equal(announcements.length, 2, 'an observed first run is announced, including when a rewind also completes')

    setTiming({ settledMs: 0, active: { since: 300, through: 300 } })
    setTiming({ settledMs: 50, lastTurnCompleted: false })
    notify()
    assert.equal(announcements.length, 3)
    assert.match(announcements[2].text, /subagentStopped$/u)
    root.retainedBy = {}
    notify()
    assert.ok(announcements.every(event => event.signal.aborted))
  } finally { stop() }
})

test('scheduled cleanup waits for the live host and deletes only the plugin data tree on cold start', async () => {
  await using home = await mkdtempDisposable(join(tmpdir(), 'tts-cleanup-test-'))
  const data = join(home.path, '.dsh-xiaomi-tts')
  const maintenance = join(home.path, '.dsh-xiaomi-tts-maintenance')
  const neighbor = join(home.path, 'neighbor')
  const lease = join(maintenance, `host-${process.pid}`)
  await Promise.all([data, maintenance, neighbor].map(path => mkdir(path)))
  await writeFile(join(data, 'studio.json'), 'fixture')
  await writeFile(join(neighbor, 'keep.txt'), 'keep')
  await writeFile(lease, '')
  await symlink(neighbor, join(data, 'workspace-link'), process.platform === 'win32' ? 'junction' : 'dir')
  const run = promisify(execFile)
  const script = `
    import os from 'node:os'
    import { registerHooks, syncBuiltinESMExports } from 'node:module'
    os.homedir = () => process.argv[1]
    syncBuiltinESMExports()
    const sourceRoot = process.argv[2]
    registerHooks({ resolve(specifier, context, next) {
      if (context.parentURL?.startsWith(sourceRoot) && specifier.startsWith('.') && specifier.endsWith('.js')) {
        return next(specifier.slice(0, -3) + '.ts', context)
      }
      return next(specifier, context)
    } })
    const { prepareSpeechData, scheduleSpeechDataCleanup, speechDataCleanupStatus, SPEECH_DATA_ROOT } =
      await import(new URL('host/speech-data.ts', sourceRoot))
    await prepareSpeechData(SPEECH_DATA_ROOT)
    if (process.argv[3] === 'schedule') await scheduleSpeechDataCleanup()
    console.log(JSON.stringify(await speechDataCleanupStatus()))
  `
  async function launch(action) {
    const { stdout } = await run(process.execPath, ['--input-type=module', '-e', script, home.path, sourceRoot, action], { timeout: 10_000 })
    return JSON.parse(stdout)
  }
  assert.deepEqual(await launch('schedule'), { pending: true, failed: false })
  assert.deepEqual(await launch('check'), { pending: true, failed: false })
  assert.equal(await readFile(join(data, 'studio.json'), 'utf8'), 'fixture')
  await rm(lease)
  assert.deepEqual(await launch('check'), { pending: false, failed: false })
  await assert.rejects(readFile(join(data, 'studio.json')), { code: 'ENOENT' })
  assert.equal(await readFile(join(neighbor, 'keep.txt'), 'utf8'), 'keep')
  await symlink(neighbor, data, process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(launch('schedule'), /speech-data-directory-invalid/u)
  assert.equal(await readFile(join(neighbor, 'keep.txt'), 'utf8'), 'keep')
})

test('concurrent Studio line writes enforce the shared disk budget and allow retry', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'tts-studio-test-'))
  const store = new StudioDiskStore(dir.path, 100)
  await store.load()
  const [first, second] = await Promise.allSettled([
    store.writeLineCache('task', 0, 'voice', Buffer.alloc(60)),
    store.writeLineCache('task', 1, 'voice', Buffer.alloc(60)),
  ])
  assert.equal(first.status, 'fulfilled')
  assert.equal(second.status, 'rejected')
  assert.equal(second.reason.code, 'studio-storage-limit-exceeded')
  assert.equal(await store.measureStorageBytes(true), 60)
  await store.clearLineCache('task', 0)
  await store.writeLineCache('task', 1, 'voice', Buffer.alloc(100))
  assert.equal(await store.measureStorageBytes(), 100)
})

test('Passport preserves invalid session state and only rotates a valid previous identity', async t => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'tts-passport-test-'))
  const store = new PassportSessionStore('test-profile', dir.path)
  const create = t.mock.fn(async ({ sessionId }) => ({
    agent: { id: sessionId, whenIdle: async () => {}, cancel() {} },
    async dispose() {},
  }))
  const ctx = {
    agentPresets: { resolve: async id => ({ id }), acquireScope: async () => ({ async [Symbol.asyncDispose]() {} }) },
    agentDefaultModel: {},
    agents: { create },
  }
  const session = new PassportSession(ctx, 'preset', dir.path, store, 'already-rotated')
  for (const invalid of ['{', '{"sessionId":"bad-id","preset":"preset"}']) {
    await writeFile(store.path, invalid)
    await assert.rejects(session.acquire(), { message: 'passport-invalid-session-state' })
    assert.equal(await readFile(store.path, 'utf8'), invalid)
    assert.equal(create.mock.callCount(), 0)
  }
  await store.save({ sessionId: 'passport-00000000-0000-0000-0000-000000000001', preset: 'preset', revision: 'previous' })
  const handle = await session.acquire()
  assert.equal(create.mock.callCount(), 1)
  assert.deepEqual(await store.load(), { sessionId: handle.agent.id, preset: 'preset', revision: 'already-rotated' })
  await session.dispose()
})

async function serveRoutes(t, speech, register) {
  const routes = new Map()
  const disposers = []
  register({
    speechSynthesis: speech,
    get: name => name === 'speechSynthesis' ? speech : undefined,
    effect: setup => disposers.push(setup()),
    webServer: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path) } },
  })
  const server = createServer((req, res) => { void routes.get(req.url).handler(req, res) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    for (const dispose of disposers.reverse()) dispose()
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
  })
  return `http://127.0.0.1:${server.address().port}`
}

const jsonHeaders = { 'content-type': 'application/json', [TTS_DESKTOP_WRITE_HEADER]: '1' }

for (const provider of ['breeze', 'fish']) {
  test(`${provider} streams complete PCM samples while the next upstream chunk is pending`, { timeout: 5000 }, async t => {
    const settings = resolveTtsSettings({
      provider, breezeEnabled: true, breezeApiKey: 'brz_test', fishApiKey: 'fish-test',
    })
    const origin = await serveRoutes(t, undefined, ctx => registerSynthesisRoutes(ctx, () => settings))
    const fetchLocal = globalThis.fetch
    const first = Buffer.alloc(2401, 0x12)
    const second = Buffer.alloc(2400, 0x34)
    let upstream
    t.mock.method(globalThis, 'fetch', (url, request) => {
      if (new URL(url).origin === origin) return fetchLocal(url, request)
      if (provider === 'breeze') {
        assert.equal(url, `https://api.breeze.blue/v1/text-to-speech/${settings.breezeVoice}/stream?output_format=pcm`)
      } else {
        assert.equal(url, 'https://api.fish.audio/v1/tts')
        const { format, sample_rate } = JSON.parse(request.body)
        assert.equal(format, 'pcm')
        assert.equal(sample_rate, 24000)
      }
      return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          upstream = controller
          request.signal.addEventListener('abort', () => controller.error(request.signal.reason), { once: true })
          controller.enqueue(first)
        },
      }), { headers: { 'content-type': provider === 'breeze' ? 'audio/pcm' : 'application/octet-stream' } }))
    })

    const signal = AbortSignal.timeout(3000)
    const response = await fetch(origin + TTS_STREAM_ROUTE, {
      method: 'POST', headers: { ...jsonHeaders, accept: 'application/octet-stream' },
      body: JSON.stringify({ text: 'Hello.' }), signal,
    })
    assert.equal(response.status, 200)
    const received = []
    const ok = await drainPcmResponse(response, signal, pcm => {
      received.push(Buffer.from(pcm, 'base64'))
      if (received.length === 1) upstream.enqueue(second)
      if (received.length === 2) upstream.close()
    })
    assert.equal(ok, true)
    assert.deepEqual(received, [first.subarray(0, 2400), Buffer.concat([first.subarray(2400), second.subarray(0, 2399)])])
  })
}

test('an error after a PCM chunk aborts the binary response without appending SSE', { timeout: 5000 }, async t => {
  const chunk = Buffer.alloc(2400, 3)
  const failure = Promise.withResolvers()
  const provider = 'external:stream-test'
  const speech = {
    resolveProvider: () => provider, currentProvider: () => provider,
    engineState: () => ({ provider }), subscribeEngine: () => () => {},
    async streamPcm(_request, consume) {
      await consume(chunk)
      await failure.promise
      throw new Error('mock provider stopped mid-stream')
    },
  }
  const origin = await serveRoutes(t, speech, ctx => registerSynthesisRoutes(ctx, () => resolveTtsSettings({})))
  const response = await fetch(origin + TTS_STREAM_ROUTE, {
    method: 'POST', headers: { ...jsonHeaders, accept: 'application/octet-stream' }, body: JSON.stringify({ text: 'Hello.' }),
  })
  assert.equal(response.headers.get('content-type'), 'application/octet-stream')
  const received = []
  await assert.rejects(drainPcmResponse(response, new AbortController().signal, pcm => {
    received.push(Buffer.from(pcm, 'base64'))
    failure.resolve()
  }), TypeError)
  assert.deepEqual(Buffer.concat(received), chunk)
})

test('DSH Go rejects stale synthesis between chunks instead of mixing providers', async t => {
  const handlers = new Map()
  const register = (id, callback) => { handlers.set(id, callback); return () => handlers.delete(id) }
  let revision = 1
  const provider = 'external:go-test'
  const synthesize = t.mock.fn(async request => {
    if (request.engineRevision !== revision) throw new Error('speech-engine-changed')
    revision = 2
    return { data: Buffer.alloc(8) }
  })
  const speech = {
    capabilities: () => ({
      provider, formats: ['wav'], providers: [],
      engine: { provider, revision, ready: true, maxTextLength: 8 },
    }),
    prepareSynthesis: options => ({ ...options, configFingerprint: 'go-test' }),
    synthesize,
  }
  const off = registerDshGo({
    dshGo: { on: register, media: register, micro: register, onCapability: () => () => {} },
    speech, current: () => resolveTtsSettings({ maxTextLength: 8 }),
  })
  t.after(off)
  const scope = { sessionId: 'test', message: 'The first sentence. The second sentence.' }
  const [{ key }] = handlers.get('read')(scope, {})
  await assert.rejects(handlers.get('speech')(scope, { key, signal: new AbortController().signal }), { message: 'speech-engine-changed' })
  assert.equal(synthesize.mock.callCount(), 2)
  for (const { arguments: [request] } of synthesize.mock.calls) {
    assert.equal(request.provider, provider)
    assert.equal(request.engineRevision, 1)
    assert.equal(request.expectedConfigFingerprint, 'go-test')
  }
})

test('the engine-selection route applies catalogued external configurations and rejects stale revisions', { timeout: 5000 }, async t => {
  const speech = new HostSpeechService(() => resolveTtsSettings({ useExternalProvider: true }))
  t.after(() => speech.dispose())
  const provider = 'external:config-test'
  let configurationId = 'first'
  const selectConfiguration = t.mock.fn(async (id, { signal }) => { signal.throwIfAborted(); configurationId = id })
  speech.registerProvider({
    apiVersion: 1, id: provider, selectConfiguration, subscribe: () => () => {},
    getSnapshot: () => ({
      name: 'Config test', ready: true, formats: ['wav'], maxTextLength: 100, configurationId,
      configurations: [{ id: 'first', name: 'First' }, { id: 'second', name: 'Second' }],
    }),
    async synthesize() { throw new Error('unexpected synthesis') },
  })
  const before = speech.engineState()
  assert.equal(before.configurationSwitchable, true)
  const origin = await serveRoutes(t, speech, registerEngineRoutes)
  const post = payload => fetch(origin + TTS_ENGINE_SELECTION_ROUTE, {
    method: 'POST', headers: jsonHeaders, body: JSON.stringify({ provider, engineRevision: before.revision, ...payload }),
  })
  for (const invalid of [{ configurationId: 'unknown' }, { configurationId: 'second', selection: { model: 'a', voice: 'b' } }]) {
    const response = await post(invalid)
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { error: 'external-selection-invalid' })
  }
  assert.equal(selectConfiguration.mock.callCount(), 0)
  const response = await post({ configurationId: 'second' })
  assert.equal(response.status, 200)
  const state = await response.json()
  assert.equal(state.configurationId, 'second')
  assert.ok(state.revision > before.revision)
  const stale = await post({ configurationId: 'first' })
  assert.equal(stale.status, 409)
  assert.deepEqual(await stale.json(), { error: 'speech-engine-changed' })
  assert.equal(selectConfiguration.mock.callCount(), 1)
})


test('QQBot data directory uses the same absolute-path rules as QQBot 0.5.6', async () => {
  const { resolveQqbotHome } = await import('../src/host/qqbot-identity.ts')
  await using dir = await mkdtempDisposable(join(tmpdir(), 'tts-qq-dir-test-'))
  const custom = join(dir.path, 'qqbot-data ')
  assert.equal(resolveQqbotHome('', dir.path), join(dir.path, '.dsh-qqbot'))
  assert.equal(resolveQqbotHome('  ', dir.path), join(dir.path, '.dsh-qqbot'))
  assert.equal(resolveQqbotHome(custom, dir.path), custom)
  assert.throws(() => resolveQqbotHome('relative-path', dir.path), /QQBOT_DATA_DIR must be an absolute path/)
})

test('QQ memes are offered only to verified QQ turns and reject stale send routes', async t => {
  const { QqIdentityReader } = await import('../src/host/qqbot-identity.ts')
  const { registerQqbotSpeech } = await import('../src/host/qqbot-speech.ts')
  const { registerQqbotMemeTool } = await import('../src/qqbot-agent.ts')
  await using dir = await mkdtempDisposable(join(tmpdir(), 'tts-qq-meme-test-'))
  const identity = new QqIdentityReader(join(dir.path, 'model-prefs.json'))
  const agent = { id: 'private-session', session: { id: 'private-session', header: {} } }
  const setPeer = key => writeFile(identity.path, JSON.stringify({ sessionIds: { [key]: agent.id } }))
  const peer = 'qqbot:test:c2c:peer'
  await setPeer(peer)

  const toolName = 'qqbot_send_meme'
  let enabled = true
  let memesAvailable = true
  const memePath = join(dir.path, 'unused.webp')
  const listeners = new Map()
  const services = new Map()
  const registries = []
  const disposers = []
  t.after(async () => { for (const dispose of disposers.reverse()) await dispose() })
  const ctx = {
    agents: new Map([[agent.id, agent]]),
    logger: { debug() {}, warn() {} },
    speechSynthesis: { hasDelivery: () => false },
    qqbotSettings: { current: () => ({ memes: { enabled } }) },
    qqbotMemes: {
      available: () => memesAvailable,
      isManagedByExternal: () => false,
      promptSignature: () => (memesAvailable ? 'local:1' : 'local:0'),
      promptSummary: () => (memesAvailable ? '- happy（开心，1 张，如：测试表情）' : ''),
      pick: ({ tag }) => (memesAvailable ? { path: memePath, tag: tag || 'happy', caption: '测试表情', packId: 'test-pack', source: 'local' } : null),
      subscribe: () => () => {},
    },
    tools: {
      get: (name, scope) => registries.map(registry => registry.get(name, scope)).find(Boolean),
      include: registry => registries.push(registry),
    },
    get: name => services.get(name),
    provide: (name, service) => services.set(name, service),
    effect: callback => disposers.push(callback()),
    inject() {},
    on(name, callback) { listeners.set(name, [...(listeners.get(name) ?? []), callback]) },
  }
  registerQqbotSpeech(ctx, identity)
  registerQqbotMemeTool(ctx)
  const bridge = services.get('qqbotSpeech')
  const memeRegistry = registries.at(-1)
  const tool = memeRegistry.get(toolName)
  const signal = new AbortController().signal
  let seq = 0
  const emit = (name, ...args) => { for (const listener of listeners.get(name) ?? []) listener(...args) }
  const event = (type, turn) => emit('session/event', agent.session, { type, seq: ++seq, data: { turn, reason: { kind: 'completed' } } })
  const claim = (turn, source) => emit('agent/inbox/claimed', { agent, turn, message: { source } })
  const assertHidden = () => {
    assert.equal(memeRegistry.get(toolName, agent), undefined)
    assert.deepEqual(memeRegistry.getAll(agent), [])
    return assert.rejects(tool.execute({ tag: 'happy' }, { agent, signal }), { code: 'qqbot-agent-required' })
  }

  event('turn/start', 1)
  claim(1, { kind: 'user', rpcId: 'desktop' })
  await assertHidden()
  claim(1, { kind: 'user' })
  assert.equal(memeRegistry.get(toolName, agent), tool)
  assert.deepEqual(memeRegistry.getAll(agent), [tool])
  assert.equal(memeRegistry.get(toolName, {}), undefined)
  const validate = bridge.qqTurnValidator(agent)
  await validate(signal)

  memesAvailable = false
  assert.equal(memeRegistry.get(toolName, agent), undefined)
  await assert.rejects(tool.execute({ tag: 'happy' }, { agent, signal }), { code: 'qqbot-meme-unavailable' })
  memesAvailable = true
  assert.equal(memeRegistry.get(toolName, agent), tool)

  enabled = false
  assert.equal(memeRegistry.get(toolName, agent), undefined)
  await assert.rejects(tool.execute({ tag: 'happy' }, { agent, signal }), { code: 'qqbot-memes-disabled' })
  enabled = true
  await setPeer('qqbot:test:group:different-peer')
  await assert.rejects(validate(signal), { code: 'qqbot-identity-unavailable' })
  await setPeer(peer)
  claim(1, { kind: 'user', rpcId: 'desktop-interjection' })
  await assertHidden()
  await assert.rejects(validate(signal), { code: 'qqbot-identity-unavailable' })

  claim(1, { kind: 'user' })
  assert.equal(memeRegistry.get(toolName, agent), tool)
  event('turn/end', 1)
  await assertHidden()
  event('turn/start', 2)
  claim(2, { kind: 'schedule' })
  await assertHidden()
  claim(2, { kind: 'user' })
  await assert.rejects(validate(signal), { code: 'qqbot-identity-unavailable' })
})
