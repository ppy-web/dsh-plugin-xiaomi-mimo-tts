import { TTS_TOOLS } from '../tool-names.js'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import { randomUUID } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import { CALL_API_ROUTE, CALL_CONTROL_ROUTE, CALL_EVENTS_ROUTE } from '../constants.js'
import type { VoiceCallRequest, VoiceCallService } from '../types/call-invitation.js'
import { hostRecognizer } from '../passport/recognition.js'
import { isJsonContentType, json, methodAllowed, sameOriginRequest } from './http.js'
import { authorize } from './open-api-routes.js'
import { readJsonObject, sendRouteError } from './route-kit.js'
import { VoiceCalls } from './voice-call-service.js'
import { TtsProviderError } from './provider-error.js'
import { registerWaitingCalls } from './waiting-calls.js'

interface SessionQueryRecord { header: { id: string; origin?: string }; live: boolean; persisted: boolean; formatStatus?: string }
interface SessionQuery { listSessions(signal?: AbortSignal): Promise<readonly SessionQueryRecord[]> }
function isArchived(ctx: Context, sessionId: string): boolean {
  const registry = (ctx as unknown as { get: (name: string) => unknown }).get('workspaceRegistry') as { readonly archivedSessionIds: readonly string[] } | undefined
  return registry?.archivedSessionIds.includes(sessionId) === true
}
async function isCallableSession(ctx: Context, sessionId: string): Promise<boolean> {
  if (isArchived(ctx, sessionId)) return false
  const live = ctx.get?.('sessions')?.get(sessionId as SessionId)
  if (live !== undefined) return live.header.origin !== 'subagent'
  const query = (ctx as unknown as { get?: (name: string) => unknown }).get?.('sessionQuery') as SessionQuery | undefined
  if (query === undefined) return false
  try {
    const record = (await query.listSessions()).find(item => item.header.id === sessionId)
    return record !== undefined && (record.live || record.persisted) && record.formatStatus !== 'migration-required' && record.header.origin !== 'subagent'
  } catch {
    return false
  }
}
function checkedSessionId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) throw new TtsProviderError('invalid-call', undefined, 400)
  return value.trim()
}

export function registerCallTool(ctx: Context, calls: VoiceCalls) {
  const properties = {
    reason: { type: 'string', description: 'Reason shown before answering (1–120 characters).' },
    opening: { type: 'string', description: 'Spoken greeting (1–500 characters). Defaults to reason.' },
    timeout: { type: 'integer', description: 'Whole seconds to ring (5–60, default 30).' },
    mode: { type: 'string', enum: ['ring', 'notify'], description: 'ring (default) waits for an answer before speaking. notify presents one spoken line and text without opening the microphone. The user can choose to connect.' },
  } as const
  return ctx.tools.register({
    name: TTS_TOOLS.call,
    description: 'Call the user in this chat on request or for an agreed reminder. Only a connected result confirms they answered this call. Do not redial after a decline or missed call.',
    parameters: { type: 'object', additionalProperties: false, required: ['reason'], properties },
    output: {
      schema: { type: 'object', properties: { callId: { type: 'string' }, status: { type: 'string' }, expiresAt: { type: 'number' } }, required: ['callId', 'status', 'expiresAt'], additionalProperties: false },
      presentationMeta: (_args, value) => ({ xiaomiSpeech: (value as { status: string }).status }),
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, { agent, signal }) {
      signal.throwIfAborted()
      if (!agent || agent.session.header.origin === 'subagent') throw new TtsProviderError('main-session-required', undefined, 403)
      const input = { ...args as VoiceCallRequest, sessionId: agent.session.id }
      if (Object.keys(input).some(key => key !== 'sessionId' && key !== 'requestId' && !Object.hasOwn(properties, key))) {
        throw new TtsProviderError('invalid-call', `No call was placed because an argument was unrecognized. ${TTS_TOOLS.call} requires reason. Optional fields are opening (spoken greeting), timeout and mode. For example, ${TTS_TOOLS.call}({ reason: "Test call" }).`, 400)
      }
      const { callId } = calls.invite(input, 'agent')
      return calls.waitForAnswer(callId, signal, 'agent')
    },
  })
}

export function registerVoiceCalls(ctx: Context, enabled: VoiceCalls['enabled'], token: () => string, subscribe: (fn: () => void) => () => void) {
  const live = (id: string) => ctx.get('sessions')?.get(id as SessionId)
  const turnState = new WeakMap<Session, boolean>()
  const calls = new VoiceCalls(enabled, () => hostRecognizer(ctx.get('speechToText')).check(), sessionId => {
    const session = live(sessionId)
    return session !== undefined && session.header.origin !== 'subagent' && !isArchived(ctx, sessionId)
  }, {
    isSessionIdle(id) {
      const session = live(id)
      if (!session) return false
      const state = turnState.get(session)
      if (state !== undefined) return state
      const edge = session.ownEvents().findLast(event => event.type === 'turn/start' || event.type === 'turn/end')
      const idle = edge?.type !== 'turn/start'
      turnState.set(session, idle)
      return idle
    },
  })
  registerWaitingCalls(ctx, calls)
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
  ctx.inject(['sessions'], child => {
    child.on('session/event', (session, event) => {
      if (event.type === 'turn/start' || event.type === 'turn/end') { turnState.set(session, event.type === 'turn/end'); calls.update() }
    }, { global: true })
    child.on('session/disposed', session => calls.invalidateSession(session.id), { global: true })
    type WorkspaceSessionEvents = {
      'workspace/session-archived': (event: { sessionId: SessionId }) => void
      'workspace/session-stop': (event: { sessionIds: readonly SessionId[] }) => void
      'workspace/session-deleted': (event: { sessionIds: readonly SessionId[] }) => void
    }
    const onWorkspace = child.on.bind(child) as <K extends keyof WorkspaceSessionEvents>(event: K, listener: WorkspaceSessionEvents[K], options: { global: boolean }) => void
    onWorkspace('workspace/session-archived', event => calls.invalidateSession(event.sessionId), { global: true })
    onWorkspace('workspace/session-stop', ({ sessionIds }) => { for (const sessionId of sessionIds) calls.invalidateSession(sessionId) }, { global: true })
    onWorkspace('workspace/session-deleted', ({ sessionIds }) => { for (const sessionId of sessionIds) calls.invalidateSession(sessionId) }, { global: true })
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
  return calls
}

export function registerInvitationRoutes(ctx: Context, calls: VoiceCalls, token: () => string) {
  const clientPeers = new Map<string, { peerId: string; response: ServerResponse }>()
  ctx.effect(() => {
    const clients = new Set<ServerResponse>()
    const unregister = ctx.webServer.register({
      kind: 'exact', path: CALL_EVENTS_ROUTE, auth: 'required',
      handler(req, res, peer) {
        if (!methodAllowed(req, res, ['GET'])) return
        if (!sameOriginRequest(req)) return json(res, 403, { error: 'cross-origin-denied' })
        if (peer?.principal.kind !== 'owner' || peer.signal.aborted) return json(res, 403, { error: 'owner-required' })
        if (clients.size >= 32) return json(res, 429, { error: 'too-many-connections' })
        const requested = new URL(req.url ?? '/', 'http://localhost').searchParams.get('client')
        const client = requested !== null && /^[A-Za-z0-9_-]{1,64}$/u.test(requested) ? requested : randomUUID()
        const previous = clientPeers.get(client)
        if (previous && previous.peerId !== peer.id) return json(res, 403, { error: 'client-owner-required' })
        clientPeers.set(client, { peerId: peer.id, response: res })
        previous?.response.end()
        clients.add(res)
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
        const off = calls.subscribe(JSON.stringify([peer.id, client]), (call, revoked) => res.write('data: ' + JSON.stringify({ client, call, revoked }) + '\n\n'))
        const timer = setInterval(() => res.write(': ping\n\n'), 15000)
        const abort = () => res.end()
        peer.signal.addEventListener('abort', abort, { once: true })
        res.once('close', () => {
          clearInterval(timer); clients.delete(res); off(); peer.signal.removeEventListener('abort', abort)
          if (clientPeers.get(client)?.response === res) clientPeers.delete(client)
        })
      },
    })
    return () => { unregister(); for (const client of clients) client.end() }
  })
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: CALL_CONTROL_ROUTE, auth: 'required',
    async handler(req, res, peer) {
      if (!methodAllowed(req, res, ['POST'])) return
      if (!sameOriginRequest(req, true)) return json(res, 403, { error: 'cross-origin-denied' })
      if (peer?.principal.kind !== 'owner' || peer.signal.aborted) return json(res, 403, { error: 'owner-required' })
      if (!isJsonContentType(req)) return json(res, 415, { error: 'json-required' })
      try {
        const { client, callId = '', action, visible, eligible, interacted } = await readJsonObject(req, { limit: 1024 })
        if (typeof client !== 'string' || typeof callId !== 'string' || typeof action !== 'string') return json(res, 400, { error: 'invalid-request' })
        const ownsClient = () => clientPeers.get(client)?.peerId === peer.id && !peer.signal.aborted
        if (!ownsClient()) return json(res, 403, { error: 'client-owner-required' })
        const scopedClient = JSON.stringify([peer.id, client])
        if (action === 'presence') {
          if (typeof visible !== 'boolean' || typeof eligible !== 'boolean' || (interacted !== undefined && typeof interacted !== 'boolean')) return json(res, 400, { error: 'invalid-request' })
          return json(res, 200, calls.reportPresence(scopedClient, { visible, eligible, ...(interacted === undefined ? {} : { interacted }) }))
        }
        if (action === 'accept' || action === 'notify') {
          const sessionId = calls.targetForClient(scopedClient, callId)
          if (sessionId && !(await isCallableSession(ctx, sessionId))) return json(res, 404, { error: 'invalid-session' })
          if (!ownsClient()) return json(res, 403, { error: 'client-owner-required' })
        }
        json(res, 200, calls.control(scopedClient, callId, action))
      } catch (error) { sendRouteError(res, error, 'call-error') }
    },
  }))
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: CALL_API_ROUTE, auth: 'anonymous',
    async handler(req, res) {
      const credential = token().trim()
      if (!methodAllowed(req, res, ['POST']) || !authorize(req, res, credential)) return
      if (!isJsonContentType(req)) return json(res, 415, { error: 'json-required' })
      try {
        const body = await readJsonObject(req, { limit: 8192 })
        if (Object.keys(body).some(key => !['sessionId', 'reason', 'opening', 'timeout', 'requestId', 'mode'].includes(key))) return json(res, 400, { error: 'unknown-request-field' })
        const sessionId = checkedSessionId(body.sessionId)
        const authorized = () => token().trim() === credential
        const eligible = async (id: string) => authorized() && await isCallableSession(ctx, id) && authorized()
        const callable = await eligible(sessionId)
        if (!authorized()) {
          // An in-flight POST admitted under an old credential cannot enter the queue.
          res.setHeader('www-authenticate', 'Bearer')
          return json(res, 401, { error: 'open-api-unauthorized' })
        }
        if (!callable) return json(res, 404, { error: 'invalid-session' })
        json(res, 202, calls.invite(body as unknown as VoiceCallRequest, 'http', { verifyTarget: eligible, isRelevant: authorized }))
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
