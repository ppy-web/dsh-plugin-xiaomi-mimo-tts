import type { ISessions, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SnapshotSource } from '../plugin-activity.js'
import type { AnsweredCall } from './call-session.js'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    voiceCall: unknown
  }
}

export type CallMode = 'call' | 'companion'

export interface ActiveCall {
  readonly id: number
  readonly mode: CallMode
  readonly sessionId: string
  readonly incoming?: AnsweredCall | undefined
  readonly reference?: SessionReference | undefined
}

export interface CallEntrySnapshot {
  readonly sessionId: string
  readonly calling: boolean
  readonly companion: boolean
  readonly callsEnabled: boolean
  readonly companionPreferred: boolean
  open: (incoming?: AnsweredCall) => void
  openCompanion: () => void
  close: () => void
}

// Global singleton state machine for the single exclusive voice call and non-exclusive companion widget.
export class CallEntry {
  private readonly listeners = new Set<() => void>()
  private readonly activeSessionListeners = new Set<() => void>()
  private nextId = 0
  private activeCall: ActiveCall | null = null
  private docked: { sessionId: string; calls: boolean; companion: boolean } | null = null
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

  private retainSession(sessionId: string): { ok: true; reference: SessionReference | undefined } | { ok: false } {
    if (typeof this.sessions?.retain !== 'function') return { ok: true, reference: undefined }
    try {
      const reference = this.sessions.retain(sessionId as SessionId, {
        source: 'voiceCall',
        connection: true,
        facets: { conversation: true },
      })
      return { ok: true, reference }
    } catch {
      return { ok: false }
    }
  }

  private rebuild() {
    const previousSessionId = this.activeSessionId
    if (this.activeCall !== null && this.activeCall.mode === 'call') {
      const call = this.activeCall
      this.activeSessionId = call.sessionId
      this.snapshot = {
        sessionId: call.sessionId,
        calling: true,
        companion: false,
        callsEnabled: true,
        companionPreferred: Boolean(this.docked?.companion),
        open: () => {},
        openCompanion: () => { this.setMode('companion', call.id) },
        close: () => this.end(call.id),
      }
    } else if (this.activeCall !== null && this.activeCall.mode === 'companion') {
      const call = this.activeCall
      const targetSessionId = this.docked?.sessionId ?? call.sessionId
      // 陪伴模式不占用独占通话锁，保持各会话自动播报、朗读按钮与主动来电正常可用。
      this.activeSessionId = null
      this.snapshot = !this.docked || (!this.docked.calls && !this.docked.companion) ? null : {
        sessionId: targetSessionId,
        calling: false,
        companion: true,
        callsEnabled: this.docked.calls,
        companionPreferred: this.docked.companion,
        open: incoming => { this.start(targetSessionId, incoming) },
        openCompanion: () => {},
        close: () => this.end(call.id),
      }
    } else if (this.docked && (this.docked.calls || this.docked.companion)) {
      const { sessionId, calls, companion } = this.docked
      this.activeSessionId = null
      this.snapshot = {
        sessionId,
        calling: false,
        companion: false,
        callsEnabled: calls,
        companionPreferred: companion,
        open: incoming => { this.start(sessionId, incoming) },
        openCompanion: () => { this.start(sessionId, undefined, 'companion') },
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

  registerDock(sessionId: string, { calls = true, companion = false } = {}): () => void {
    const entry = { sessionId, calls, companion }
    this.docked = entry
    if (this.activeCall?.mode === 'companion' && this.activeCall.sessionId !== sessionId) {
      // 陪伴模式跟随当前主会话切换，复用同一实例 id 以保留拖动位置与已加载模型。
      this.activeCall = { ...this.activeCall, sessionId }
    }
    this.rebuild()
    return () => {
      if (this.docked !== entry) return
      this.docked = null
      this.rebuild()
    }
  }

  start(sessionId: string, incoming?: AnsweredCall, mode: CallMode = 'call'): boolean {
    if (mode === 'call' && this.docked?.calls === false) return false
    if (mode === 'companion' && this.docked && !this.docked.calls && !this.docked.companion) return false
    if (this.activeCall !== null) {
      if (this.activeCall.mode === 'call' || mode === 'companion') return false
      const retained = this.retainSession(sessionId)
      if (!retained.ok) return false
      this.activeCall = { id: this.activeCall.id, mode: 'call', sessionId, incoming, reference: retained.reference }
      this.rebuild()
      return true
    }
    if (mode === 'call') {
      const retained = this.retainSession(sessionId)
      if (!retained.ok) return false
      this.activeCall = { id: ++this.nextId, mode: 'call', sessionId, incoming, reference: retained.reference }
    } else {
      this.activeCall = { id: ++this.nextId, mode: 'companion', sessionId }
    }
    this.rebuild()
    return true
  }

  setMode(mode: CallMode, id?: number): boolean {
    const current = this.activeCall
    if (current === null || (id !== undefined && current.id !== id)) return false
    if (current.mode === mode) return true
    const targetSessionId = this.docked?.sessionId ?? current.sessionId
    if (mode === 'call') {
      if (this.docked?.calls === false) return false
      const retained = this.retainSession(targetSessionId)
      if (!retained.ok) return false
      this.activeCall = { id: current.id, mode: 'call', sessionId: targetSessionId, reference: retained.reference }
      this.rebuild()
      return true
    }
    const previousRef = current.reference
    this.activeCall = { id: current.id, mode: 'companion', sessionId: targetSessionId }
    this.rebuild()
    try { previousRef?.release() } catch {}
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
