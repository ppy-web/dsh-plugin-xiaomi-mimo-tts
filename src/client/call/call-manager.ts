import type { ISessions, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SnapshotSource } from '../plugin-activity.js'
import type { AnsweredCall } from './call-session.js'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    voiceCall: unknown
  }
}

export interface ActiveCall {
  readonly id: number
  readonly sessionId: string
  readonly seat: HTMLElement | null
  readonly incoming?: AnsweredCall | undefined
  readonly reference?: SessionReference | undefined
}

export interface CallEntrySnapshot {
  readonly sessionId: string
  readonly calling: boolean
  open: (anchor?: HTMLElement | null, incoming?: AnsweredCall) => void
  close: () => void
}

// Global singleton state machine for the single exclusive voice call.
export class CallEntry {
  private readonly listeners = new Set<() => void>()
  private readonly activeSessionListeners = new Set<() => void>()
  private nextId = 0
  private activeCall: ActiveCall | null = null
  private docked: { sessionId: string } | null = null
  private snapshot: CallEntrySnapshot | null = null
  private activeSessionId: string | null = null

  readonly activeSession: SnapshotSource<string | null> = {
    getSnapshot: () => this.activeSessionId,
    subscribe: listener => {
      this.activeSessionListeners.add(listener)
      return () => { this.activeSessionListeners.delete(listener) }
    },
  }

  constructor(private readonly sessions?: Pick<ISessions, 'retain'>) {}

  getSnapshot = () => this.snapshot
  getActiveCall = () => this.activeCall
  getActiveSessionId = () => this.activeSessionId

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private notify() {
    for (const listener of this.listeners) listener()
  }

  private rebuild() {
    const previousSessionId = this.activeSessionId
    if (this.activeCall !== null) {
      const call = this.activeCall
      this.activeSessionId = call.sessionId
      this.snapshot = {
        sessionId: call.sessionId,
        calling: true,
        open: () => {},
        close: () => this.end(call.id),
      }
    } else if (this.docked !== null) {
      const { sessionId } = this.docked
      this.activeSessionId = null
      this.snapshot = {
        sessionId,
        calling: false,
        open: (anchor, incoming) => { this.start(sessionId, anchor ?? null, incoming) },
        close: () => this.end(),
      }
    } else {
      this.activeSessionId = null
      this.snapshot = null
    }
    if (this.activeSessionId !== previousSessionId) {
      for (const listener of this.activeSessionListeners) listener()
    }
    this.notify()
  }

  registerDock(sessionId: string): () => void {
    const entry = { sessionId }
    this.docked = entry
    this.rebuild()
    return () => {
      if (this.docked !== entry) return
      this.docked = null
      this.rebuild()
    }
  }

  start(sessionId: string, seat: HTMLElement | null = null, incoming?: AnsweredCall): boolean {
    if (this.activeCall !== null) return false
    let reference: SessionReference | undefined
    if (typeof this.sessions?.retain === 'function') {
      try {
        reference = this.sessions.retain(sessionId as SessionId, {
          source: 'voiceCall',
          connection: true,
          facets: { conversation: true },
        })
      } catch {
        return false
      }
    }
    this.activeCall = { id: ++this.nextId, sessionId, seat, incoming, reference }
    this.rebuild()
    return true
  }

  end(id?: number): void {
    const current = this.activeCall
    if (current === null || (id !== undefined && current.id !== id)) return
    this.activeCall = null
    this.rebuild()
    try { current.reference?.release() } catch {}
  }

  dispose(): void {
    this.docked = null
    this.end()
  }
}
