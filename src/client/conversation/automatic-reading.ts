import type { SnapshotSource } from '../plugin-activity.js'
import type { TtsReadScope } from '../shared.js'
export type FoldedReplies = 'all' | 'final'
export function automaticReplyMode(foldedReplies: FoldedReplies, readScope: TtsReadScope): FoldedReplies { return readScope === 'concise' ? 'final' : foldedReplies }
export class AutomaticReading implements SnapshotSource<FoldedReplies> {
  private mode: FoldedReplies = 'all'; private readonly listeners = new Set<() => void>(); private readonly running = new Map<string, boolean>(); private readonly blocked = new Set<string>()
  private call: string | null = null
  private floor = { listening: false, interrupted: null as number | null }
  getCallFloor = () => this.floor
  holdForInput(id: string, listening: boolean, turn: number | null = null) {
    if (this.call !== id) return
    const interrupted = turn ?? this.floor.interrupted
    if (this.floor.listening === listening && this.floor.interrupted === interrupted) return
    this.floor = { listening, interrupted }
    for (const listener of this.listeners) listener()
  }
  allowsReply(id: string, turn: number | null | undefined) {
    return this.call !== id || (!this.floor.listening && (this.floor.interrupted === null || turn !== this.floor.interrupted))
  }
  getCall = (): string | null => this.call
  setCall(id: string | null): void {
    if (this.call === id) return
    this.call = id
    this.floor = { listening: false, interrupted: null }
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
  release(sessionId: string): void { this.running.delete(sessionId); this.blocked.delete(sessionId) }
}
