import { createServer } from 'node:http'
import { once } from 'node:events'
import { registerHooks, stripTypeScriptTypes } from 'node:module'

export const sourceRoot = new URL('../../src/', import.meta.url).href
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './studio-worker.js') return next(new URL('../../lib/studio-worker.js', import.meta.url).href, context)
    if (context.parentURL?.startsWith(sourceRoot) && specifier.startsWith('.') && specifier.endsWith('.js')) {
      try { return next(specifier.slice(0, -3) + '.ts', context) } catch { return next(specifier, context) }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.startsWith(sourceRoot) || !url.endsWith('.ts')) return next(url, context)
    const { source } = next(url, { ...context, format: 'module' })
    return { format: 'module', source: stripTypeScriptTypes(String(source), { mode: 'transform', sourceUrl: url }) }
  },
})

const { TTS_DESKTOP_WRITE_HEADER } = await import('../../src/constants.ts')

export async function serveRoutes(t, speech, register) {
  const routes = new Map()
  const disposers = []
  register({
    speechSynthesis: speech,
    get: name => name === 'speechSynthesis' ? speech : undefined,
    effect: setup => disposers.push(setup()),
    webServer: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path) } },
  })
  const server = createServer((req, res) => { void routes.get(req.url.split('?')[0]).handler(req, res) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    for (const dispose of disposers.reverse()) dispose()
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
  })
  return `http://127.0.0.1:${server.address().port}`
}

export const jsonHeaders = { 'content-type': 'application/json', [TTS_DESKTOP_WRITE_HEADER]: '1' }
