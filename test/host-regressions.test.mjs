import assert from 'node:assert/strict'
import test from 'node:test'
import { execFile } from 'node:child_process'
import { mkdir, mkdtempDisposable, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { drainPcmResponse } from '../lib/pcm-stream.js'

import { serveRoutes, jsonHeaders, sourceRoot } from './support/host-fixtures.mjs'

const { StudioDiskStore } = await import('../src/host/studio-store.ts')
const { listPassportPresets, PassportSession, PassportSessionStore } = await import('../src/passport/session.ts')
const { captionChunks, combineWav, registerDshGo } = await import('../src/host/dsh-go.ts')
const { encodeWavMono16 } = await import('../src/host/wav-stitcher.ts')
const { registerEngineRoutes } = await import('../src/host/engine-routes.ts')
const { registerSynthesisRoutes } = await import('../src/host/synthesis-routes.ts')
const { HostSpeechService } = await import('../src/host/speech-service.ts')
const { resolveTtsSettings } = await import('../src/shared.ts')
const { TTS_ENGINE_SELECTION_ROUTE, TTS_STREAM_ROUTE } = await import('../src/constants.ts')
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
  await using lease = { [Symbol.asyncDispose]: await store.open() }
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

test('Passport respects host preset aliases without accepting a different preset', async () => {
  const mounted = []
  const agentPresets = {
    list: async () => [{ id: 'standard' }, { id: 'ptc' }],
    resolve: async id => {
      if (id === 'missing') throw new Error('unknown preset')
      return { id: id === 'cordis' ? 'standard' : id }
    },
    acquireScope: async () => ({ async [Symbol.asyncDispose]() {} }),
    mount: async (_, id) => mounted.push(id),
  }
  const ctx = {
    agentPresets,
    agents: { async resume({ setup, resumeSessionId }) {
      await setup({})
      return { agent: { id: resumeSessionId, whenIdle: async () => {}, cancel() {} }, async dispose() {} }
    } },
  }
  const open = (saved, configured) => new PassportSession(ctx, configured, '', {
    load: async () => ({ sessionId: 'existing', preset: saved }),
  })
  for (const saved of ['cordis', 'standard']) {
    const session = open(saved, 'cordis')
    assert.equal((await session.acquire()).agent.id, 'existing')
    await session.dispose()
  }
  assert.deepEqual(mounted, ['standard', 'standard'])
  await assert.rejects(open('cordis', 'ptc').acquire(), { message: 'passport-preset-changed' })
  const ids = async configured => (await listPassportPresets(agentPresets, configured)).map(row => row.id)
  assert.deepEqual(await ids('cordis'), ['standard', 'ptc', 'cordis'])
  assert.deepEqual(await ids('missing'), ['standard', 'ptc'])
  agentPresets.resolve = async id => ({ id })
  await assert.rejects(open('standard', 'cordis').acquire(), { message: 'passport-preset-changed' })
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
      received.push(Buffer.from(pcm))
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
    received.push(Buffer.from(pcm))
    failure.resolve()
  }), TypeError)
  assert.deepEqual(Buffer.concat(received), chunk)
})

test('DSH Go captions stay on one line even for long combined characters', () => {
  assert.deepEqual(captionChunks('第一行\n\t  第二行'), [{ text: '第一行 第二行', end: 7 }])
  const chunks = captionChunks('开始' + 'a' + '\u0301'.repeat(40) + '结束')
  assert.deepEqual(chunks, [{ text: '开始…结束', end: 5 }])
})

test('DSH Go keeps every PCM sample from WAV segments with nonzero buffer offsets', () => {
  const samples = [Int16Array.of(100, 200, 300), Int16Array.of(-400, -500)]
  const parts = samples.map((pcm, index) => {
    const file = encodeWavMono16(pcm, 16000)
    const offset = 8 + index * 64
    const slab = Buffer.alloc(offset + file.length + 32, 0xff)
    file.copy(slab, offset)
    return slab.subarray(offset, offset + file.length)
  })
  const { data, durationMs } = combineWav(parts)
  assert.deepEqual(data, encodeWavMono16(Int16Array.of(...samples[0], ...samples[1]), 16000))
  assert.equal(durationMs, 5 / 16000 * 1000)
})

test('DSH Go rejects stale synthesis between chunks instead of mixing providers', async t => {
  const handlers = new Map()
  const saveCompleteAudio = t.mock.fn(async () => {})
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
    archive: { saveCompleteAudio },
    getSpeech: () => speech, current: () => resolveTtsSettings({ maxTextLength: 8 }),
  })
  t.after(off)
  const scope = { sessionId: 'test', message: 'The first sentence. The second sentence.' }
  const [{ key }] = handlers.get('read')(scope, {})
  await assert.rejects(handlers.get('speech')(scope, { key, signal: new AbortController().signal }), { message: 'speech-engine-changed' })
  assert.equal(synthesize.mock.callCount(), 2)
  assert.equal(saveCompleteAudio.mock.callCount(), 0)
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

  const toolName = 'vs_tts_qqbot_send_meme'
  let enabled = true
  let memesAvailable = true
  const memePath = join(dir.path, 'picked.webp')
  await writeFile(memePath, 'selected image')
  const sent = []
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
      search: ({ query }) => query === '躺平' ? [
        { path: join(dir.path, 'other.webp'), tag: 'daily', caption: '摸鱼', packId: 'test-pack', source: 'local' },
        { path: memePath, tag: 'daily', caption: '躺平', packId: 'test-pack', source: 'local' },
      ] : [],
      pick: ({ tag }) => (memesAvailable ? { path: memePath, tag: tag || 'happy', caption: '测试表情', packId: 'test-pack', source: 'local' } : null),
      subscribe: () => () => {},
    },
    tools: {
      checkGuards: () => undefined,
      get: (name, scope) => registries.map(registry => registry.get(name, scope)).find(Boolean),
      include: registry => registries.push(registry),
    },
    get: name => services.get(name),
    provide: (name, service) => services.set(name, service),
    effect: callback => disposers.push(callback()),
    inject() {},
    on(name, callback) {
      listeners.set(name, [...(listeners.get(name) ?? []), callback])
      return () => listeners.set(name, listeners.get(name).filter(item => item !== callback))
    },
    events: { dispatch: (_, [, name]) => listeners.get(name) ?? [] },
    waterfall: (_, name, exec, ...rest) => (listeners.get(name) ?? []).reduceRight(
      (next, handler) => () => handler(exec, next), rest.at(-1))(),
  }
  const { NativeToolRegistry } = await import('@deepseek-ai/dsh-tools/pipeline')
  const files = new NativeToolRegistry()
  files.register({
    name: 'qqbot_send_file', description: 'Mock QQ delivery',
    parameters: { type: 'object', properties: { file_path: { type: 'string' } } },
    output: { schema: { type: 'object' }, render: () => [{ type: 'text', text: 'ok' }] },
    async execute({ file_path }) { sent.push(await readFile(file_path, 'utf8')); return { messageId: 'mock' } },
  })
  registries.push(files)
  registerQqbotSpeech(ctx, identity)
  registerQqbotMemeTool(ctx, { directory: dir.path })
  const bridge = services.get('qqbotSpeech')
  const memeRegistry = registries.at(-1)
  const tool = memeRegistry.get(toolName)
  const search = memeRegistry.get('vs_tts_qqbot_search_meme')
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
  assert.deepEqual(new Set(memeRegistry.getAll(agent)), new Set([tool, search]))
  assert.equal(memeRegistry.get(toolName, {}), undefined)
  const validate = bridge.qqTurnValidator(agent)
  await validate(signal)
  for (const action of [search, tool]) {
    await assert.rejects(action.execute({ tag: 'happy', query: '鲸'.repeat(101) }, { agent, signal }), { code: 'qqbot-meme-query-invalid' })
  }
  const find = () => search.execute({ query: '躺平' }, { agent, signal })
  const { candidates } = await find()
  assert.deepEqual(sent, [])
  assert.deepEqual(Object.keys(candidates[1]).sort(), ['candidateId', 'caption', 'tag'])
  const send = candidateId => tool.execute({ candidateId }, { agent, signal })
  await assert.rejects(send(memePath), { code: 'qqbot-meme-unavailable' })
  assert.equal((await send(candidates[1].candidateId)).caption, '躺平')
  assert.deepEqual(sent, ['selected image'])
  await assert.rejects(send(candidates[1].candidateId), { code: 'qqbot-meme-unavailable' })

  memesAvailable = false
  assert.deepEqual(memeRegistry.getAll(agent), [])
  assert.deepEqual(await find(), { candidates: [] })
  assert.equal(memeRegistry.get(toolName, agent), undefined)
  await assert.rejects(tool.execute({ tag: 'happy' }, { agent, signal }), { code: 'qqbot-meme-unavailable' })
  memesAvailable = true
  assert.equal(memeRegistry.get(toolName, agent), tool)

  enabled = false
  assert.deepEqual(memeRegistry.getAll(agent), [])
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
  const stale = (await find()).candidates[0].candidateId
  event('turn/end', 1)
  await assertHidden()
  event('turn/start', 2)
  claim(2, { kind: 'schedule' })
  await assertHidden()
  claim(2, { kind: 'user' })
  await assert.rejects(send(stale), { code: 'qqbot-identity-unavailable' })
  assert.deepEqual(sent, ['selected image'])
  await assert.rejects(validate(signal), { code: 'qqbot-identity-unavailable' })
})

test('engine SSE delivers large catalogs plus credentials and supports revision-only notifications', async t => {
  const speech = new HostSpeechService(() => resolveTtsSettings({}))
  t.after(() => speech.dispose())
  const voices = Array.from({ length: 2000 }, (_, i) => ({ id: 'id-' + i, name: 'Test voice ' + i }))
  speech.registerProvider({
    id: 'external:large', apiVersion: 1, subscribe: () => () => {},
    getSnapshot: () => ({ name: 'Catalog', ready: true, formats: ['wav'], maxTextLength: 1000,
      models: [{ id: 'm', name: 'Model', voices }], selection: { model: 'm', voice: 'id-0' } }),
    async synthesize() { throw new Error('unexpected synthesis') },
  })
  const { TTS_ENGINE_EVENTS_ROUTE } = await import('../src/constants.ts')
  const origin = await serveRoutes(t, speech, ctx => registerEngineRoutes(ctx, { read: () => ({ fish: 'missing' }), subscribe: () => () => {} }))
  for (const query of ['', '?changes=1']) {
    const response = await fetch(origin + TTS_ENGINE_EVENTS_ROUTE + query, { headers: { origin }, signal: AbortSignal.timeout(3000) })
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let text = ''
    while (text.split('\n\n').length < 3) {
      const chunk = await reader.read()
      assert.equal(chunk.done, false)
      text += chunk.value
    }
    await reader.cancel()
    const [status, credentials] = text.split('\n\n')
    const data = JSON.parse(status.slice(6))
    if (query) assert.deepEqual(data, { revision: speech.engineState().revision })
    else assert.equal(data.models[0].voices.length, 2000)
    assert.match(credentials, /"fish":"missing"/)
  }
})

test('streaming follows the requested external model and detects split WAVE headers', async t => {
  const speech = new HostSpeechService(() => resolveTtsSettings({}))
  t.after(() => speech.dispose())
  const provider = 'external:models'
  const getSnapshot = () => ({
    name: 'Mixed', ready: true, formats: ['wav'], maxTextLength: 100,
    models: ['files', 'stream'].map(id => ({ id, name: id, streaming: id === 'stream', voices: [{ id: 'v', name: 'Test' }] })),
    selection: { model: 'files', voice: 'v' },
  })
  const base = { apiVersion: 1, id: provider, getSnapshot, subscribe: () => () => {}, synthesize: assert.fail }
  const off = speech.registerProvider(base)
  assert.equal(speech.engineState().models[1].streaming, false)
  off()
  speech.registerProvider({ ...base, async *streamPcm({ text }) {
    if (text === 'bad') { yield Buffer.from('RI'); yield Buffer.from('FF1234WA'); yield Buffer.from('VE'); return }
    yield Uint8Array.of(1); yield Uint8Array.of(2, 3, 4)
  } })
  assert.equal(speech.engineState().streaming, false)
  const request = { provider, text: 'test', model: 'stream', voice: 'v' }
  const output = []
  await speech.streamPcm(request, data => { output.push(data) })
  assert.deepEqual(Buffer.concat(output), Buffer.from([1, 2, 3, 4]))
  await assert.rejects(speech.streamPcm({ ...request, text: 'bad' }, assert.fail), { code: 'invalid-audio-format' })
  await assert.rejects(speech.streamPcm({ ...request, model: 'files' }, assert.fail), { code: 'streaming-model-unsupported' })
})

test('the web streaming route enforces the same byte ceiling as host synthesis', async t => {
  const settings = resolveTtsSettings({ provider: 'fish', fishApiKey: 'test', maxWavAudioBytes: 100 })
  const speech = new HostSpeechService(() => settings)
  t.after(() => speech.dispose())
  const send = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async () => new Response(Buffer.alloc(120), { headers: { 'content-type': 'application/octet-stream' } }))
  for (const service of [speech, undefined]) {
    const origin = await serveRoutes(t, service, ctx => registerSynthesisRoutes(ctx, () => settings))
    const response = await send(origin + TTS_STREAM_ROUTE, {
      method: 'POST', headers: { ...jsonHeaders, accept: 'application/octet-stream' }, body: JSON.stringify({ text: 'Hello' }),
    })
    assert.equal(response.status, 413)
    assert.equal((await response.json()).error, 'audio-too-large')
  }
})

test('long delivery uses the configured cap even when the provider allows more text', async t => {
  const settings = resolveTtsSettings({ maxTextLength: 100 })
  const speech = new HostSpeechService(() => settings)
  t.after(() => speech.dispose())
  const parts = []
  speech.registerProvider({
    apiVersion: 1, id: 'external:long', subscribe: () => () => {},
    getSnapshot: () => ({ name: 'External test', ready: true, formats: ['wav', 'mp3'], maxTextLength: 1000 }),
    async synthesize({ text }) { parts.push(text); return { format: 'mp3', data: Buffer.from('ID3test') } },
  })
  const sent = []
  speech.registerDelivery({ id: 'qqbot', format: 'mp3', async send(audio) { sent.push(audio.text); return { adapter: 'qqbot' } } })
  const text = '测试'.repeat(101)
  await speech.deliver({ text, splitLongText: true, bypassCache: true }, 'qqbot', { signal: new AbortController().signal })
  assert.deepEqual(parts.map(part => part.length), [100, 100, 2])
  assert.deepEqual(sent, parts)
  assert.equal(sent.join(''), text)
})
