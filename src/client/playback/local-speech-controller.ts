import { browserVoice } from '../browser-voice.js'
import { AbortableSentenceQueue, batchTtsStreamText, normalizeVoiceRate, prepareTtsText, splitCompletedTtsSentences, splitTtsSegments } from '../shared.js'
import type { LiveSpeechCursor, TtsLocalVoiceEngine } from '../shared.js'
import type { PlaybackStatus } from './types.js'
import { applySpeechVoiceRate } from './voice-rate.js'
import { fetchMossAudio, MossRequestError } from '../moss-service.js'
import { playMossAudio } from './moss-playback.js'
import type { MossAudioHandle } from './moss-playback.js'
import { mediaCaptionTiming, type ReadingCaptions } from './reading-captions.js'
import { MusicAudioFocus } from './music-audio-focus.js'
import { SpeechController } from './speech-controller.js'
import { clampVolume } from './playback-helpers.js'
import type { FallbackReason } from './cloud-synthesis.js'
type FallbackListener = (reason: FallbackReason, engine: TtsLocalVoiceEngine) => void
function waitForBrowserVoices(signal: AbortSignal, timeoutMs = 300): Promise<void> {
  if (typeof window === 'undefined' || window.speechSynthesis === undefined || window.speechSynthesis.getVoices().length > 0 || signal.aborted || typeof window.speechSynthesis.addEventListener !== 'function') return Promise.resolve()
  return new Promise<void>(resolve => {
    let settled = false
    const done = (): void => {
      if (settled) return; settled = true; window.clearTimeout(timer); signal.removeEventListener('abort', done)
      window.speechSynthesis.removeEventListener?.('voiceschanged', onVoicesChanged); resolve()
    }
    const onVoicesChanged = (): void => { if (window.speechSynthesis.getVoices().length > 0) done() }; const timer = window.setTimeout(done, timeoutMs)
    signal.addEventListener('abort', done, { once: true }); window.speechSynthesis.addEventListener('voiceschanged', onVoicesChanged)
  })
}
export class LocalSpeechController extends SpeechController {
  constructor(private readonly captions?: ReadingCaptions) { super() }
  private readonly fallbackListeners = new Set<FallbackListener>()
  private pendingNotice: { sessionId: string; identity: string | number; reason: FallbackReason } | null = null
  subscribeFallback(listener: FallbackListener): () => void {
    this.fallbackListeners.add(listener)
    return () => { this.fallbackListeners.delete(listener) }
  }
  setLiveFallback(sessionId: string, turn: number, reason: FallbackReason | null): void {
    this.pendingNotice = reason ? { sessionId, identity: turn, reason } : null
  }
  isBusy = (): boolean => this.status === 'loading' || this.status === 'playing' || this.status === 'paused'; private readonly musicFocus = new MusicAudioFocus()
  private queue = this.createQueue(); private generation = 0; private pendingText = ''; private current: SpeechSynthesisUtterance | null = null; private voiceURI = ''
  private localVoiceEngine: TtsLocalVoiceEngine = 'browser'; private mossBaseURL = ''; private mossVoice = ''; private mossHandle: MossAudioHandle | null = null; private timeoutMs = 120_000
  private onStateChange: ((sessionId: string, messageId: string, status: PlaybackStatus, error: string | null) => void) | null = null; private error: string | null = null
  private audioStarted = false; private completedFallback: (() => void) | null = null; private fallbackHandler: ((cursor: LiveSpeechCursor, text: string) => void) | null = null
  private volume = 1; private voiceRate = 1; private activeVoiceRate = 1
  setStateChangeListener(listener: (sessionId: string, messageId: string, status: PlaybackStatus, error: string | null) => void): void { this.onStateChange = listener }
  setVoiceURI(value: string): void { this.voiceURI = value }
  setTimeoutMs(value: number): void { this.timeoutMs = value }
  setFallbackHandler(handler: ((cursor: LiveSpeechCursor, text: string) => void) | null): void { this.fallbackHandler = handler }
  setVoiceRate(value: number): void { this.voiceRate = normalizeVoiceRate(value) }
  protected cancelInterrupted(_sessionId: string): void { this.cancel() }
  protected playbackGeneration(): number { return this.generation }
  setMossVoice(engine: TtsLocalVoiceEngine, baseURL: string, voice: string): void {
    const engineChanged = this.localVoiceEngine !== engine; this.localVoiceEngine = engine; this.mossBaseURL = baseURL; this.mossVoice = voice
    if (engineChanged && this.sessionId !== null && (this.mossHandle !== null || this.isBusy())) this.cancel()
  }
  setVolume(value: number): void { this.volume = clampVolume(value); if (this.current !== null) this.current.volume = this.volume; this.mossHandle?.setVolume(this.volume) }
  playCompleted(sessionId: string, messageId: string, text: string, fallback?: () => void, reason?: FallbackReason): void {
    if (this.sessionId !== sessionId || text.length === 0 || !this.preparePlayback(sessionId) || !this.resetState()) return
    this.pendingNotice = reason ? { sessionId, identity: messageId, reason } : null
    const revision = this.playbackRevision, generation = this.generation; this.activeVoiceRate = this.voiceRate; this.messageId = messageId; this.completedFallback = fallback ?? null; const segments = splitTtsSegments(text)
    if (segments.length === 0) { this.setStatus('error', 'no-text'); return } this.setStatus('loading')
    for (const segment of segments) { if (!this.ownsPlayback(revision, generation)) return; this.queue.enqueue(segment) }
  }
  async pause(sessionId: string): Promise<boolean> {
    if (this.sessionId !== sessionId || this.status !== 'playing') return false
    if (this.localVoiceEngine === 'moss' && this.mossHandle !== null) { this.mossHandle.pause(); this.setStatus('paused'); return true }
    if (window.speechSynthesis === undefined) return false; window.speechSynthesis.pause(); this.setStatus('paused'); return true
  }
  async resume(sessionId: string): Promise<boolean> {
    if (this.sessionId !== sessionId || this.status !== 'paused') return false
    if (this.localVoiceEngine === 'moss' && this.mossHandle !== null) { await this.mossHandle.resume(); if (this.status === 'paused') this.setStatus('playing'); return true }
    if (window.speechSynthesis === undefined) return false; window.speechSynthesis.resume(); this.setStatus('playing'); return true
  }
  dispose(): void {
    this.cancel()
    this.handled.clear()
    this.manuallyStoppedTurns.clear()
    this.fallbackListeners.clear()
    this.pendingNotice = null
    this.onStateChange = null
  }
  protected matchesCheckpoint(next: LiveSpeechCursor): boolean {
    return this.active !== null && this.active.sessionId === next.sessionId && this.active.turn === next.turn && this.active.step === next.step
  }
  protected reset(next: LiveSpeechCursor): boolean {
    if (!this.resetState()) return false; const revision = this.playbackRevision, generation = this.generation; this.activeVoiceRate = this.voiceRate; this.active = next; this.setStatus('idle'); return this.ownsPlayback(revision, generation)
  }
  protected advanceSegment(next: LiveSpeechCursor): boolean {
    const revision = this.playbackRevision, generation = this.generation; this.checkpointed = false; this.drain(true); if (!this.ownsPlayback(revision, generation)) return false
    this.active = next; this.observed = ''; this.consumed = 0; this.pendingText = ''; return true
  }
  protected resetState(): boolean {
    this.checkpointed = false; const revision = this.playbackRevision, generation = ++this.generation; this.queue.cancel(); if (!this.ownsPlayback(revision, generation)) return false
    this.mossHandle?.stop(); if (!this.ownsPlayback(revision, generation)) return false; this.mossHandle = null
    if (this.current !== null && typeof window !== 'undefined' && window.speechSynthesis !== undefined) window.speechSynthesis.cancel()
    if (!this.ownsPlayback(revision, generation)) return false; this.current = null; this.queue = this.createQueue(); this.active = null; this.observed = ''; this.consumed = 0; this.pendingText = ''; this.completedFallback = null; this.audioStarted = false; this.setStatus('idle'); if (!this.ownsPlayback(revision, generation)) return false; this.messageId = null; return true
  }
  protected drain(flush: boolean): void {
    const revision = this.playbackRevision, generation = this.generation
    const { sentences, remainder, consumed, inCode } = splitCompletedTtsSentences(this.observed.slice(this.consumed), this.prepared)
    const ready = flush && !inCode && remainder.trim().length > 0 ? [...sentences, remainder] : sentences; this.consumed = flush ? this.observed.length : this.consumed + consumed
    for (const sentence of ready) {
      const batch = batchTtsStreamText(this.pendingText, this.prepared ? sentence.trim() : prepareTtsText(sentence), false); this.pendingText = batch.pending
      if (batch.request !== null) { this.enqueueLive(batch.request); if (!this.ownsPlayback(revision, generation)) return }
    }
    if (flush) { const text = this.prepared ? this.pendingText : prepareTtsText(this.pendingText); this.pendingText = ''; if (text.length > 0) this.enqueueLive(text) }
  }
  private enqueueLive(text: string): void { if (this.active !== null) this.handled.add(`${this.active.sessionId}:${this.active.turn}:${this.active.step}`); this.queue.enqueue(text) }
  private createQueue(): AbortableSentenceQueue {
    const generation = this.generation
    return new AbortableSentenceQueue((text, signal) => this.speak(text, signal, generation), {
      onBusyChange: busy => {
        if (generation !== this.generation) return; if (busy && this.status === 'idle') this.setStatus('loading')
        if (!busy && (this.status === 'loading' || this.status === 'playing')) this.setStatus('idle')
      },
      onError: error => {
        if (generation !== this.generation) return; const code = error instanceof Error ? error.message : 'local-speech-failed'
        if (!this.audioStarted && this.completedFallback !== null) { const fallback = this.completedFallback; if (this.resetState()) fallback(); return }
        if (!this.audioStarted && this.active !== null && this.fallbackHandler !== null) {
          const fallback = this.fallbackHandler, cursor = this.active, text = this.observed; if (this.resetState()) fallback(cursor, text); return
        }
        if (this.active !== null) this.blockedTurn = `${this.active.sessionId}:${this.active.turn}`; this.setStatus('error', code)
      },
    })
  }
  private async speak(text: string, signal: AbortSignal, generation: number): Promise<void> {
    if (generation !== this.generation || signal.aborted) return; if (this.localVoiceEngine === 'moss') return this.speakMoss(text, signal, generation)
    if (typeof window === 'undefined' || window.speechSynthesis === undefined) throw new Error('local-speech-unavailable'); let voice = browserVoice(this.voiceURI)
    if (voice === undefined) { await waitForBrowserVoices(signal); if (generation !== this.generation || signal.aborted) return; voice = browserVoice(this.voiceURI) }
    if (voice === undefined) throw new Error('local-voice-unavailable')
    return new Promise<void>((resolve, reject) => {
      const utterance = new SpeechSynthesisUtterance(text); utterance.voice = voice; utterance.lang = voice.lang; utterance.volume = this.volume; applySpeechVoiceRate(utterance, this.activeVoiceRate); this.current = utterance
      let settled = false, timeout: number | null = null
      const finish = (error?: Error): void => {
        if (settled) return; settled = true; if (this.current === utterance && generation === this.generation) this.captions?.clear(this)
        utterance.onstart = utterance.onend = utterance.onerror = null; signal.removeEventListener('abort', abort); if (timeout !== null) window.clearTimeout(timeout)
        if (this.current === utterance) this.current = null; if (error === undefined) resolve(); else reject(error)
      }
      const abort = (): void => { if (this.current === utterance) window.speechSynthesis.cancel(); finish() }
      utterance.onstart = () => { if (generation === this.generation && !signal.aborted) { this.audioStarted = true; this.captions?.show(this, this.sessionId, text, { rate: this.activeVoiceRate }); this.setStatus('playing') } }
      utterance.onend = () => finish()
      utterance.onerror = event => {
        if (signal.aborted || event.error === 'canceled' || event.error === 'interrupted') finish()
        else finish(new Error(event.error === 'not-allowed' ? 'local-speech-not-allowed' : event.error === 'audio-busy' ? 'local-speech-audio-device' : 'local-speech-failed'))
      }
      signal.addEventListener('abort', abort, { once: true })
      timeout = window.setTimeout(() => { const cur = this.current === utterance; finish(new Error('local-speech-timeout')); if (cur) window.speechSynthesis.cancel() }, this.timeoutMs)
      window.speechSynthesis.speak(utterance)
    })
  }
  private async speakMoss(text: string, signal: AbortSignal, generation: number): Promise<void> {
    if (this.mossBaseURL.trim().length === 0) throw new Error('moss-invalid-url'); if (this.mossVoice.trim().length === 0) throw new Error('moss-voice-required'); let blob: Blob
    try { blob = await fetchMossAudio(text, { baseURL: this.mossBaseURL, voice: this.mossVoice }, signal) } catch (error) { if (signal.aborted || generation !== this.generation) return; if (error instanceof MossRequestError) throw new Error(error.code); throw error }
    if (signal.aborted || generation !== this.generation) return
    const handle = playMossAudio(blob, {
      volume: this.volume, rate: this.activeVoiceRate, timeoutMs: this.timeoutMs,
      onStart: audio => {
        if (generation !== this.generation || signal.aborted) return; this.audioStarted = true; this.captions?.show(this, this.sessionId, text, mediaCaptionTiming(audio)); this.setStatus('playing')
      },
    })
    this.mossHandle = handle; const abort = (): void => { handle.stop() }; signal.addEventListener('abort', abort, { once: true })
    try { await handle.done } finally { signal.removeEventListener('abort', abort); if (this.mossHandle === handle) { this.mossHandle = null; this.captions?.clear(this) } }
  }
  private setStatus(status: PlaybackStatus, error: string | null = null): void {
    const revision = this.playbackRevision, generation = this.generation
    if (status === 'playing') this.musicFocus.acquire(); else if (status === 'idle' || status === 'error' || status === 'paused') this.musicFocus.release()
    if (!this.ownsPlayback(revision, generation)) return; if (status === 'idle' || status === 'error') this.captions?.clear(this)
    if (status === 'paused' || status === 'playing') this.captions?.setPaused(this, status === 'paused'); if (!this.ownsPlayback(revision, generation)) return
    if (this.status === status && this.error === error) return
    this.status = status
    this.error = status === 'error' ? error : null
    // A streamed turn may start speaking before it has a final message ID.
    const notice = this.pendingNotice
    if (status === 'playing' && notice && notice.sessionId === this.sessionId && notice.identity === (this.active?.turn ?? this.messageId)) {
      this.pendingNotice = null
      for (const listener of this.fallbackListeners) listener(notice.reason, this.localVoiceEngine)
    }
    this.reportStatus()
  }
  protected reportStatus(): void { if (this.sessionId !== null && this.messageId !== null) this.onStateChange?.(this.sessionId, this.messageId, this.status, this.error) }
}
