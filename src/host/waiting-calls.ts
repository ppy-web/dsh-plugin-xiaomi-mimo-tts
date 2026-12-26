import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import type { VoiceCallDispatch } from '../types/call-invitation.js'

export const WAITING_CALL_DELAY_MS = 60_000
const WAITING_TTL_MS = 15 * 60_000

type WaitSource = 'approval' | 'question' | 'plan'
interface DispatchSink {
  dispatch(candidate: VoiceCallDispatch): unknown
  update(): void
}

interface RequestAgent { readonly id: SessionId; readonly session: Session }
interface Request {
  readonly agent?: RequestAgent
  readonly signal?: AbortSignal
}
interface ApprovalRequest extends Request { readonly callId?: string }
interface QuestionRequest extends Request {
  readonly questions: readonly { readonly intent?: { readonly kind: 'plan-review' | 'approval'; readonly callId?: string } }[]
  readonly wait?: { readonly callId: string }
  readonly timeout?: { readonly id: string }
}
interface GoalEvent {
  readonly agent: RequestAgent
  readonly change: {
    readonly operation: 'create' | 'edit' | 'pause' | 'resume' | 'complete' | 'block' | 'clear'
    readonly ref: { readonly id: string; readonly revision: number }
    readonly goal?: { readonly phase: 'active' | 'paused' | 'blocked' | 'complete'; readonly blockedReason?: { readonly code: string } }
  }
}

// The host composes these optional packages; the plugin does not load new runtime modules.
type HostDomainEvents = {
  'approval/request': (req: ApprovalRequest, next: () => Promise<unknown>) => Promise<unknown>
  'user-questions/request': (req: QuestionRequest, next: () => Promise<unknown>) => Promise<unknown>
  'goal/changed': (event: GoalEvent) => void
  'workspace/session-archived': (event: { sessionId: SessionId }) => void
  'workspace/session-stop': (event: { sessionIds: readonly SessionId[] }) => void
  'workspace/session-deleted': (event: { sessionIds: readonly SessionId[] }) => void
}
type ObserveDomainEvent = <K extends keyof HostDomainEvents>(event: K, handler: HostDomainEvents[K], options?: { prepend?: boolean; global?: boolean }) => () => boolean

const waitReasons: Record<WaitSource, string> = { approval: '等你审批', question: '等你回答', plan: '等你确认计划' }

export function registerWaitingCalls(ctx: Context, calls: DispatchSink): void {
  ctx.inject(['sessions'], host => {
    const sessions = host.sessions
    const observe = host.on.bind(host) as ObserveDomainEvent
    const removedSessions = new WeakSet<Session>()
    const waiters = new Map<Session, Set<() => void>>()
    const goals = new WeakMap<Session, { id: string; revision: number }>()
    let disposed = false
    const alive = (session: Session) => {
      if (disposed || removedSessions.has(session) || session.header.origin === 'subagent' || sessions.get(session.id) !== session) return false
      try {
        const registry = host.get('workspaceRegistry' as never) as { readonly archivedSessionIds: readonly SessionId[] } | undefined
        return !registry?.archivedSessionIds.includes(session.id)
      } catch { return false }
    }

    // Observational errors must never affect one of the host's authorization or answer outcomes.
    const wake = () => { try { calls.update() } catch { /* reminder unavailable */ } }
    const submit = (candidate: VoiceCallDispatch) => {
      try { calls.dispatch(candidate) } catch { /* reminder unavailable */ }
    }
    const wrap = async (req: Request, source: WaitSource, key: string | undefined, next: () => Promise<unknown>) => {
      const session = req.agent?.session
      const signal = req.signal
      if (!session || !alive(session) || signal?.aborted) return next()
      const stops = waiters.get(session) ?? new Set<() => void>()
      waiters.set(session, stops)
      const receivedAt = Date.now()
      let pending = true
      const stop = () => {
        if (!pending) return
        pending = false
        stops.delete(stop)
        if (stops.size === 0) waiters.delete(session)
        signal?.removeEventListener('abort', stop)
        wake()
      }
      stops.add(stop)
      signal?.addEventListener('abort', stop, { once: true })
      submit({ source, sessionId: session.id, reason: waitReasons[source], dedupeKey: JSON.stringify([source, key ?? randomUUID()]),
        priority: 'waiting', ttl: WAITING_TTL_MS, delivery: 'ring', backgroundOnly: true, notBefore: receivedAt + WAITING_CALL_DELAY_MS,
        waitForIdle: false, isRelevant: () => pending && !signal?.aborted && alive(session) })
      try { return await next() } finally { stop() }
    }

    observe('approval/request', (request, next) => wrap(request, 'approval', request.callId, next), { global: true, prepend: true })
    observe('user-questions/request', (request, next) => {
      const intent = request.questions.find(q => q.intent?.kind === 'approval')?.intent
        ?? request.questions.find(q => q.intent?.kind === 'plan-review')?.intent
      const source = intent?.kind === 'approval' ? 'approval' : intent?.kind === 'plan-review' ? 'plan' : 'question'
      return wrap(request, source, request.wait?.callId ?? intent?.callId ?? request.timeout?.id, next)
    }, { global: true, prepend: true })
    observe('goal/changed', ({ agent, change }) => {
      const { session } = agent
      if (!alive(session)) return
      const current = goals.get(session)
      const ref = change.ref
      if (current?.id === ref.id && current.revision >= ref.revision) return
      goals.set(session, ref)
      wake()
      const blocked = change.operation === 'block' && change.goal?.phase === 'blocked' && change.goal.blockedReason !== undefined
      if (!blocked) return
      submit({ source: 'goal', sessionId: session.id, reason: '目标遇到阻碍，需要你查看',
        dedupeKey: JSON.stringify(['goal', ref.id, ref.revision]), priority: 'waiting',
        ttl: WAITING_TTL_MS, delivery: 'ring', backgroundOnly: true,
        notBefore: Date.now() + WAITING_CALL_DELAY_MS, waitForIdle: false,
        isRelevant: () => goals.get(session) === ref && alive(session) })
    }, { global: true })

    const retire = (session: Session) => {
      for (const stop of waiters.get(session) ?? []) stop()
      goals.delete(session)
      wake()
    }
    host.on('session/disposed', session => { removedSessions.add(session); retire(session) }, { global: true })
    observe('workspace/session-archived', ({ sessionId }) => {
      const session = sessions.get(sessionId)
      if (session) retire(session)
    }, { global: true })
    const retireIds = ({ sessionIds }: { sessionIds: readonly SessionId[] }) => {
      for (const sessionId of sessionIds) {
        const session = sessions.get(sessionId)
        if (session) retire(session)
      }
    }
    observe('workspace/session-stop', retireIds, { global: true })
    observe('workspace/session-deleted', retireIds, { global: true })
    host.effect(() => () => {
      disposed = true
      for (const stops of waiters.values()) for (const stop of stops) stop()
      wake()
    })

  })
}
