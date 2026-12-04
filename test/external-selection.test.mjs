import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import fc from 'fast-check'
import { resolveTtsSettings } from '../lib/shared.js'
import { createTestProvider } from './helpers/external-provider.mjs'
import { loadClientModule } from './helpers/client-modules.mjs'

const { HostSpeechService } = await loadClientModule('src/host/speech-service.ts')
const { registerEngineRoutes } = await loadClientModule('src/host/engine-routes.ts')
const { engineStateStore, externalText, externalFallbackText, splitExternalText } = await loadClientModule('src/client/engine-state.ts')
const { saveExternalSelection } = await loadClientModule('src/client/settings/external-selection.ts')

/** An in-memory provider exercising the public contract without a real adapter dependency. */
function configurableProvider() {
  const listeners = new Set()
  const provider = createTestProvider()
  let selection = { model: 'test-model', voice: 'first' }
  let configurationId = 'primary'
  const adapter = {
    ...provider,
    id: 'external:catalog-test',
    getSnapshot: () => ({ ...provider.getSnapshot(), selection, configurationId,
      configurations: [{ id: 'primary', name: 'Primary', secret: 'private-test-key' }, { id: 'secondary', name: 'Secondary' }],
      managementBundle: 'test-provider-settings', managementPath: '/plugins/test-provider',
      models: [{ id: 'test-model', name: 'Test model', voices: [{ id: 'first', name: 'First' }, { id: 'second', name: 'Second' }],
        audioTags: [{ value: '<break time=500>', name: 'Pause' }] }],
    }),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    async configure(next, { signal }) {
      signal.throwIfAborted()
      selection = structuredClone(next)
      for (const listener of listeners) listener()
    },
    async selectConfiguration(next, { signal }) {
      signal.throwIfAborted()
      configurationId = next
      selection = { ...selection, voice: next === 'secondary' ? 'second' : 'first' }
      for (const listener of listeners) listener()
    },
  }
  return adapter
}

test('external selection writes cancel old synthesis, retain built-in settings and validate per-request options', async () => {
  const settings = resolveTtsSettings({ provider: 'breeze', breezeEnabled: true })
  const service = new HostSpeechService(() => settings)
  const adapter = configurableProvider()
  const synthesize = adapter.synthesize
  let started, block = true
  const pendingStart = new Promise(resolve => { started = resolve })
  adapter.synthesize = request => {
    if (!block) return synthesize(request)
    started()
    return new Promise((_resolve, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true }))
  }
  const off = service.registerProvider(adapter)
  try {
    const before = service.engineState()
    const selected = { ...before.selection, voice: 'second' }
    const cancelled = assert.rejects(service.synthesize({ text: 'pending', format: 'wav' }), { code: 'speech-engine-changed' })
    await pendingStart
    const after = await service.configureProvider({ provider: adapter.id, engineRevision: before.revision, selection: selected })
    await cancelled
    block = false
    assert.equal(adapter.getSnapshot().selection.voice, 'second')
    assert.equal(after.selection.voice, 'second')
    assert.equal(after.managementBundle, 'test-provider-settings')
    assert.equal(settings.provider, 'breeze')
    await assert.rejects(service.configureProvider({ provider: adapter.id, engineRevision: before.revision, selection: selected }), { code: 'speech-engine-changed' })
    const audio = await service.synthesize({ text: 'Hi <break time=500> there.', format: 'wav', voice: 'first' })
    assert.ok(audio.text.includes('<break time=500>'))
    assert.equal(audio.format, 'wav')
    await assert.rejects(service.synthesize({ text: 'Hi', model: 'missing' }), { code: 'external-selection-invalid' })
    await assert.rejects(service.synthesize({ text: 'Hi', speechInstruction: 'unsupported' }), { code: 'external-option-unsupported' })
    assert.equal(adapter.getSnapshot().selection.voice, 'second')
    const caps = service.capabilities().providers.find(item => item.id === adapter.id)
    assert.equal(caps.selectedVoice, 'second')
    assert.equal(caps.models[0].audioTags, true)
  } finally { off(); await service.dispose() }
})

test('external options remain editable while the built-in provider is selected and configuration switching is rejected', async () => {
  const settings = resolveTtsSettings({ provider: 'doubao', useExternalProvider: false })
  const service = new HostSpeechService(() => settings)
  const adapter = configurableProvider()
  const off = service.registerProvider(adapter, { activate: false })
  try {
    const before = service.engineState()
    assert.equal(before.provider, 'doubao')
    assert.equal(JSON.stringify(before).includes('private-test-key'), false)
    const after = await service.configureProvider({ provider: adapter.id, engineRevision: before.revision,
      selection: { ...before.external.selection, voice: 'second' } })
    assert.equal(after.provider, 'doubao')
    assert.equal(after.external.selection.voice, 'second')
    await assert.rejects(service.configureProvider({ provider: adapter.id, engineRevision: after.revision, configurationId: 'secondary' }), { code: 'external-option-unsupported' })
    assert.equal(adapter.getSnapshot().configurationId, 'primary')
  } finally { off(); await service.dispose() }
})

test('browser external text preserves declared tags through splitting and removes them for local fallback', () => {
  engineStateStore.accept({ provider: 'external:adapter', revision: 1, name: 'Test provider', ready: true, formats: ['wav'], streaming: true, maxTextLength: 100,
    selection: { model: 'm', voice: 'v' }, models: [{ id: 'm', name: 'M', voices: [{ id: 'v', name: 'V' }], audioTags: [{ value: '<break time=500>', name: 'Pause' }] }] })
  try {
    const text = '**Hello** <break time=500> world.'
    assert.ok(externalText(text).includes('<break time=500>'))
    assert.ok(splitExternalText(text, 24).join('').includes('<break time=500>'))
    assert.equal(externalFallbackText(text).includes('break'), false)
    assert.ok(splitExternalText('𠮷𠮷𠮷', 3).every(chunk => chunk.length <= 3))
  } finally { engineStateStore.accept({ provider: 'xiaomi', revision: 2, name: 'xiaomi', ready: true, formats: ['wav'], maxTextLength: 1000, streaming: true }) }
})

test('external selection routes reject cross-origin and stale writes, then unregister restores built-in selection', async () => {
  const routes = new Map(), cleanup = []
  const service = new HostSpeechService(() => resolveTtsSettings({}))
  const adapter = configurableProvider()
  const off = service.registerProvider(adapter)
  const ctx = { speechSynthesis: service, effect(fn) { cleanup.push(fn()) },
    webServer: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path) } } }
  registerEngineRoutes(ctx)
  const server = createServer((req, res) => {
    const route = routes.get(new URL(req.url, 'http://localhost').pathname)
    if (route) void route.handler(req, res)
    else { res.statusCode = 404; res.end() }
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  const post = (body, headers = { origin }) => fetch(origin + '/plugins/xiaomi-mimo-tts/engine-selection', {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  })
  try {
    const before = service.engineState()
    const change = { provider: before.provider, engineRevision: before.revision, selection: { ...before.selection, voice: 'second' } }
    for (const headers of [{}, { 'x-dsh-speech-adapter': '0' }, { origin: 'https://foreign.test' }, { origin, 'sec-fetch-site': 'cross-site' }]) assert.equal((await post(change, headers)).status, 403)
    const selection = await post(change, { 'x-dsh-speech-adapter': '1' })
    assert.equal(selection.status, 200)
    assert.equal((await selection.json()).selection.voice, 'second')
    assert.equal((await post(change)).status, 409)
    const current = service.engineState()
    const switchBody = { provider: current.provider, engineRevision: current.revision, configurationId: 'secondary' }
    for (const headers of [{}, { origin: 'https://foreign.test' }, { origin, 'sec-fetch-site': 'cross-site' }]) assert.equal((await post(switchBody, headers)).status, 403)
    assert.equal((await post(switchBody)).status, 400)
    engineStateStore.accept(current)
    try {
      const nativeFetch = globalThis.fetch
      globalThis.fetch = (path, init) => nativeFetch(origin + path, { ...init, headers: { ...init.headers, origin } })
      try { await saveExternalSelection(current, { ...current.selection, voice: 'first' }) } finally { globalThis.fetch = nativeFetch }
      assert.equal(engineStateStore.getSnapshot().engine.selection.voice, 'first')
      assert.equal(service.engineState().configurationId, 'primary')
    } finally { engineStateStore.accept({ provider: 'xiaomi', revision: 1, name: 'xiaomi', ready: true, formats: ['wav'], maxTextLength: 1000, streaming: true }) }
    off()
    assert.equal(service.currentProvider(), 'xiaomi')
  } finally {
    for (const dispose of cleanup.reverse()) await dispose?.()
    off(); await service.dispose(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve))
  }
})

test('desktop selection writes require the marker and reject cross-origin browser requests', async () => {
  const routes = new Map(), cleanup = []
  const service = new HostSpeechService(() => resolveTtsSettings({}))
  const adapter = configurableProvider(), configure = adapter.configure
  let configurationCalls = 0
  adapter.configure = async (...args) => { configurationCalls += 1; return configure(...args) }
  const off = service.registerProvider(adapter)
  const ctx = { speechSynthesis: service, effect(fn) { cleanup.push(fn()) },
    webServer: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path) } } }
  registerEngineRoutes(ctx)
  const server = createServer((req, res) => {
    const route = routes.get(new URL(req.url, 'http://localhost').pathname)
    if (route) void route.handler(req, res)
    else { res.statusCode = 404; res.end() }
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  const nativeFetch = globalThis.fetch
  try {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom('absent', 'same', 'foreign', 'malformed', 'file'),
      fc.constantFrom(undefined, 'same-origin', 'none', 'same-site', 'cross-site', 'other'),
      fc.constantFrom(undefined, '1', '0', 'other'),
      async (originKind, site, marker) => {
        const before = service.engineState()
        const callsBefore = configurationCalls
        const voice = before.selection.voice === 'first' ? 'second' : 'first'
        const headers = { 'content-type': 'application/json' }
        if (originKind !== 'absent') headers.origin = { same: origin, foreign: 'https://foreign.test', malformed: 'not a url', file: 'file:///tmp' }[originKind]
        if (site !== undefined) headers['sec-fetch-site'] = site
        if (marker !== undefined) headers['x-dsh-speech-adapter'] = marker
        const allowed = (originKind === 'same' || (originKind === 'absent' && site === undefined && marker === '1'))
          && site !== 'same-site' && site !== 'cross-site'
        const response = await nativeFetch(origin + '/plugins/xiaomi-mimo-tts/engine-selection', { method: 'POST', headers,
          body: JSON.stringify({ provider: before.provider, engineRevision: before.revision, selection: { ...before.selection, voice } }) })
        const body = await response.json()
        assert.equal(response.status, allowed ? 200 : 403)
        if (allowed) {
          assert.equal(body.selection.voice, voice)
          assert.equal(service.engineState().selection.voice, voice)
          assert.equal(configurationCalls, callsBefore + 1)
        } else {
          assert.equal(body.error, 'cross-origin-denied')
          assert.equal(service.engineState().revision, before.revision)
          assert.deepEqual(service.engineState().selection, before.selection)
          assert.equal(configurationCalls, callsBefore)
        }
      }), { seed: 0xce081bc, numRuns: 200 })

    globalThis.fetch = (path, init) => {
      assert.equal(init.headers['x-dsh-speech-adapter'], '1')
      return nativeFetch(origin + path, init)
    }
    await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom('first', 'second'), { minLength: 1, maxLength: 8 }), async voices => {
      for (const voice of voices) {
        const before = service.engineState()
        const accepted = await saveExternalSelection(before, { ...before.selection, voice })
        assert.equal(accepted.selection.voice, voice)
        assert.equal(service.engineState().selection.voice, voice)
      }
    }), { seed: 0xd35c, numRuns: 25 })
  } finally {
    globalThis.fetch = nativeFetch
    engineStateStore.accept({ provider: 'xiaomi', revision: 1, name: 'xiaomi', ready: true, formats: ['wav'], maxTextLength: 1000, streaming: true })
    for (const dispose of cleanup.reverse()) await dispose?.()
    off(); await service.dispose(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve))
  }
})
