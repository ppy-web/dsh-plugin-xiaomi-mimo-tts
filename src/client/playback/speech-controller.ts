import { classifyLiveSpeechTransition } from '../shared.js'
import type { LiveSpeechCursor } from '../shared.js'
import type { LiveMessageIdentity, PlaybackStatus } from './types.js'

/** Shared ownership and cursor state; each backend retains its own queue and audio lifecycle. */
export abstract class SpeechController {
  protected active: LiveSpeechCursor | null = null
  protected observed = ''
  protected prepared = false
  protected consumed = 0
  protected handled = new Set<string>()
  protected messageId: string | null = null
  protected sessionId: string | null = null
  protected status: PlaybackStatus = 'idle'
  protected blockedTurn: string | null = null
  protected readonly manuallyStoppedTurns = new Set<string>()
  protected checkpointed = false
  protected beforePlayback: (() => void) | null = null
  protected playbackRevision = 0

  protected abstract reset(next: LiveSpeechCursor): boolean
  protected abstract advanceSegment(next: LiveSpeechCursor): boolean
  protected abstract resetState(): boolean
  protected abstract drain(flush: boolean): void
  protected abstract matchesCheckpoint(next: LiveSpeechCursor): boolean
  protected abstract playbackGeneration(): number
  protected abstract reportStatus(): void
  protected abstract cancelInterrupted(sessionId: string): void

  protected finishSegment(_final: LiveMessageIdentity): void {}

  protected ownsPlayback(revision: number, generation: number): boolean {
    return this.playbackRevision === revision && this.playbackGeneration() === generation
  }

  protected preparePlayback(sessionId: string): boolean {
    const revision = ++this.playbackRevision
    if (this.beforePlayback === null) return true
    const generation = this.playbackGeneration()
    this.beforePlayback()
    return this.sessionId === sessionId && this.playbackRevision === revision && this.playbackGeneration() === generation
  }

  setBeforePlayback(handler: (() => void) | null): void { this.beforePlayback = handler }

  activateSession(sessionId: string): void {
    if (this.sessionId === sessionId) return
    if (!this.cancelOwned()) return
    this.sessionId = sessionId
  }

  deactivateSession(sessionId: string): void {
    if (this.sessionId !== sessionId) return
    if (!this.cancelOwned()) return
    this.sessionId = null
  }

  observe(sessionId: string, turn: number, step: number, text: string, prepared = false): void {
    if (this.sessionId !== sessionId) return
    const next = { sessionId, turn, step }
    const turnKey = `${sessionId}:${turn}`
    if (this.blockedTurn === turnKey || this.manuallyStoppedTurns.has(turnKey)) return
    if (this.blockedTurn !== null && this.blockedTurn !== turnKey) this.blockedTurn = null
    const previous = prepared ? this.observed.slice(0, this.consumed) : this.observed
    if (this.checkpointed && this.matchesCheckpoint(next) && !text.startsWith(previous)) {
      this.prime(sessionId, turn, step, text, prepared)
      return
    }
    if (!this.preparePlayback(sessionId) || this.blockedTurn === turnKey || this.manuallyStoppedTurns.has(turnKey)) return
    const transition = classifyLiveSpeechTransition(this.active, next)
    if (transition === 'new-turn' || (transition === 'same-step' && !text.startsWith(previous))) {
      if (!this.reset(next)) return
    } else if (transition === 'same-turn' && !this.advanceSegment(next)) return
    this.observed = text
    this.prepared = prepared
    this.drain(false)
  }

  /** Skip text already present when attaching to a running conversation. */
  prime(sessionId: string, turn: number, step: number, text: string, prepared = false): void {
    if (this.sessionId !== sessionId || this.manuallyStoppedTurns.has(`${sessionId}:${turn}`)) return
    if (!this.reset({ sessionId, turn, step })) return
    this.observed = text
    this.prepared = prepared
    this.consumed = text.length
    this.checkpointed = true
  }

  finish(sessionId: string, final: LiveMessageIdentity): void {
    if (this.sessionId !== sessionId) return
    const key = `${sessionId}:${final.turn}:${final.step}`
    if (this.blockedTurn === `${sessionId}:${final.turn}` || this.manuallyStoppedTurns.has(`${sessionId}:${final.turn}`)) {
      if (this.active !== null && `${this.active.sessionId}:${this.active.turn}:${this.active.step}` === key) {
        this.playbackRevision += 1
        const revision = this.playbackRevision, generation = this.playbackGeneration()
        this.messageId = final.messageId
        this.reportStatus()
        if (this.ownsPlayback(revision, generation)) this.handled.add(key)
      } else {
        this.handled.add(key)
      }
      return
    }
    if (this.sessionId !== sessionId || this.active === null || `${this.active.sessionId}:${this.active.turn}:${this.active.step}` !== key) return
    this.playbackRevision += 1
    if (final.interrupted) { this.cancelInterrupted(sessionId); return }
    const revision = this.playbackRevision, generation = this.playbackGeneration()
    if (final.text.startsWith(this.prepared ? this.observed.slice(0, this.consumed) : this.observed)) this.observed = final.text
    this.messageId = final.messageId
    this.reportStatus()
    if (!this.ownsPlayback(revision, generation)) return
    this.drain(true)
    if (!this.ownsPlayback(revision, generation)) return
    this.finishSegment(final)
    if (this.ownsPlayback(revision, generation)) this.handled.add(key)
  }

  stop(sessionId: string): boolean {
    if (this.sessionId !== sessionId || (this.status !== 'loading' && this.status !== 'playing' && this.status !== 'paused')) return false
    if (this.active !== null) this.manuallyStoppedTurns.add(`${sessionId}:${this.active.turn}`)
    this.resetState()
    return true
  }

  blockTurn(sessionId: string, turn: number): void {
    if (this.sessionId !== sessionId) return
    this.manuallyStoppedTurns.add(`${sessionId}:${turn}`)
    if (this.active?.turn === turn) this.resetState()
  }

  hasHandled(sessionId: string, identity: Pick<LiveMessageIdentity, 'turn' | 'step'> | null): boolean {
    if (identity === null) return false
    return this.blockedTurn === `${sessionId}:${identity.turn}` || this.manuallyStoppedTurns.has(`${sessionId}:${identity.turn}`) || this.handled.has(`${sessionId}:${identity.turn}:${identity.step}`)
  }

  cancelSession(sessionId: string): void {
    if (this.sessionId === sessionId) this.cancel()
  }

  cancel(): void {
    this.cancelOwned()
  }

  private cancelOwned(): boolean {
    this.blockedTurn = null
    return this.resetState()
  }

  interrupt(): void {
    if (this.active !== null) this.blockedTurn = `${this.active.sessionId}:${this.active.turn}`
    this.resetState()
  }
}
