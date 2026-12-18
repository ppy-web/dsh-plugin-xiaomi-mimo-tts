import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { CALL_PRESENCE_HEARTBEAT_MS, CALL_PRESENCE_ROUTE } from '../constants.js'
import { isJsonContentType, json, methodAllowed, sameOriginRequest } from './http.js'
import { readJsonObject, sendRouteError } from './route-kit.js'

const TTL_MS = CALL_PRESENCE_HEARTBEAT_MS * 3
const RETIRED_LIMIT = 128
const CALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const ACTIVE_CALL = 'A live two-way voice call is connected in this session. By default, answer conversationally for direct read-aloud in 1–3 sentences, without Markdown. If you need the user to choose, ask one question at a time. When the user asks to see the complete content, give the full answer in the format they requested.'
const ENDED_CALL = 'The live voice call in this session has ended. The earlier voice-call reply guidance no longer applies; respond normally to the user’s current request.'

interface Lease {
  readonly session: Session
  readonly peerId: string
  readonly callId: string
  readonly stopWatchingPeer: () => void
  expiresAt: number
}

export function registerCallPresence(ctx: Context, enabled: () => boolean, subscribe: (listener: () => void) => () => void): void {
  ctx.inject(['sessions', 'systemPrompt', 'sessionController', 'workspaceRegistry'] as never, host => {
    const sessions = host.sessions
    const registry = (host as unknown as { readonly workspaceRegistry: { readonly archivedSessionIds: readonly SessionId[] } }).workspaceRegistry
    const isArchived = (id: SessionId) => registry.archivedSessionIds.includes(id)
    const heardCall = new WeakSet<Session>()
    const retired = new Map<string, number>()
    let lease: Lease | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let disposed = false
    const keyOf = (peerId: string, sessionId: string, callId: string) => JSON.stringify([peerId, sessionId, callId])
    const prune = (now: number) => {
      for (const [key, expires] of retired) if (expires <= now) retired.delete(key)
    }
    const retire = (key: string) => {
      const now = Date.now()
      prune(now)
      retired.delete(key)
      retired.set(key, now + TTL_MS)
      if (retired.size > RETIRED_LIMIT) retired.delete(retired.keys().next().value!)
    }
    const release = () => {
      if (lease) {
        retire(keyOf(lease.peerId, lease.session.id, lease.callId))
      }
      lease?.stopWatchingPeer()
      lease = undefined
      clearTimeout(timer)
      timer = undefined
    }
    const current = (): Lease | undefined => {
      if (lease && (!enabled() || isArchived(lease.session.id) || lease.expiresAt <= Date.now() || sessions.get(lease.session.id) !== lease.session)) release()
      return lease
    }
    const extend = (active: Lease) => {
      active.expiresAt = Date.now() + TTL_MS
      clearTimeout(timer)
      timer = setTimeout(() => { if (lease === active) release() }, TTL_MS)
      timer.unref()
    }

    host.effect(() => host.systemPrompt.context({
      name: 'xiaomi:voice-call', order: 312, required: true, interpolate: false,
      text: ({ session }) => {
        if (!session || session.header.origin === 'subagent') return ''
        if (current()?.session === session) {
          heardCall.add(session)
          return ACTIVE_CALL
        }
        // The Host persists and supersedes runtime-context snapshots. Keep this marker
        // stable for this live Session; assembly may be evaluated before final admission.
        return heardCall.has(session) ? ENDED_CALL : ''
      },
    }), 'xiaomi-mimo-tts: call prompt context')

    host.effect(() => {
      const offSettings = subscribe(() => { current() })
      const offSession = host.on('session/disposed', (session) => { if (lease?.session === session) release() }, { global: true })
      const offRoute = host.webServer.register({
        kind: 'exact', path: CALL_PRESENCE_ROUTE, auth: 'required',
        async handler(req, res, peer) {
          if (!methodAllowed(req, res, ['POST'])) return
          if (!sameOriginRequest(req, true)) return json(res, 403, { error: 'cross-origin-denied' })
          if (!peer || peer.principal.kind !== 'owner' || peer.signal.aborted) return json(res, 403, { error: 'owner-required' })
          if (!isJsonContentType(req)) return json(res, 415, { error: 'json-required' })
          try {
            const body = await readJsonObject(req, { limit: 1024 })
            if (disposed || peer.signal.aborted) return json(res, 403, { error: 'owner-required' })
            const { action, sessionId, callId } = body
            if (Object.keys(body).some(key => !['action', 'sessionId', 'callId'].includes(key))
              || (action !== 'begin' && action !== 'renew' && action !== 'end')
              || typeof sessionId !== 'string' || !sessionId || sessionId.length > 128
              || typeof callId !== 'string' || !CALL_ID.test(callId)) {
              return json(res, 400, { error: 'invalid-request' })
            }
            let active = current()
            const key = keyOf(peer.id, sessionId, callId)
            const matches = () => active?.session.id === sessionId && active.callId === callId && active.peerId === peer.id
            if (action === 'end') {
              if (matches()) release()
              // Remember an end that overtakes begin in another HTTP request.
              else retire(key)
              if (active && !matches()) return json(res, 409, { error: 'call-presence-conflict' })
              return json(res, 200, { ok: true })
            }
            if (!enabled()) return json(res, 403, { error: 'call-disabled' })
            const id = sessionId as SessionId
            if (isArchived(id)) return json(res, 404, { error: 'invalid-session' })
            let session = sessions.get(id)
            // The Web client can already be following stored history while its Agent is still cold.
            if (action === 'begin' && !session && !active) {
              prune(Date.now())
              if (retired.has(key)) return json(res, 409, { error: 'call-presence-expired' })
              const resolved = await host.sessionController.resolveAgent(id)
              if (disposed || peer.signal.aborted) return json(res, 403, { error: 'owner-required' })
              if (!enabled()) return json(res, 403, { error: 'call-disabled' })
              if (isArchived(id) || 'error' in resolved) return json(res, 404, { error: 'invalid-session' })
              session = sessions.get(id)
              if (session !== resolved.agent.session) return json(res, 404, { error: 'invalid-session' })
              active = current()
            }
            if (!session || session.header.origin === 'subagent') return json(res, 404, { error: 'invalid-session' })
            if (active) {
              if (!matches() || active.session !== session) return json(res, 409, { error: 'call-presence-conflict' })
              extend(active)
            } else if (action === 'begin') {
              prune(Date.now())
              if (retired.has(key)) return json(res, 409, { error: 'call-presence-expired' })
              peer.signal.addEventListener('abort', release, { once: true })
              lease = { session, callId, peerId: peer.id, stopWatchingPeer: () => peer.signal.removeEventListener('abort', release), expiresAt: 0 }
              extend(lease)
            } else {
              return json(res, 409, { error: 'call-presence-expired' })
            }
            json(res, 200, { ok: true })
          } catch (error) { sendRouteError(res, error, 'call-presence-failed') }
        },
      })
      return () => { disposed = true; release(); retired.clear(); offRoute(); offSession(); offSettings() }
    }, 'xiaomi-mimo-tts: call presence')
  })
}
