import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { Context } from '@deepseek-ai/cordis'
import ToolsService from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { PtcToolRegistry } from '@deepseek-ai/dsh-tool-registry-ptc'
import { loadClientModule } from './helpers/client-modules.mjs'
import { listenLoopback } from './helpers/loopback.mjs'

const { registerQqbotStatusRoute, readQqbotStatus } = await loadClientModule('src/host/qqbot-status.ts')
const { loadQqbotStatus } = await loadClientModule('src/client/settings/qqbot-status.ts')
const { TTS_QQ_STATUS_ROUTE } = await loadClientModule('src/constants.ts')

const sender = {
  name: 'qqbot_send_file', description: 'secret fixture description',
  parameters: { type: 'object', properties: {} },
  output: { schema: { type: 'object', additionalProperties: true }, render: () => [] },
  execute: async () => ({}),
}

test('QQ status follows real tool service and sender registrations through a read-only same-origin route', async () => {
  const ctx = new Context(), routes = new Map()
  ctx.provide('webServer', { register(route) { routes.set(route.path, route.handler); return () => routes.delete(route.path) } })
  ctx.provide('systemPrompt', { tools() {} })
  await ctx.plugin({ inject: ['webServer'], apply: registerQqbotStatusRoute }).await()
  const server = createServer((req, res) => {
    const route = routes.get(new URL(req.url, 'http://localhost').pathname)
    if (route) route(req, res)
    else { res.statusCode = 404; res.end() }
  })
  try {
    const base = await listenLoopback(server)
    const read = async () => {
      const response = await fetch(`${base}${TTS_QQ_STATUS_ROUTE}`)
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('cache-control'), 'no-store')
      return response.json()
    }
    assert.deepEqual(await read(), { toolsReady: false, relayReady: false, sender: 'unknown', lastTurn: null })
    await ctx.plugin(ToolsService).await()
    assert.deepEqual(await read(), { toolsReady: false, relayReady: false, sender: 'unknown', lastTurn: null }, 'a service without a root is not ready and cannot establish absence')
    ctx.tools.setRoot(new NativeToolRegistry())
    assert.deepEqual(await read(), { toolsReady: true, relayReady: false, sender: 'missing', lastTurn: null })
    const removeSender = ctx.tools.register(sender)
    assert.equal((await read()).sender, 'available')

    ctx.provide('speechSynthesis', { hasDelivery: id => id === 'qqbot' })
    ctx.provide('qqbotSpeech', { lastTurn: () => ({ time: 1, sender: 'available', voice: 'missing' }) })
    assert.deepEqual(await read(), { toolsReady: true, relayReady: true, sender: 'available', lastTurn: { time: 1, sender: 'available', voice: 'missing' } })
    removeSender()
    assert.equal((await read()).sender, 'missing')

    const foreign = await fetch(`${base}${TTS_QQ_STATUS_ROUTE}`, { headers: { origin: 'https://untrusted.invalid' } })
    assert.equal(foreign.status, 403)
    const post = await fetch(`${base}${TTS_QQ_STATUS_ROUTE}`, { method: 'POST' })
    assert.equal(post.status, 405)
    assert.equal(post.headers.get('allow'), 'GET')
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve))
    await ctx.fiber.dispose()
    assert.equal(routes.size, 0)
  }
})

test('program tool mode does not claim that a QQ sender binding is present or missing', async () => {
  const ctx = new Context()
  ctx.provide('systemPrompt', { tools() {} })
  try {
    await ctx.plugin(ToolsService).await()
    ctx.tools.setRoot(new PtcToolRegistry(ctx, { name: 'run_code' }))
    assert.equal(readQqbotStatus(ctx).sender, 'unknown')
    ctx.tools.register(sender)
    assert.equal(readQqbotStatus(ctx).sender, 'unknown')
  } finally { await ctx.fiber.dispose() }
})

test('client rejects malformed status data and propagates request cancellation', async () => {
  const previous = globalThis.fetch
  try {
    const expected = { toolsReady: true, relayReady: true, sender: 'available', lastTurn: { time: Date.now(), sender: 'available', voice: 'missing' } }
    globalThis.fetch = async () => Response.json(expected)
    assert.deepEqual(await loadQqbotStatus(new AbortController().signal), expected)
    globalThis.fetch = async () => Response.json({ ...expected, lastTurn: { ...expected.lastTurn, time: 1e100 } })
    await assert.rejects(loadQqbotStatus(new AbortController().signal), { message: 'qq-status-invalid' })
    globalThis.fetch = async () => new Response(null, { status: 503 })
    await assert.rejects(loadQqbotStatus(new AbortController().signal), { message: 'qq-status-unavailable' })
    globalThis.fetch = async (_url, init) => { init.signal.throwIfAborted(); return Response.json(expected) }
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(loadQqbotStatus(controller.signal), { name: 'AbortError' })
  } finally { globalThis.fetch = previous }
})
