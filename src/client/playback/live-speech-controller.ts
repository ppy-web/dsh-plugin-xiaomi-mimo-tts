import { AbortableSentenceQueue, batchTtsStreamSegments, countTtsSpeechCharacters, DEFAULT_TTS_SEGMENT_CHARACTERS, normalizeVoiceRate, splitCompletedTtsSentences, prepareProviderTtsText, audioTagProvider } from '../shared.js'
import type { LiveSpeechCursor } from '../shared.js'
import { PcmAudioQueue } from './pcm-audio-queue.js'
import type { LiveMessageIdentity, PlaybackStatus } from './types.js'
import type { AudioHistory } from '../history/audio-history.js'
import { duplexMaxTextLength, selectionKey, supportsDuplexTts, ttsSelection, usesCloudVoiceRate } from '../../types/providers.js'
import type { TtsSelection } from '../../types/providers.js'
import type { ResolvedTtsSettings } from '../../types/settings.js'
import { engineMaxTextLength, externalEngine, externalText } from '../engine-state.js'
import type { ReadingCaptions } from './reading-captions.js'
import { MusicAudioFocus } from './music-audio-focus.js'
import type { PlainChineseSpeechCache } from '../../text/plain-speech.js'
import { SpeechController } from './speech-controller.js'
import { takeStreamChunk } from './stream-progress.js'
import { splitSelectionSegments } from './playback-helpers.js'
import { type FallbackReason } from './cloud-synthesis.js'
import { LivePcmSession } from './live-pcm-session.js'
import { isAutoplayBlockedError, StreamRecovery, type StreamFallback } from './stream-recovery.js'

export class LiveSpeechController extends SpeechController {
  isBusy = (): boolean => this.requestBusy || this.audioBusy || this.status === 'loading' || this.status === 'playing' || this.status === 'paused'

  private pcm: LivePcmSession
  private readonly recovery = new StreamRecovery()

  constructor(private readonly history?: AudioHistory, private readonly captions?: ReadingCaptions) {
    super()
    this.pcm = this.createPcmSession()
  }

  private readonly musicFocus = new MusicAudioFocus()
  private readonly audio = new PcmAudioQueue({
    onBusyChange: busy => {
      const revision = this.playbackRevision, generation = this.streamGeneration
      this.audioBusy = busy
      if (!busy) {
        if (!this.requestBusy) this.captions?.clear(this)
        else if (this.isDuplex()) this.captions?.setBuffering(this, true)
        else this.captions?.setPaused(this, true)
      }
      if (this.ownsPlayback(revision, generation)) this.maybeFinishPlayback()
    },
    onPlaybackStart: () => {
      const revision = this.playbackRevision, generation = this.streamGeneration
      this.musicFocus.acquire()
      if (!this.ownsPlayback(revision, generation)) return
      this.setStatus('playing')
      if (this.ownsPlayback(revision, generation)) this.resumeCaptions()
    },
  })

  private streamGeneration = 0
  private pauseTransition = 0
  private pendingCaption: (() => void) | null = null
  private queue = this.createQueue()
  private pendingText = ''
  private requestBusy = false
  private audioBusy = false
  private onStateChange: ((sessionId: string, messageId: string, status: PlaybackStatus, error: string | null) => void) | null = null
  private playbackError: string | null = null
  private voiceRate = 1
  private selection: TtsSelection = { provider: 'xiaomi', model: 'mimo-v2.5-tts', voice: '冰糖', voiceDesignPrompt: '' }
  private timeoutMs = 120000
  private maxPcmBytes = 32 * 1024 * 1024
  private maxTextLength = 12000
  private duplexTextLimit = 12000

  configure(settings: ResolvedTtsSettings): void {
    const next = ttsSelection(settings)
    if (!externalEngine() && selectionKey(next) !== selectionKey(this.selection)) this.interrupt()
    this.selection = next
    this.voiceRate = settings.voiceRate
    this.timeoutMs = settings.requestTimeoutMs
    this.maxPcmBytes = settings.maxPausedPcmBytes
    this.maxTextLength = engineMaxTextLength(settings.maxTextLength)
    this.duplexTextLimit = duplexMaxTextLength(next.provider, settings.maxTextLength)
    this.audio.setMaxPausedPcmBytes(settings.maxPausedPcmBytes)
  }

  prepareText(value: string, plain?: PlainChineseSpeechCache): string {
    return externalEngine() ? externalText(value) : plain?.normalizedFor(value) ?? prepareProviderTtsText(value, this.selection, true)
  }

  isDuplex(): boolean { return !externalEngine() && supportsDuplexTts(this.selection.provider, this.selection.model) }

  finishInput(sessionId: string, turn: number, step: number): void {
    if (!this.isDuplex() || this.sessionId !== sessionId || this.active?.turn !== turn || this.active.step !== step) return
    const revision = this.playbackRevision, generation = this.streamGeneration
    this.drain(true)
    if (this.ownsPlayback(revision, generation)) this.pcm.finishDuplexStep(false)
  }

  setStateChangeListener(listener: (sessionId: string, messageId: string, status: PlaybackStatus, error: string | null) => void): void { this.onStateChange = listener }
  setFallbackHandler(handler: StreamFallback | null): void { this.recovery.handler = handler }
  setMaxPausedPcmBytes(value: number): void { this.audio.setMaxPausedPcmBytes(value) }
  unlockAudio(): void { this.audio.unlock() }
  setVolume(value: number): void { this.audio.setVolume(value) }
  protected cancelInterrupted(sessionId: string): void { this.cancelSession(sessionId) }
  protected playbackGeneration(): number { return this.streamGeneration }
  setVoiceRate(value: number): void {
    this.voiceRate = normalizeVoiceRate(value)
    if (this.selection.provider !== 'xiaomi') this.selection = { ...this.selection, voiceRate: this.voiceRate }
  }

  async pause(sessionId: string): Promise<boolean> {
    if (this.sessionId !== sessionId || this.status !== 'playing') return false
    const generation = this.streamGeneration, transition = ++this.pauseTransition
    this.setStatus('paused')
    this.captions?.setPaused(this, true)
    try {
      await this.audio.pause()
      return this.sessionId === sessionId && generation === this.streamGeneration && transition === this.pauseTransition
    } catch {
      if (this.sessionId === sessionId && generation === this.streamGeneration && transition === this.pauseTransition) {
        if (this.audioBusy) this.musicFocus.acquire()
        this.setStatus('playing')
        if (this.audioBusy) this.resumeCaptions()
        this.maybeFinishPlayback()
      }
      return false
    }
  }

  async resume(sessionId: string): Promise<boolean> {
    if (this.sessionId !== sessionId || this.status !== 'paused') return false
    const generation = this.streamGeneration, transition = ++this.pauseTransition
    const stillValid = () => this.sessionId === sessionId && generation === this.streamGeneration && transition === this.pauseTransition
    try {
      if (this.audioBusy) {
        this.musicFocus.acquire()
        if (!stillValid()) return false
      }
      await this.audio.resume()
      if (!stillValid()) return false
      this.setStatus('playing')
      if (this.audioBusy) this.resumeCaptions()
      this.maybeFinishPlayback()
      return true
    } catch (error) {
      if (!stillValid()) return false
      const revision = this.playbackRevision
      this.playbackError = isAutoplayBlockedError(error) ? 'autoplay-blocked' : 'play-failed'
      this.setStatus('error')
      if (!this.ownsPlayback(revision, generation)) return false
      const nextGeneration = this.replaceQueue()
      if (nextGeneration !== null && this.ownsPlayback(revision, nextGeneration)) this.audio.stop()
      return false
    }
  }

  playCompleted(sessionId: string, messageId: string, text: string, fallback?: (reason: FallbackReason) => void, automatic = false): void {
    if (this.sessionId !== sessionId || text.length === 0) return
    if (!automatic) this.audio.unlock()
    if (!this.preparePlayback(sessionId) || !this.resetState()) return
    const revision = this.playbackRevision, generation = this.streamGeneration
    this.audio.setPlaybackRate(externalEngine() || !usesCloudVoiceRate(this.selection.provider) ? this.voiceRate : 1)
    this.recovery.completed = fallback ?? null
    this.messageId = messageId
    this.setStatus('loading')
    if (!this.ownsPlayback(revision, generation)) return
    if (this.isDuplex()) {
      this.pcm.enqueueDuplex(text)
      if (this.ownsPlayback(revision, generation)) this.pcm.finishDuplexStep()
      return
    }
    try {
      const segments = splitSelectionSegments(text, this.selection, this.maxTextLength)
      if (!segments.length) throw new Error('text-required')
      const recording = this.pcm.createReplyRecording(text)
      for (const segment of segments) {
        if (!this.ownsPlayback(revision, generation)) return
        this.queue.enqueue(segment)
      }
      recording.readyToComplete = true
      if (!this.requestBusy && this.ownsPlayback(revision, generation)) {
        this.pcm.finalizeReady()
      }
    } catch (error) {
      this.handleStreamError(error)
    }
  }

  protected finishSegment(final: LiveMessageIdentity): void {
    this.pcm.finishSegment(final, this.requestBusy)
  }

  async dispose(): Promise<void> {
    this.cancel()
    this.handled.clear()
    this.manuallyStoppedTurns.clear()
    await this.audio.dispose()
  }
  protected matchesCheckpoint(next: LiveSpeechCursor): boolean { return this.active !== null && this.cursorKey(this.active) === this.cursorKey(next) }

  protected reset(next: LiveSpeechCursor): boolean {
    const revision = this.playbackRevision, generation = this.replaceQueue()
    if (generation === null) return false
    this.audio.stop()
    if (!this.ownsPlayback(revision, generation)) return false
    this.setStatus('idle')
    if (!this.ownsPlayback(revision, generation)) return false
    this.audio.setPlaybackRate(externalEngine() || !usesCloudVoiceRate(this.selection.provider) ? this.voiceRate : 1)
    this.beginSegment(next, false)
    return this.ownsPlayback(revision, generation)
  }

  protected advanceSegment(next: LiveSpeechCursor): boolean {
    const revision = this.playbackRevision, generation = this.streamGeneration
    this.drain(true)
    if (!this.ownsPlayback(revision, generation)) return false
    this.pcm.finishDuplexStep()
    if (!this.ownsPlayback(revision, generation)) return false
    this.pcm.advance(this.requestBusy)
    this.beginSegment(next, true)
    return true
  }

  private beginSegment(next: LiveSpeechCursor, preserveMessageId: boolean): void {
    this.checkpointed = false
    this.recovery.beginSegment(this.active, next)
    if (!preserveMessageId) this.messageId = null
    this.active = next
    this.observed = ''
    this.consumed = 0
    this.pendingText = ''
  }

  protected resetState(): boolean {
    this.checkpointed = false
    const revision = this.playbackRevision, generation = this.replaceQueue()
    if (generation === null) return false
    this.audio.stop()
    if (!this.ownsPlayback(revision, generation)) return false
    this.active = null
    this.observed = ''
    this.consumed = 0
    this.pendingText = ''
    this.setStatus('idle')
    if (!this.ownsPlayback(revision, generation)) return false
    this.messageId = null
    this.recovery.reset()
    return true
  }

  private cursorKey(cursor: LiveSpeechCursor): string { return `${cursor.sessionId}:${cursor.turn}:${cursor.step}` }

  protected drain(flush: boolean): void {
    const revision = this.playbackRevision, generation = this.streamGeneration
    const { sentences, remainder, consumed, inCode } = splitCompletedTtsSentences(this.observed.slice(this.consumed), this.prepared)
    const ready = flush && !inCode && remainder.trim().length > 0 ? [...sentences, remainder] : sentences
    this.consumed += consumed
    this.stageSentences(ready, false)
    if (!this.ownsPlayback(revision, generation)) return
    if (!flush && !inCode && remainder.trim().length > 0) {
      const preparedRemainder = this.prepared ? remainder : this.prepareText(remainder)
      const needed = DEFAULT_TTS_SEGMENT_CHARACTERS - countTtsSpeechCharacters(this.pendingText)
      if (countTtsSpeechCharacters(preparedRemainder) >= needed) {
        const engine = externalEngine()
        const tags = engine ? engine.models?.find(model => model.id === engine.selection?.model)?.audioTags?.map(tag => tag.value) ?? []
          : !!audioTagProvider(this.selection)
        const provisional = takeStreamChunk(remainder, needed, tags)
        if (provisional.length > 0) {
          this.stageSentences([provisional], false)
          if (!this.ownsPlayback(revision, generation)) return
          this.consumed += provisional.length
        }
      }
    }
    if (flush) {
      this.consumed = this.observed.length
      this.stageSentences([], true)
    }
  }

  private stageSentences(sentences: readonly string[], flush: boolean): void {
    const revision = this.playbackRevision, generation = this.streamGeneration, duplex = this.isDuplex()
    const prepared = sentences.map(sentence => {
      const text = this.prepared ? sentence.trim() : this.prepareText(sentence)
      if (!text || !duplex) return text
      return (/^\s/u.test(sentence) ? ' ' : '') + text + (/\s$/u.test(sentence) ? ' ' : '')
    }).filter(text => countTtsSpeechCharacters(text) > 0)
    if (!this.ownsPlayback(revision, generation)) return
    if (duplex) {
      if (prepared.length > 0 && this.active !== null) this.handled.add(this.cursorKey(this.active))
      for (const text of prepared) {
        if (!this.ownsPlayback(revision, generation)) break
        this.pcm.enqueueDuplex(text)
      }
      return
    }
    const batch = batchTtsStreamSegments(this.pendingText, prepared, flush)
    this.pendingText = batch.pending
    if (batch.requests.length > 0 && this.active !== null) this.handled.add(this.cursorKey(this.active))
    for (const request of batch.requests) {
      if (!this.ownsPlayback(revision, generation)) return
      let segments: string[]
      try { segments = splitSelectionSegments(request, this.selection, this.maxTextLength, true) }
      catch (error) {
        this.handleStreamError(error)
        return
      }
      for (const segment of segments) {
        if (!this.ownsPlayback(revision, generation)) return
        this.queue.enqueue(segment)
      }
    }
  }

  private createPcmSession(): LivePcmSession {
    const generation = this.streamGeneration
    return new LivePcmSession({
      owner: this,
      audio: this.audio,
      captions: this.captions,
      history: this.history,
      settings: () => ({
        selection: this.selection,
        voiceRate: this.voiceRate,
        maxPcmBytes: this.maxPcmBytes,
        timeoutMs: this.timeoutMs,
        duplexTextLimit: this.duplexTextLimit,
      }),
      identity: () => ({ sessionId: this.sessionId, messageId: this.messageId, live: this.active !== null }),
      isCurrent: () => this.streamGeneration === generation,
      onStarted: () => { this.recovery.audioStarted = true },
      onBusyChange: busy => this.onRequestBusy(busy),
      onError: error => this.handleStreamError(error),
      startCaption: show => this.startCaption(show),
    })
  }

  private onRequestBusy(busy: boolean): void {
    this.requestBusy = busy
    if (busy && this.status === 'idle') this.setStatus('loading')
    if (!busy) this.pcm.finalizeReady()
    this.maybeFinishPlayback()
  }

  private createQueue(): AbortableSentenceQueue {
    const generation = this.streamGeneration
    return new AbortableSentenceQueue(async (sentence, signal) => {
      if (generation === this.streamGeneration) await this.pcm.stream(sentence, signal)
    }, {
      onBusyChange: busy => { if (generation === this.streamGeneration) this.onRequestBusy(busy) },
      onError: error => { if (generation === this.streamGeneration) this.handleStreamError(error) },
    })
  }

  private replaceQueue(): number | null {
    const previousQueue = this.queue
    const previousSession = this.pcm
    const revision = this.playbackRevision, generation = ++this.streamGeneration
    this.pendingCaption = null
    this.requestBusy = false
    this.pcm = this.createPcmSession()
    this.queue = this.createQueue()
    previousQueue.cancel()
    previousSession.stop()
    return this.ownsPlayback(revision, generation) ? generation : null
  }

  private startCaption(show: () => void): void {
    if (this.status === 'paused') {
      this.pendingCaption = show
      return
    }
    this.pendingCaption = null
    show()
  }
  private resumeCaptions(): void {
    const pending = this.pendingCaption
    this.pendingCaption = null
    pending?.()
    this.captions?.setPaused(this, false)
    this.captions?.setBuffering(this, false)
  }

  private handleStreamError(error: unknown): void {
    const recovery = this.recovery.resolve(error, this.active, this.observed)
    if ('retry' in recovery) {
      if (this.resetState()) recovery.retry()
      return
    }
    if (this.active !== null) this.blockedTurn = `${this.active.sessionId}:${this.active.turn}`
    this.playbackError = recovery.error
    const revision = this.playbackRevision, generation = this.streamGeneration
    this.setStatus('error')
    if (!this.ownsPlayback(revision, generation)) return
    const nextGeneration = this.replaceQueue()
    if (nextGeneration !== null && this.ownsPlayback(revision, nextGeneration)) this.audio.stop()
  }

  private maybeFinishPlayback(): void {
    if (!this.requestBusy && !this.audioBusy && (this.status === 'loading' || this.status === 'playing')) {
      this.pcm.finalizeReady()
      this.setStatus('idle')
    }
  }

  private setStatus(status: PlaybackStatus): void {
    const revision = this.playbackRevision, generation = this.streamGeneration
    if (status === 'paused' || status === 'idle' || status === 'error') this.musicFocus.release()
    if (!this.ownsPlayback(revision, generation)) return
    if (status === 'idle' || status === 'error') {
      this.pendingCaption = null
      this.captions?.clear(this)
    }
    if (!this.ownsPlayback(revision, generation)) return
    if (status !== 'error') this.playbackError = null
    if (this.status === status) return
    this.status = status
    this.reportStatus()
  }

  protected reportStatus(): void { if (this.sessionId !== null && this.messageId !== null) this.onStateChange?.(this.sessionId, this.messageId, this.status, this.playbackError) }
}
