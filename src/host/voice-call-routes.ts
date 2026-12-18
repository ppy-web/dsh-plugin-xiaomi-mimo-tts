import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { randomUUID } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import { registerJobCalls } from './job-calls.js'
import { CALL_API_ROUTE, CALL_CONTROL_ROUTE, CALL_EVENTS_ROUTE } from '../constants.js'
import type { VoiceCallRequest, VoiceCallService } from '../types/call-invitation.js'
import { hostRecognizer } from '../passport/recognition.js'
import { isJsonContentType, json, methodAllowed, sameOriginRequest } from './http.js'
import { authorize } from './open-api-routes.js'
import { readJsonObject, registerSameOriginRoute, sendRouteError } from './route-kit.js'
import { VoiceCalls } from './voice-call-service.js'
import { TtsProviderError } from './provider-error.js'

interface SessionQueryRecord { header: { id: string; origin?: string } }
interface SessionQuery { listSessions(signal?: AbortSignal): Promise<readonly SessionQueryRecord[]> }
async function isCallableSession(ctx: Context, sessionId: string): Promise<boolean> {
  const live = ctx.get?.('sessions')?.get(sessionId as SessionId)
  if (live !== undefined) return live.header.origin !== 'subagent'
  const query = (ctx as unknown as { get?: (name: string) => unknown }).get?.('sessionQuery') as SessionQuery | undefined
  if (query === undefined || typeof query.listSessions !== 'function') return true
  try {
    const record = (await query.listSessions()).find(item => item.header.id === sessionId)
    return record !== undefined && record.header.origin !== 'subagent'
  } catch {
    return true
  }
}

export function registerCallTool(ctx: Context, calls: VoiceCalls) {
  return ctx.tools.register({
    name: 'voice_call',
    description: 'Ring the user in this chat when they requested a call or an agreed reminder is due. Waits for the answer. The greeting is spoken automatically on connection. Do not repeat it or redial after a decline or missed call.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['reason'],
      properties: {
        reason: { type: 'string', maxLength: 120, description: 'Short reason shown before answering.' },
        opening: { type: 'string', maxLength: 500, description: 'Spoken greeting after answering. Defaults to reason.' },
        timeout: { type: 'integer', minimum: 5, maximum: 60, description: 'Seconds to ring. Default 30.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { callId: { type: 'string' }, status: { type: 'string' }, expiresAt: { type: 'number' } }, required: ['callId', 'status', 'expiresAt'], additionalProperties: false },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, { agent, signal }) {
      signal.throwIfAborted()
      if (!agent || agent.session.header.origin === 'subagent') throw new TtsProviderError('main-session-required', undefined, 403)
      const { callId } = calls.invite({ ...args as VoiceCallRequest, sessionId: agent.session.id }, 'agent')
      return calls.waitForAnswer(callId, signal)
    },
  })
}

export function registerVoiceCalls(ctx: Context, enabled: VoiceCalls['enabled'], token: () => string, subscribe: (fn: () => void) => () => void) {
  const sessions = ctx.get?.('sessions')
  const calls = new VoiceCalls(enabled, () => hostRecognizer(ctx.get('speechToText')).check(), sessionId => sessions?.get(sessionId as SessionId)?.header.origin !== 'subagent')
  registerJobCalls(ctx, calls)
  const service: VoiceCallService = {
    invite: input => calls.invite(input),
    get: id => calls.get(id, 'plugin'),
    cancel: id => calls.cancel(id, 'plugin'),
    waitForAnswer: (id, signal) => calls.waitForAnswer(id, signal, 'plugin'),
  }
  ctx.provide('voiceCall', service)
  ctx.effect(() => {
    const unsubscribe = subscribe(() => calls.update())
    return () => { unsubscribe(); calls.dispose() }
  })
  ctx.inject(['tools'], child => child.effect(() => {
    let remove: (() => void) | undefined
    const update = () => {
      if (enabled('agent')) remove ??= registerCallTool(child, calls)
      else { remove?.(); remove = undefined }
    }
    update()
    const off = subscribe(update)
    return () => { off(); remove?.() }
  }))
  registerInvitationRoutes(ctx, calls, token)
}

export function registerInvitationRoutes(ctx: Context, calls: VoiceCalls, token: () => string) {
  ctx.effect(() => {
    const clients = new Set<ServerResponse>()
    const unregister = ctx.webServer.register({
      kind: 'exact', path: CALL_EVENTS_ROUTE,
      handler(req, res) {
        if (!methodAllowed(req, res, ['GET'])) return
        if (!sameOriginRequest(req)) return json(res, 403, { error: 'cross-origin-denied' })
        if (clients.size >= 32) return json(res, 429, { error: 'too-many-connections' })
        const requested = new URL(req.url ?? '/', 'http://localhost').searchParams.get('client')
        const client = requested !== null && /^[A-Za-z0-9_-]{1,64}$/u.test(requested) ? requested : randomUUID()
        clients.add(res)
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
        const off = calls.subscribe(client, (call, revoked) => res.write('data: ' + JSON.stringify({ client, call, revoked }) + '\n\n'))
        const timer = setInterval(() => res.write(': ping\n\n'), 15000)
        res.once('close', () => { clearInterval(timer); clients.delete(res); off() })
      },
    })
    return () => { unregister(); for (const client of clients) client.end() }
  })
  registerSameOriginRoute(ctx, {
    path: CALL_CONTROL_ROUTE, methods: ['POST'], write: true, requireJson: true,
    async handler(req, res) {
      const { client, callId, action } = await readJsonObject(req, { limit: 1024 })
      json(res, 200, calls.control(String(client), String(callId), String(action)))
    },
  })
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: CALL_API_ROUTE, auth: 'anonymous',
    async handler(req, res) {
      if (!methodAllowed(req, res, ['POST']) || !authorize(req, res, token())) return
      if (!isJsonContentType(req)) return json(res, 415, { error: 'json-required' })
      try {
        const body = await readJsonObject(req, { limit: 8192 })
        if (Object.keys(body).some(key => !['sessionId', 'reason', 'opening', 'timeout', 'requestId'].includes(key))) return json(res, 400, { error: 'unknown-request-field' })
        if (typeof body.sessionId === 'string' && !(await isCallableSession(ctx, body.sessionId))) return json(res, 404, { error: 'invalid-session' })
        json(res, 202, calls.invite(body as unknown as VoiceCallRequest, 'http'))
      } catch (error) { sendRouteError(res, error, 'call-error') }
    },
  }))
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix', path: CALL_API_ROUTE, auth: 'anonymous',
    handler(req, res) {
      if (!methodAllowed(req, res, ['GET', 'DELETE']) || !authorize(req, res, token())) return
      const path = new URL(req.url ?? '/', 'http://localhost').pathname
      const id = path.slice(path.lastIndexOf(CALL_API_ROUTE + '/') + CALL_API_ROUTE.length + 1)
      try { json(res, 200, req.method === 'GET' ? calls.get(id, 'http') : calls.cancel(id, 'http')) }
      catch (error) { sendRouteError(res, error, 'call-error') }
    },
  }))
}
