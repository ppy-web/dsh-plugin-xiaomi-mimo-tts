import { AbortableSentenceQueue, batchTtsStreamSegments, countTtsSpeechCharacters, DEFAULT_TTS_SEGMENT_CHARACTERS, makeReplyArchiveId, normalizeVoiceRate, splitCompletedTtsSentences, prepareProviderTtsText, audioTagProvider } from '../shared.js'
import type { LiveSpeechCursor } from '../shared.js'
import { streamPcmAudio } from '../../pcm-stream.js'
import { PcmAudioQueue } from './pcm-audio-queue.js'
import type { LiveMessageIdentity, PlaybackStatus } from './types.js'
import type { AudioHistory } from '../history/audio-history.js'
import { buildArchiveMetadata } from '../history/archive-metadata.js'
import { PcmRecording } from '../history/pcm-recording.js'
import { DuplexPcmStream } from './duplex-pcm.js'
import { duplexMaxTextLength, selectionKey, supportsDuplexTts, ttsSelection, usesCloudVoiceRate } from '../../types/providers.js'
import type { TtsSelection } from '../../types/providers.js'
import type { ResolvedTtsSettings } from '../../types/settings.js'
import { engineMaxTextLength, externalEngine, externalText } from '../engine-state.js'
import { readingCaptionText } from './reading-captions.js'
import type { ReadingCaptions } from './reading-captions.js'
import { MusicAudioFocus } from './music-audio-focus.js'
import type { PlainChineseSpeechCache } from '../../text/plain-speech.js'
import { SpeechController } from './speech-controller.js'
import { Fifo } from '../../utils/fifo.js'
import { takeStreamChunk, trackPcmProgress } from './stream-progress.js'
import { splitSelectionSegments } from './playback-helpers.js'
import { fallbackReason, type FallbackReason } from './cloud-synthesis.js'

function isAutoplayBlockedError(error: unknown): boolean {
  return (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'NotAllowedError')
    || (error instanceof Error && (error.name === 'NotAllowedError' || error.message === 'autoplay-blocked'))
}

interface DuplexJob { length: number; text: string[]; finished: boolean; stream: DuplexPcmStream | null; batch: DuplexRecording; updateCaption?: () => void; audioComplete?: boolean }

interface DuplexRecording {
  text: string[]
  pcm: PcmRecording
  sessionId: string | null
  messageId: string | null
  pending: number
  finished: boolean
  saveReady: boolean
  finalized: boolean
  configFingerprint?: string
  configLabel?: string
  engine?: string
}

interface ReplyStreamRecording {
  sessionId: string | null
  messageId: string | null
  replyId?: string
  text: string[]
  fullText?: string
  pcm: PcmRecording
  voiceRateApplied: boolean
  configFingerprint?: string
  configLabel?: string
  engine?: string
  readyToComplete: boolean
  finalized: boolean
}

type StreamFallback = (cursor: LiveSpeechCursor, text: string, reason: FallbackReason) => void

export class LiveSpeechController extends SpeechController {
  isBusy = (): boolean => this.requestBusy || this.audioBusy || this.status === 'loading' || this.status === 'playing' || this.status === 'paused'

  constructor(private readonly history?: AudioHistory, private readonly captions?: ReadingCaptions) { super() }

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
  private completedFallback: ((reason: FallbackReason) => void) | null = null
  private audioStarted = false
  private fallbackHandler: StreamFallback | null = null
  private onStateChange: ((sessionId: string, messageId: string, status: PlaybackStatus, error: string | null) => void) | null = null
  private playbackError: string | null = null
  private voiceRate = 1
  private selection: TtsSelection = { provider: 'xiaomi', model: 'mimo-v2.5-tts', voice: '冰糖', voiceDesignPrompt: '' }
  private duplexAbort = new AbortController()
  private readonly duplexJobs = new Fifo<DuplexJob>()
  private duplexStep: DuplexJob | null = null
  private duplexRunning = false
  private duplexRecording: DuplexRecording | null = null
  private replyRecording: ReplyStreamRecording | null = null
  private duplexInputTimer: ReturnType<typeof setTimeout> | undefined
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
    if (this.ownsPlayback(revision, generation)) this.finishDuplexStep(false)
  }

  setStateChangeListener(listener: (sessionId: string, messageId: string, status: PlaybackStatus, error: string | null) => void): void { this.onStateChange = listener }
  setFallbackHandler(handler: StreamFallback | null): void { this.fallbackHandler = handler }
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
      if (this.audioBusy) { this.musicFocus.acquire(); if (!stillValid()) return false }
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

  private createReplyRecording(fullText?: string): ReplyStreamRecording {
    const metadata = buildArchiveMetadata(this.selection, this.voiceRate)
    const sessionId = this.sessionId
    const messageId = this.messageId
    const replyId = sessionId !== null && messageId !== null ? makeReplyArchiveId(sessionId, messageId) : undefined
    const recording: ReplyStreamRecording = {
      sessionId,
      messageId,
      ...(replyId !== undefined ? { replyId } : {}),
      text: [],
      ...(fullText !== undefined ? { fullText } : {}),
      pcm: new PcmRecording(),
      voiceRateApplied: !externalEngine() && usesCloudVoiceRate(this.selection.provider),
      ...metadata,
      readyToComplete: false,
      finalized: false,
    }
    this.replyRecording = recording
    return recording
  }

  private finalizeReplyRecording(status: 'complete' | 'partial'): void {
    const rec = this.replyRecording
    if (rec === null || rec.finalized) return
    rec.finalized = true
    this.replyRecording = null
    if (!rec.pcm.hasAudio() && !rec.pcm.isOverflow()) return
    const text = (rec.fullText ?? rec.text.join('')).trim() || rec.text.join('')
    const effectiveStatus = rec.pcm.isOverflow() ? 'partial' : status
    const replyId = rec.replyId ?? (rec.sessionId !== null && rec.messageId !== null ? makeReplyArchiveId(rec.sessionId, rec.messageId) : undefined)
    rec.pcm.save(this.history, {
      ...(replyId !== undefined ? { id: replyId, replyId } : {}),
      text,
      source: 'conversation',
      status: effectiveStatus,
      voiceRateApplied: rec.voiceRateApplied,
      ...(rec.sessionId === null ? {} : { sessionId: rec.sessionId }),
      ...(rec.messageId === null ? {} : { messageId: rec.messageId }),
      ...(rec.configFingerprint === undefined ? {} : { configFingerprint: rec.configFingerprint }),
      ...(rec.configLabel === undefined ? {} : { configLabel: rec.configLabel }),
      ...(rec.engine === undefined ? {} : { engine: rec.engine }),
    })
  }

  playCompleted(sessionId: string, messageId: string, text: string, fallback?: (reason: FallbackReason) => void, automatic = false): void {
    if (this.sessionId !== sessionId || text.length === 0) return
    if (!automatic) this.audio.unlock()
    if (!this.preparePlayback(sessionId) || !this.resetState()) return
    const revision = this.playbackRevision, generation = this.streamGeneration
    this.audio.setPlaybackRate(externalEngine() || !usesCloudVoiceRate(this.selection.provider) ? this.voiceRate : 1)
    this.completedFallback = fallback ?? null
    this.messageId = messageId
    this.setStatus('loading')
    if (!this.ownsPlayback(revision, generation)) return
    if (this.isDuplex()) {
      this.enqueueDuplex(text)
      if (this.ownsPlayback(revision, generation)) this.finishDuplexStep()
      return
    }
    try {
      const segments = splitSelectionSegments(text, this.selection, this.maxTextLength)
      if (!segments.length) throw new Error('text-required')
      const recording = this.createReplyRecording(text)
      for (const segment of segments) {
        if (!this.ownsPlayback(revision, generation)) return
        this.queue.enqueue(segment)
      }
      recording.readyToComplete = true
      if (!this.requestBusy && this.ownsPlayback(revision, generation)) {
        this.finalizeReplyRecording('complete')
      }
    } catch (error) {
      this.handleStreamError(error)
    }
  }

  protected finishSegment(final: LiveMessageIdentity): void {
    if (this.duplexRecording !== null) this.duplexRecording.messageId = final.messageId
    this.finishDuplexStep()
    if (this.replyRecording !== null) {
      this.replyRecording.messageId = final.messageId
      if (this.replyRecording.sessionId !== null) {
        this.replyRecording.replyId = makeReplyArchiveId(this.replyRecording.sessionId, final.messageId)
      }
      if (!this.replyRecording.fullText && this.replyRecording.text.length === 0 && final.text) {
        this.replyRecording.fullText = final.text
      }
      this.replyRecording.readyToComplete = true
      if (!this.requestBusy) {
        this.finalizeReplyRecording('complete')
      }
    }
  }

  async dispose(): Promise<void> { this.cancel(); this.handled.clear(); this.manuallyStoppedTurns.clear(); await this.audio.dispose() }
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
    this.finishDuplexStep()
    if (!this.ownsPlayback(revision, generation)) return false
    if (this.replyRecording !== null && !this.replyRecording.finalized) {
      this.finalizeReplyRecording(this.replyRecording.readyToComplete && !this.requestBusy ? 'complete' : 'partial')
    }
    this.duplexStep = null
    this.duplexRecording = null
    this.beginSegment(next, true)
    return true
  }

  private beginSegment(next: LiveSpeechCursor, preserveMessageId: boolean): void {
    this.checkpointed = false
    this.completedFallback = null
    // Rewriting a partial step may reset its queue, but a turn that already
    // produced audio must not be replayed from its first step in another voice.
    if (this.active?.turn !== next.turn || this.active.sessionId !== next.sessionId) this.audioStarted = false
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
    this.completedFallback = null
    this.audioStarted = false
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
    if (flush) { this.consumed = this.observed.length; this.stageSentences([], true) }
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
      for (const text of prepared) { if (!this.ownsPlayback(revision, generation)) break; this.enqueueDuplex(text) }
      return
    }
    const batch = batchTtsStreamSegments(this.pendingText, prepared, flush)
    this.pendingText = batch.pending
    if (batch.requests.length > 0 && this.active !== null) this.handled.add(this.cursorKey(this.active))
    for (const request of batch.requests) {
      if (!this.ownsPlayback(revision, generation)) return
      let segments: string[]
      try { segments = splitSelectionSegments(request, this.selection, this.maxTextLength, true) }
      catch (error) { this.handleStreamError(error); return }
      for (const segment of segments) { if (!this.ownsPlayback(revision, generation)) return; this.queue.enqueue(segment) }
    }
  }

  private createQueue(): AbortableSentenceQueue {
    const generation = this.streamGeneration
    return new AbortableSentenceQueue((sentence, signal) => this.stream(sentence, signal, generation), {
      onBusyChange: busy => {
        if (generation !== this.streamGeneration) return
        this.requestBusy = busy
        if (busy && this.status === 'idle') this.setStatus('loading')
        if (!busy && this.replyRecording !== null && this.replyRecording.readyToComplete) {
          this.finalizeReplyRecording('complete')
        }
        this.maybeFinishPlayback()
      },
      onError: error => { if (generation === this.streamGeneration) this.handleStreamError(error) },
    })
  }

  private replaceQueue(): number | null {
    const previousQueue = this.queue, previousAbort = this.duplexAbort
    const revision = this.playbackRevision, generation = ++this.streamGeneration
    if (this.replyRecording !== null && !this.replyRecording.finalized) {
      this.finalizeReplyRecording('partial')
    }
    if (this.duplexRecording !== null && !this.duplexRecording.finalized) {
      this.finalizeDuplexRecording(this.duplexRecording, 'partial')
    }
    this.pendingCaption = null
    this.requestBusy = false
    this.queue = this.createQueue()
    this.duplexAbort = new AbortController()
    clearTimeout(this.duplexInputTimer)
    this.duplexJobs.clear()
    this.duplexRecording = null
    this.duplexStep = null
    this.duplexRunning = false
    previousQueue.cancel()
    previousAbort.abort()
    return this.ownsPlayback(revision, generation) ? generation : null
  }

  private isCurrentStream(generation: number, signal: AbortSignal): boolean { return generation === this.streamGeneration && !signal.aborted }
  private startCaption(show: () => void): void { if (this.status === 'paused') { this.pendingCaption = show; return } this.pendingCaption = null; show() }
  private resumeCaptions(): void {
    const pending = this.pendingCaption; this.pendingCaption = null; pending?.()
    this.captions?.setPaused(this, false)
    this.captions?.setBuffering(this, false)
  }

  private async stream(sentence: string, signal: AbortSignal, generation: number): Promise<void> {
    if (!this.isCurrentStream(generation, signal)) return
    const recording = this.replyRecording ?? this.createReplyRecording()
    const sessionId = this.sessionId
    if (!recording.fullText) recording.text.push(sentence)
    const caption = readingCaptionText(sentence, this.selection)
    const captionRate = externalEngine() || !usesCloudVoiceRate(this.selection.provider) ? this.audio.getPlaybackRate() : this.voiceRate
    const progress = this.captions && trackPcmProgress()
    let complete = false, firstChunk = true
    try {
      await streamPcmAudio(sentence, signal, async pcm => {
        if (!this.isCurrentStream(generation, signal)) return
        this.audioStarted = true
        recording.pcm.appendBytes(pcm)
        const onStart = firstChunk && progress ? () => this.startCaption(() => {
          if (this.isCurrentStream(generation, signal)) this.captions?.show(this, sessionId, caption, {
            analyser: () => this.audio.getAnalyser(), rate: captionRate, elapsed: progress.elapsed, duration: () => complete ? progress.duration() : Number.NaN,
          })
        }) : undefined
        firstChunk = false
        await this.audio.enqueueBytes(pcm, onStart, progress?.addChunk)
      }, this.selection)
      complete = true
    } catch (error) {
      if (this.isCurrentStream(generation, signal)) throw error
    }
  }

  private handleStreamError(error: unknown): void {
    const autoplayBlocked = isAutoplayBlockedError(error)
    const reason = this.audioStarted || autoplayBlocked ? null : fallbackReason(error)
    if (reason && this.completedFallback) {
      const fallback = this.completedFallback
      if (this.resetState()) fallback(reason)
      return
    }
    if (reason && this.active !== null && this.fallbackHandler !== null) {
      const fallback = this.fallbackHandler, cursor = this.active, text = this.observed
      if (this.resetState()) fallback(cursor, text, reason)
      return
    }
    if (this.active !== null) this.blockedTurn = `${this.active.sessionId}:${this.active.turn}`
    this.playbackError = autoplayBlocked ? 'autoplay-blocked' : error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : error instanceof Error ? error.message : 'request-failed'
    const revision = this.playbackRevision, generation = this.streamGeneration
    this.setStatus('error')
    if (!this.ownsPlayback(revision, generation)) return
    const nextGeneration = this.replaceQueue()
    if (nextGeneration !== null && this.ownsPlayback(revision, nextGeneration)) this.audio.stop()
  }

  private enqueueDuplex(text: string): void {
    if (this.duplexRecording?.finished || !text.trim()) return
    const batch = this.duplexRecording ??= {
      sessionId: this.sessionId,
      messageId: this.active === null ? this.messageId : null,
      text: [],
      pcm: new PcmRecording(),
      pending: 0,
      finished: false,
      saveReady: false,
      finalized: false,
      ...buildArchiveMetadata(this.selection, this.voiceRate),
    }
    try {
      for (const part of splitSelectionSegments(text, this.selection, this.duplexTextLimit, true)) {
        if (this.duplexStep && this.duplexStep.length + part.length > this.duplexTextLimit) {
          this.duplexStep.finished = true
          void this.duplexStep.stream?.finish().catch(() => {})
          this.duplexStep = null
        }
        if (!this.duplexStep) {
          this.duplexStep = { length: 0, text: [], finished: false, stream: null, batch }
          batch.pending += 1
          this.duplexJobs.push(this.duplexStep)
        }
        this.duplexStep.text.push(part)
        this.duplexStep.length += part.length
        batch.text.push(part)
        this.duplexStep.stream?.append(part)
        this.duplexStep.updateCaption?.()
      }
    } catch (error) { this.handleStreamError(error); return }
    if (!this.duplexRunning && this.duplexJobs.length) void this.runDuplexJobs()
  }

  private finishDuplexStep(saveReady = true): void {
    clearTimeout(this.duplexInputTimer)
    const job = this.duplexStep
    this.duplexStep = null
    if (job && !job.finished) { job.finished = true; void job.stream?.finish().catch(() => {}) }
    const batch = this.duplexRecording
    if (!batch) return
    batch.finished = true
    batch.saveReady ||= saveReady
    this.saveDuplexRecording(batch)
  }

  private saveDuplexRecording(batch: DuplexRecording): void {
    if (!batch.saveReady || batch.pending || batch.finalized) return
    batch.saveReady = false
    this.finalizeDuplexRecording(batch, 'complete')
  }

  private finalizeDuplexRecording(batch: DuplexRecording, status: 'complete' | 'partial'): void {
    if (batch.finalized) return
    batch.finalized = true
    if (!batch.pcm.hasAudio() && !batch.pcm.isOverflow()) return
    const replyId = batch.sessionId !== null && batch.messageId !== null ? makeReplyArchiveId(batch.sessionId, batch.messageId) : undefined
    batch.pcm.save(this.history, {
      ...(replyId !== undefined ? { id: replyId, replyId } : {}),
      text: batch.text.join(''),
      source: 'conversation',
      status: batch.pcm.isOverflow() ? 'partial' : status,
      voiceRateApplied: usesCloudVoiceRate(this.selection.provider),
      ...(batch.sessionId === null ? {} : { sessionId: batch.sessionId }),
      ...(batch.messageId === null ? {} : { messageId: batch.messageId }),
      ...(batch.configFingerprint === undefined ? {} : { configFingerprint: batch.configFingerprint }),
      ...(batch.configLabel === undefined ? {} : { configLabel: batch.configLabel }),
      ...(batch.engine === undefined ? {} : { engine: batch.engine }),
    })
  }

  private async runDuplexJobs(): Promise<void> {
    this.duplexRunning = true
    const generation = this.streamGeneration, signal = this.duplexAbort.signal
    this.requestBusy = true
    if (this.status === 'idle') this.setStatus('loading')
    try {
      while (this.duplexJobs.length && this.isCurrentStream(generation, signal)) {
        const job = this.duplexJobs.peek()!, captionSource = {}
        const rate = 'voiceRate' in this.selection ? this.selection.voiceRate ?? 1 : this.audio.getPlaybackRate()
        const progress = this.captions && trackPcmProgress()
        let firstChunk = true, captionStarted = false, shownCaption = ''
        const caption = () => readingCaptionText(job.text.join(''), this.selection)
        const showDuplexCaption = (text: string) => this.captions?.show(this, job.batch.sessionId, text, {
          source: captionSource, analyser: () => this.audio.getAnalyser(), rate, elapsed: progress!.elapsed, duration: () => job.audioComplete ? progress!.duration() : Number.NaN,
        })
        job.updateCaption = () => {
          if (!captionStarted) return
          const next = caption()
          if (!next) return
          if (!shownCaption) showDuplexCaption(next); else this.captions?.update(this, captionSource, next)
          shownCaption = next
        }
        job.stream = new DuplexPcmStream(this.selection, signal, async bytes => {
          if (!this.isCurrentStream(generation, signal)) return
          this.audioStarted = true
          job.batch.pcm.appendBytes(bytes)
          const onStart = firstChunk && progress ? () => this.startCaption(() => {
            if (!this.isCurrentStream(generation, signal)) return
            captionStarted = true; shownCaption = caption()
            if (shownCaption) showDuplexCaption(shownCaption)
          }) : undefined
          firstChunk = false
          await this.audio.enqueueBytes(bytes, onStart, progress?.addChunk)
        }, this.maxPcmBytes, this.timeoutMs, this.duplexTextLimit)
        for (const text of job.text) job.stream.append(text)
        if (job.finished) void job.stream.finish().catch(() => {})
        await job.stream.done
        if (!this.isCurrentStream(generation, signal)) return
        job.audioComplete = true
        job.batch.pending -= 1
        this.saveDuplexRecording(job.batch)
        if (!this.isCurrentStream(generation, signal) || this.duplexJobs.peek() !== job) return
        this.duplexJobs.shift()
      }
    } catch (error) {
      if (this.isCurrentStream(generation, signal)) this.handleStreamError(error)
    } finally {
      if (generation === this.streamGeneration) {
        this.duplexRunning = false
        this.requestBusy = false
        this.maybeFinishPlayback()
      }
    }
  }

  private maybeFinishPlayback(): void {
    if (!this.requestBusy && !this.audioBusy && (this.status === 'loading' || this.status === 'playing')) {
      if (this.replyRecording !== null && this.replyRecording.readyToComplete) {
        this.finalizeReplyRecording('complete')
      }
      this.setStatus('idle')
    }
  }

  private setStatus(status: PlaybackStatus): void {
    const revision = this.playbackRevision, generation = this.streamGeneration
    if (status === 'paused' || status === 'idle' || status === 'error') this.musicFocus.release()
    if (!this.ownsPlayback(revision, generation)) return
    if (status === 'idle' || status === 'error') { this.pendingCaption = null; this.captions?.clear(this) }
    if (!this.ownsPlayback(revision, generation)) return
    if (status !== 'error') this.playbackError = null
    if (this.status === status) return
    this.status = status
    this.reportStatus()
  }

  protected reportStatus(): void { if (this.sessionId !== null && this.messageId !== null) this.onStateChange?.(this.sessionId, this.messageId, this.status, this.playbackError) }
}
