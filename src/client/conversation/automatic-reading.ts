import type { SnapshotSource } from '../plugin-activity.js'
import type { TtsReadScope } from '../shared.js'
export type FoldedReplies = 'all' | 'final'
export function automaticReplyMode(foldedReplies: FoldedReplies, readScope: TtsReadScope): FoldedReplies { return readScope === 'concise' ? 'final' : foldedReplies }
export class AutomaticReading implements SnapshotSource<FoldedReplies> {
  private mode: FoldedReplies = 'all'; private readonly listeners = new Set<() => void>(); private readonly running = new Map<string, boolean>(); private readonly blocked = new Set<string>()
  private call: string | null = null
  private readonly steps = new Map<string, { turn: number; step: number }>()
  private floor: { listening: boolean; interrupted: { turn: number; throughStep: number | null } | null } = { listening: false, interrupted: null }
  getCallFloor = () => this.floor
  observeStep(id: string, turn: number, step: number): void {
    const previous = this.steps.get(id)
    if (previous && previous.turn === turn && previous.step >= step) return
    this.steps.set(id, { turn, step })
  }
  holdForInput(id: string, listening: boolean, turn: number | null = null) {
    if (this.call !== id) return
    const interrupted = turn !== null ? { turn, throughStep: null } : this.floor.interrupted
    if (this.floor.listening === listening && this.floor.interrupted?.turn === interrupted?.turn && this.floor.interrupted?.throughStep === interrupted?.throughStep) return
    this.floor = { listening, interrupted }
    for (const listener of this.listeners) listener()
  }
  allowSteer(id: string): void {
    if (this.call !== id || this.floor.interrupted === null) return
    const { turn } = this.floor.interrupted
    const seen = this.steps.get(id)
    const throughStep = seen && seen.turn === turn ? seen.step : -1
    if (this.floor.interrupted.throughStep === throughStep) return
    this.floor = { listening: this.floor.listening, interrupted: { turn, throughStep } }
    for (const listener of this.listeners) listener()
  }
  allowsReply(id: string, turn: number | null | undefined, step?: number | null) {
    if (this.call !== id) return true
    if (this.floor.listening) return false
    const { interrupted } = this.floor
    if (interrupted === null || turn !== interrupted.turn) return true
    if (interrupted.throughStep === null) return false
    return typeof step === 'number' && step > interrupted.throughStep
  }
  getCall = (): string | null => this.call
  setCall(id: string | null, waitForGreeting = false): void {
    if (this.call === id) return
    this.call = id
    // Only an incoming call has a greeting to protect. Outgoing calls can start with typed input.
    this.floor = { listening: waitForGreeting, interrupted: null }
    for (const listener of this.listeners) listener()
  }
  private automatic = false; getSnapshot = (): FoldedReplies => this.mode
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  update(value: unknown, stop: () => void, reset: () => void): void {
    const next = value === 'final' ? 'final' : 'all'; if (next === this.mode) return; this.mode = next; for (const [id, running] of this.running) if (running) this.blocked.add(id)
    this.stopAutomatic(stop); reset(); for (const listener of this.listeners) listener()
  }
  observe(sessionId: string, running: boolean): void { if (running && this.running.get(sessionId) !== true) this.blocked.delete(sessionId); this.running.set(sessionId, running) }
  allowed(sessionId: string): boolean { return !this.blocked.has(sessionId) }
  isAutomatic(): boolean { return this.automatic }
  stopAutomatic(stop: () => void): void { if (this.automatic) stop(); this.automatic = false }
  interruptAutomatic(): void { for (const [id, running] of this.running) if (running) this.blocked.add(id); this.automatic = false }
  markAutomatic(): void { this.automatic = true }
  markManual(): void { this.automatic = false }
  release(sessionId: string): void { this.running.delete(sessionId); this.blocked.delete(sessionId); this.steps.delete(sessionId) }
}
