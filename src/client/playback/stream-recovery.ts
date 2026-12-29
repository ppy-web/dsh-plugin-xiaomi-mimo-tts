import type { LiveSpeechCursor } from '../shared.js'
import { fallbackReason, type FallbackReason } from './cloud-synthesis.js'

export function isAutoplayBlockedError(error: unknown): boolean {
  return (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'NotAllowedError')
    || (error instanceof Error && (error.name === 'NotAllowedError' || error.message === 'autoplay-blocked'))
}

export type StreamFallback = (cursor: LiveSpeechCursor, text: string, reason: FallbackReason) => void

type Recovery = { retry: () => void } | { error: string }

export class StreamRecovery {
  handler: StreamFallback | null = null
  completed: ((reason: FallbackReason) => void) | null = null
  audioStarted = false

  beginSegment(active: LiveSpeechCursor | null, next: LiveSpeechCursor): void {
    this.completed = null
    // A rewritten step must not replay a turn that has already produced audio.
    if (active?.turn !== next.turn || active.sessionId !== next.sessionId) this.audioStarted = false
  }

  reset(): void {
    this.completed = null
    this.audioStarted = false
  }

  resolve(error: unknown, cursor: LiveSpeechCursor | null, text: string): Recovery {
    if (isAutoplayBlockedError(error)) return { error: 'autoplay-blocked' }
    const reason = this.audioStarted ? null : fallbackReason(error)
    const completed = this.completed
    const handler = this.handler
    if (reason && completed) return { retry: () => completed(reason) }
    if (reason && cursor && handler) return { retry: () => handler(cursor, text, reason) }
    if (!(error instanceof Error)) return { error: 'request-failed' }
    return { error: 'code' in error && typeof error.code === 'string' ? error.code : error.message }
  }
}
