import { stateWriter } from './sse-writer.js'
import type { Context } from '@deepseek-ai/cordis'
import type { ExternalSpeechConfigurationChange } from '../host-api.js'
import { TTS_API_KEY_STATUS_EVENT, TTS_ENGINE_EVENTS_ROUTE, TTS_ENGINE_STATE_ROUTE, TTS_ENGINE_SELECTION_ROUTE } from '../constants.js'
import { json, readJsonBody, sameOriginRequest, isJsonContentType } from './http.js'
import { TtsProviderError } from './provider-error.js'
const MAX_ENGINE_SSE_CONNECTIONS = 32
export function registerEngineRoutes(ctx: Context, credentials?: { read: () => Record<string, string>; subscribe: (listener: () => void) => () => void }): void {
  const connections = new Set<() => void>(); const credentialListeners = new Set<(payload: string) => void>()
  let credentialPayload = credentials ? JSON.stringify(credentials.read()) : undefined
  if (credentials) ctx.effect(() => credentials.subscribe(() => {
    const payload = JSON.stringify(credentials.read()); if (payload === credentialPayload) return; credentialPayload = payload; for (const listener of credentialListeners) listener(payload)
  }))
  ctx.effect(() => () => { for (const close of connections) close(); connections.clear() })
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: TTS_ENGINE_SELECTION_ROUTE,
    async handler(req, res) {
      if (req.method !== 'POST') { res.setHeader('allow', 'POST'); json(res, 405, { error: 'method-not-allowed' }); return }
      if (!sameOriginRequest(req, true)) { json(res, 403, { error: 'cross-origin-denied' }); return }
      if (!isJsonContentType(req)) { json(res, 415, { error: 'invalid-content-type' }); return } const controller = new AbortController()
      const close = () => { if (!res.writableEnded) controller.abort() }; res.once('close', close)
      try {
        const body = await readJsonBody(req, 16384) as Record<string, unknown>
        if (!body || typeof body.provider !== 'string' || !body.provider.startsWith('external:') || !Number.isSafeInteger(body.engineRevision)
          || Object.keys(body).some(key => !['provider', 'engineRevision', 'selection', 'configurationId'].includes(key))) throw new TtsProviderError('external-selection-invalid', undefined, 400)
        let change: ExternalSpeechConfigurationChange
        if (body.configurationId !== undefined) {
          if (typeof body.configurationId !== 'string' || body.selection !== undefined) throw new TtsProviderError('external-selection-invalid', undefined, 400)
          change = { configurationId: body.configurationId }
        } else {
          const selection = body.selection as Record<string, unknown> | undefined
          if (!selection || typeof selection.model !== 'string' || typeof selection.voice !== 'string'
            || (selection.speechInstruction !== undefined && typeof selection.speechInstruction !== 'string')
            || Object.keys(selection).some(key => !['model', 'voice', 'speechInstruction'].includes(key))) throw new TtsProviderError('external-selection-invalid', undefined, 400)
          change = { selection: { model: selection.model, voice: selection.voice, ...(selection.speechInstruction === undefined ? {} : { speechInstruction: selection.speechInstruction }) } }
        }
        const state = await ctx.speechSynthesis.configureProvider({ provider: body.provider as `external:${string}`, engineRevision: body.engineRevision as number,
          ...change, signal: controller.signal })
        json(res, 200, state)
      } catch (error) { json(res, error instanceof TtsProviderError ? error.status : 400, { error: error instanceof TtsProviderError ? error.code : 'external-selection-invalid' }) }
      finally { res.off('close', close) }
    },
  }))
  for (const events of [false, true]) ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: events ? TTS_ENGINE_EVENTS_ROUTE : TTS_ENGINE_STATE_ROUTE,
    handler(req, res) {
      if (req.method !== 'GET') { res.setHeader('allow', 'GET'); json(res, 405, { error: 'method-not-allowed' }); return }
      if (!sameOriginRequest(req)) { json(res, 403, { error: 'cross-origin-denied' }); return } res.setHeader('cache-control', 'no-store')
      if (!events) { json(res, 200, ctx.speechSynthesis.engineState()); return }
      if (connections.size >= MAX_ENGINE_SSE_CONNECTIONS) { json(res, 429, { error: 'too-many-connections' }); return } res.setHeader('content-type', 'text/event-stream; charset=utf-8')
      res.setHeader('x-accel-buffering', 'no')
      const writer = stateWriter(res)
      const changesOnly = new URL(req.url ?? '/', 'http://localhost').searchParams.get('changes') === '1'
      const send = () => writer.send('state', () => {
        const state = changesOnly ? { revision: ctx.speechSynthesis.engineRevision } : ctx.speechSynthesis.engineState()
        return `data: ${JSON.stringify(state)}\n\n`
      })
      const sendCredentials = (payload: string) => writer.send('credentials', () => `event: ${TTS_API_KEY_STATUS_EVENT}\ndata: ${payload}\n\n`)
      const off = ctx.speechSynthesis.subscribeEngine(send)
      if (credentials) credentialListeners.add(sendCredentials)
      const heartbeat = setInterval(() => writer.send('heartbeat', () => ': heartbeat\n\n'), 25000)
      heartbeat.unref()
      const close = () => {
        writer.dispose()
        off()
        credentialListeners.delete(sendCredentials)
        clearInterval(heartbeat)
        connections.delete(close)
        if (!res.writableEnded) res.end()
      }
      connections.add(close); res.once('close', close); send(); if (credentialPayload !== undefined) sendCredentials(credentialPayload)
    },
  }))
}
