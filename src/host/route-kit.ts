import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { isJsonContentType, json, methodAllowed, readJsonBody, sameOriginRequest } from './http.js'
import { TtsProviderError } from './provider-error.js'
import { StudioScriptParseError } from '../text/studio-script-parser.js'
export interface JsonObjectOptions { limit?: number; largeMessage?: string; invalidMessage?: string }
export async function readJsonObject(req: IncomingMessage, options: JsonObjectOptions = {}): Promise<Record<string, unknown>> {
  let body: unknown
  try { body = options.limit === undefined ? await readJsonBody(req) : await readJsonBody(req, options.limit) } catch (error) {
    const large = error instanceof Error && error.message === 'request-body-too-large'
    throw new TtsProviderError( large ? 'request-body-too-large' : 'invalid-json', large ? options.largeMessage : options.invalidMessage, large ? 413 : 400)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) { throw new TtsProviderError('invalid-request', options.invalidMessage, 400) } return body as Record<string, unknown>
}
export function sendRouteError(res: ServerResponse, error: unknown, fallbackCode: string, includeMessage = false): void {
  if (res.destroyed || res.writableEnded) return; if (error instanceof StudioScriptParseError) { json(res, error.status, { error: error.code, lineNumber: error.lineNumber }); return }
  if (error instanceof TtsProviderError) { json(res, error.status, includeMessage ? { error: error.code, message: error.message } : { error: error.code }); return }
  json(res, includeMessage ? 502 : 500, includeMessage ? { error: fallbackCode, message: fallbackCode } : { error: fallbackCode })
}
export interface SameOriginRouteOptions {
  path: string; methods: readonly string[]; write?: boolean; requireJson?: boolean; jsonErrorCode?: string; description?: string; fallbackError?: string; includeMessage?: boolean
  abortable?: boolean; originFirst?: boolean; handler: (req: IncomingMessage, res: ServerResponse, controller: AbortController) => void | Promise<void>
}
export function registerSameOriginRoute(ctx: Context, options: SameOriginRouteOptions): void {
  const { path, methods, write = false, requireJson = false, jsonErrorCode = 'json-required', description, fallbackError = 'request-failed', includeMessage = false, abortable = false, originFirst = true, handler } = options
  ctx.effect(() => {
    const controllers = abortable ? new Set<AbortController>() : null
    const unregister = ctx.webServer.register({
      kind: 'exact', path,
      async handler(req, res) {
        if (originFirst && !sameOriginRequest(req, write)) { json(res, 403, { error: 'cross-origin-denied' }); return } if (!methodAllowed(req, res, methods)) return
        if (!originFirst && !sameOriginRequest(req, write)) { json(res, 403, { error: 'cross-origin-denied' }); return }
        if (requireJson && !isJsonContentType(req)) { json(res, 415, { error: jsonErrorCode }); return } const controller = new AbortController(); const onAbort = () => controller.abort()
        if (controllers) { controllers.add(controller); req.once('aborted', onAbort); res.once('close', onAbort) }
        try { await handler(req, res, controller) } catch (error) { sendRouteError(res, error, fallbackError, includeMessage) } finally { if (controllers) { controllers.delete(controller); req.off('aborted', onAbort); res.off('close', onAbort) } }
      },
    })
    return () => { unregister(); if (controllers) { for (const controller of controllers) controller.abort(); controllers.clear() } }
  }, description)
}
