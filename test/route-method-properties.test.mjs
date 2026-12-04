import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'
import { listenLoopback } from './helpers/loopback.mjs'

const { registerStudioRoutes } = await loadClientModule('src/host/studio-routes.ts')
const { registerOpenApiRoutes } = await loadClientModule('src/host/open-api-routes.ts')
const { registerMossRoutes } = await loadClientModule('src/host/moss-routes.ts')
const constants = await loadClientModule('src/constants.ts')

test('generated disallowed methods return the correct Allow header before invoking services', async () => {
  const routes = [], disposers = []
  const forbiddenService = new Proxy({}, { get() { throw new Error('unexpected service call') } })
  const ctx = { speechStudio: forbiddenService, speechSynthesis: forbiddenService, logger: { warn() {} },
    effect(callback) { const dispose = callback(); if (typeof dispose === 'function') disposers.push(dispose) },
    webServer: { register(route) { routes.push(route); return () => {} } } }
  registerStudioRoutes(ctx)
  registerOpenApiRoutes(ctx, () => '')
  registerMossRoutes(ctx, () => ({}))
  const routeMethods = [
    [constants.TTS_STUDIO_STATE_ROUTE, ['GET']], [constants.TTS_STUDIO_EVENTS_ROUTE, ['GET']],
    [constants.TTS_STUDIO_ROLES_ROUTE, ['POST', 'PATCH', 'DELETE']], [constants.TTS_STUDIO_SCRIPTS_ROUTE, ['POST', 'DELETE']],
    [constants.TTS_STUDIO_TASKS_ROUTE, ['POST', 'DELETE']], [constants.TTS_STUDIO_PREVIEW_ROUTE, ['POST']],
    [constants.TTS_STUDIO_AUDIO_ROUTE, ['GET', 'HEAD']], [constants.TTS_CAPABILITIES_ROUTE, ['GET']],
    [constants.TTS_EXPORT_ROUTE, ['POST']], [constants.TTS_OPEN_SYNTHESIZE_ROUTE, ['POST']],
    [`${constants.TTS_DOWNLOAD_ROUTE}/id`, ['GET', 'HEAD']], [constants.TTS_OPEN_STUDIO_ROUTE, ['GET', 'POST']],
    [constants.TTS_MOSS_PROBE_ROUTE, ['POST']], [constants.TTS_MOSS_SYNTH_ROUTE, ['POST']],
  ]
  const studioPaths = new Set(routeMethods.slice(0, 7).map(([path]) => path))
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname
    const route = routes.find(entry => entry.kind === 'exact' ? entry.path === path : path.startsWith(`${entry.path}/`))
    if (!route) { res.statusCode = 404; res.end(); return }
    Promise.resolve(route.handler(req, res)).catch(() => { res.statusCode = 500; res.end() })
  })
  const base = await listenLoopback(server)
  try {
    await fc.assert(fc.asyncProperty(fc.constantFrom(...routeMethods), fc.constantFrom('GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'),
      async ([path, allowed], method) => {
        fc.pre(!allowed.includes(method))
        const response = await fetch(base + path, { method, headers: { 'x-dsh-speech-adapter': '1' } })
        assert.equal(response.status, 405)
        assert.equal(response.headers.get('allow'), allowed.join(', '))
        if (method !== 'HEAD') assert.deepEqual(await response.json(), { error: 'method-not-allowed' })
      }), { seed: 0x405f, numRuns: 150 })
    await fc.assert(fc.asyncProperty(fc.constantFrom(...routeMethods), fc.constantFrom('GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'),
      async ([path, allowed], method) => {
        fc.pre(!allowed.includes(method))
        const response = await fetch(base + path, { method, headers: { origin: 'https://foreign.test', 'x-dsh-speech-adapter': '1' } })
        const originFirst = studioPaths.has(path)
        assert.equal(response.status, originFirst ? 403 : 405)
        assert.equal(response.headers.get('allow'), originFirst ? null : allowed.join(', '))
        if (method !== 'HEAD') assert.deepEqual(await response.json(), { error: originFirst ? 'cross-origin-denied' : 'method-not-allowed' })
      }), { seed: 0x405a, numRuns: 150 })
  } finally {
    for (const dispose of disposers.reverse()) await dispose()
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve))
  }
})
