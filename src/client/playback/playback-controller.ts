import { makeReplyArchiveId, normalizeVoiceRate, TTS_ROUTE } from '../shared.js'
import type { PlaybackStatus, PlaybackView } from './types.js'
import { applyMediaVoiceRate } from './voice-rate.js'
import { playSegmentAudio, prefetchSegmentAudio } from './segmented-audio.js'
import type { AudioHistory, AudioHistoryMultipartInit, AudioHistoryMultipartSession } from '../history/audio-history.js'
import { buildArchiveMetadata } from '../history/archive-metadata.js'
import { ttsSelection, usesCloudVoiceRate } from '../../types/providers.js'
import type { TtsSelection } from '../../types/providers.js'
import type { ResolvedTtsSettings } from '../../types/settings.js'
import { externalEngine, speechRequestBody } from '../engine-state.js'
import { mediaCaptionTiming, readingCaptionText } from './reading-captions.js'
import type { ReadingCaptions } from './reading-captions.js'
import { MusicAudioFocus } from './music-audio-focus.js'
import { clampVolume, postTtsRoute, readHttpErrorPayload, releaseAudioElement, splitSelectionSegments } from './playback-helpers.js'

interface SynthesizedAudio {
  url: string | null
  audio: HTMLAudioElement
  caption: string
  fromArchive: boolean
  onEnded: () => void
  onError: () => void
}

interface SegmentedPlaybackState {
  sessionId: string
  messageId: string
  fullText: string
  segments: string[]
  index: number
  voiceRate: number
  archiveInit: AudioHistoryMultipartInit
  archiveSessionPromise: Promise<AudioHistoryMultipartSession | null> | null
  archiveUploads: Promise<unknown>[]
  uploadedCount: number
  archiveFinalized: boolean
}

export interface AutomaticTurnObservation { chat: number | null; observed: number | null; duringRun?: boolean; armed?: boolean }

const EMPTY_VIEW: PlaybackView = { sessionId: null, messageId: null, source: null, status: 'idle', error: null }

export class PlaybackController {
  constructor(private readonly history?: AudioHistory, private readonly captions?: ReadingCaptions) {}

  autoPlayArmedAt = Date.now()
  private view: PlaybackView = EMPTY_VIEW
  private readonly listeners = new Set<() => void>()
  private readonly musicFocus = new MusicAudioFocus()
  private readonly automaticallyPlayed = new Map<string, Set<string>>()
  private readonly liveSessions = new Set<string>()
  private readonly completedSessions = new Set<string>()
  private readonly completedMessages = new Map<string, string>()
  private readonly attachedMidRun = new Set<string>()
  private finishedTurn: number | null = null
  private runFloor: number | null = null
  private runTurn: number | null = null
  private seenTurn: number | null = null
  private current: SynthesizedAudio | null = null
  private readonly segmentQueue = new Set<HTMLAudioElement>()
  private segmentedState: SegmentedPlaybackState | null = null
  private request: AbortController | null = null
  private generation = 0
  private playbackOperation = 0
  private replyPreparation = 0
  private activeSessionId: string | null = null
  private beforePlayback: (() => void) | null = null
  private volume = 1
  private voiceRate = 1
  private selection: TtsSelection | undefined
  private maxTextLength = 12000
  private lastArchiveHit: { sessionId: string; messageId: string } | null = null

  configure(settings: ResolvedTtsSettings): void {
    this.maxTextLength = settings.maxTextLength
    this.selection = ttsSelection(settings)
    this.voiceRate = normalizeVoiceRate(settings.voiceRate)
  }

  getSnapshot = (): PlaybackView => this.view
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  setBeforePlayback(handler: (() => void) | null): void { this.beforePlayback = handler }
  canLookupArchive(): boolean { return this.history !== undefined }
  wasArchiveHit(sessionId: string, messageId: string): boolean {
    return this.lastArchiveHit !== null && this.lastArchiveHit.sessionId === sessionId && this.lastArchiveHit.messageId === messageId
  }
  clearArchiveHit(sessionId?: string, messageId?: string): void {
    if (this.lastArchiveHit === null) return
    if (sessionId !== undefined && this.lastArchiveHit.sessionId !== sessionId) return
    if (messageId !== undefined && this.lastArchiveHit.messageId !== messageId) return
    this.lastArchiveHit = null
  }
  async removeReplyArchive(sessionId: string, messageId: string): Promise<void> {
    this.clearArchiveHit(sessionId, messageId)
    if (!this.history) return
    try {
      await this.history.remove(makeReplyArchiveId(sessionId, messageId))
    } catch {
      // Proceed with regeneration even if deleting a missing/offline record fails.
    }
  }

  setVolume(value: number): void {
    this.volume = clampVolume(value)
    if (this.current !== null) this.current.audio.volume = this.volume
    for (const audio of this.segmentQueue) audio.volume = this.volume
  }

  setVoiceRate(value: number): void {
    this.voiceRate = normalizeVoiceRate(value)
    if (this.selection && this.selection.provider !== 'xiaomi') this.selection = { ...this.selection, voiceRate: this.voiceRate }
  }

  interrupt(): void { this.stopAndClear(); this.publish(EMPTY_VIEW) }
  activateSession(sessionId: string): void { if (this.activeSessionId === sessionId) return; this.clearSessionState(sessionId); this.publish(EMPTY_VIEW) }
  cancelPlayback(sessionId: string): void { if (this.activeSessionId !== sessionId) return; this.stopAndClear(); this.publish(EMPTY_VIEW) }
  beginReplyPreparation(sessionId: string): () => boolean {
    const preparation = ++this.replyPreparation, generation = this.generation
    return () => this.activeSessionId === sessionId && this.generation === generation && this.replyPreparation === preparation
  }
  cancelReplyPreparation(): void { this.replyPreparation += 1 }
  deactivateSession(sessionId: string): void { if (this.activeSessionId !== sessionId) return; this.clearSessionState(null); this.publish(EMPTY_VIEW) }

  observeSession(sessionId: string, running: boolean, latestMessageId: string | null, attachedMidRun: boolean, turns: AutomaticTurnObservation): void {
    if (this.activeSessionId !== sessionId) return
    const { chat, observed, armed = true } = turns
    if (observed !== null && (this.seenTurn === null || observed > this.seenTurn)) this.seenTurn = observed
    if (!armed) {
      this.liveSessions.delete(sessionId); this.completedSessions.delete(sessionId); this.completedMessages.delete(sessionId)
      if (observed !== null) this.rememberFinishedTurn(observed)
      this.runTurn = null
      return
    }
    if (running) {
      if (!this.liveSessions.has(sessionId)) { this.runFloor = this.finishedTurn; this.runTurn = null }
      if (observed !== null && (this.runFloor === null || observed > this.runFloor)) this.runTurn = observed
      if (attachedMidRun) this.attachedMidRun.add(sessionId); else this.attachedMidRun.delete(sessionId)
      this.liveSessions.add(sessionId); this.completedSessions.delete(sessionId); this.completedMessages.delete(sessionId)
      return
    }
    if (this.liveSessions.delete(sessionId)) { this.completedSessions.add(sessionId); this.rememberFinishedTurn(this.runTurn) }
    if (!this.completedSessions.has(sessionId)) return
    if (observed !== null && this.runTurn !== null && observed > this.runTurn) {
      if (turns.duringRun) { this.runTurn = observed; this.rememberFinishedTurn(observed) } else {
        this.completedSessions.delete(sessionId); this.completedMessages.delete(sessionId); this.runTurn = null
        return
      }
    }
    if (observed !== null && (this.runFloor === null || observed > this.runFloor) && this.runTurn === null) {
      this.runTurn = observed; this.rememberFinishedTurn(observed)
    }
    if (latestMessageId !== null && this.runTurn !== null && chat === this.runTurn && observed === this.runTurn) {
      this.completedMessages.set(sessionId, latestMessageId)
    } else {
      this.completedMessages.delete(sessionId)
    }
  }

  claimAutomaticPlayback(sessionId: string, messageId: string): boolean {
    if (this.activeSessionId !== sessionId || this.completedMessages.get(sessionId) !== messageId || this.attachedMidRun.has(sessionId)) return false
    const played = this.automaticallyPlayed.get(sessionId)
    if (played?.has(messageId)) return false
    if (played === undefined) this.automaticallyPlayed.set(sessionId, new Set([messageId])); else played.add(messageId)
    this.completedSessions.delete(sessionId); this.completedMessages.delete(sessionId)
    return true
  }

  updateLivePlayback(sessionId: string, messageId: string, status: PlaybackStatus, source: 'live' | 'system' = 'live', error: string | null = null): void {
    if (this.activeSessionId !== sessionId) return
    if (status === 'idle') {
      if (this.view.source === source && this.view.messageId === messageId) this.publish(EMPTY_VIEW)
      return
    }
    if (this.view.source !== 'complete') this.publish({ sessionId, messageId, source, status, error: status === 'error' ? (error ?? 'play-failed') : null })
  }

  resetAutomaticPlayback(): void { this.autoPlayArmedAt = Date.now(); this.rememberFinishedTurn(this.seenTurn); this.clearTurnTracking(); this.runFloor = this.runTurn = null }

  rearmCallSteer(sessionId: string): void {
    if (this.activeSessionId !== sessionId) return
    this.autoPlayArmedAt = Date.now()
    if (this.seenTurn !== null && this.finishedTurn !== null && this.finishedTurn >= this.seenTurn) {
      this.finishedTurn = this.seenTurn - 1
      if (this.runFloor !== null && this.runFloor >= this.seenTurn) this.runFloor = this.finishedTurn
    }
  }

  private rememberFinishedTurn(turn: number | null): void { if (turn !== null && (this.finishedTurn === null || turn > this.finishedTurn)) this.finishedTurn = turn }

  pauseSegmented(sessionId: string, messageId: string): void {
    if (this.activeSessionId !== sessionId || this.view.source !== 'segmented' || this.view.messageId !== messageId) return
    this.generation += 1
    this.stopCurrent()
    this.captions?.setPaused(this, true)
    this.publish({ sessionId, messageId, source: 'segmented', status: 'paused', error: null })
  }

  private beginOperation(sessionId: string): number | null {
    if (this.activeSessionId !== sessionId) return null
    const entryGeneration = this.generation, operation = ++this.playbackOperation
    this.beforePlayback?.()
    return this.activeSessionId === sessionId && this.generation === entryGeneration && this.playbackOperation === operation ? operation : null
  }

  private finalizeSegmentedArchive(state: SegmentedPlaybackState | null, status: 'complete' | 'partial'): void {
    if (state === null || state.archiveFinalized || state.archiveSessionPromise === null || state.uploadedCount === 0) return
    state.archiveFinalized = true
    const sessionPromise = state.archiveSessionPromise
    const uploads = [...state.archiveUploads]
    void sessionPromise.then(async session => {
      if (!session) return
      await Promise.allSettled(uploads)
      await session.finalize(status, state.fullText)
    }).catch(() => {})
  }

  private abandonSegmentedState(): void {
    if (this.segmentedState === null) return
    const previous = this.segmentedState
    this.segmentedState = null
    this.finalizeSegmentedArchive(previous, 'partial')
  }

  async tryPlayArchived(sessionId: string, messageId: string, automatic: boolean, onMiss: () => void): Promise<void> {
    if (!this.history) { onMiss(); return }
    const operation = this.beginOperation(sessionId)
    if (operation === null) return
    this.abandonSegmentedState()
    this.stopCurrent()
    this.captions?.clear(this)
    const generation = ++this.generation
    const controller = new AbortController()
    this.request = controller
    this.publish({ sessionId, messageId, source: 'complete', status: 'loading', error: null })
    try {
      const hit = await this.history.lookupReply(sessionId, messageId, controller.signal)
      if (controller.signal.aborted || generation !== this.generation || this.activeSessionId !== sessionId) return
      if (hit === null) {
        this.request = null
        this.publish(EMPTY_VIEW)
        onMiss()
        return
      }
      let src: string
      let objectUrl: string | null = null
      if (hit.audioUrl) {
        src = hit.audioUrl
      } else if (hit.entry.blob && hit.entry.blob.size > 0) {
        objectUrl = URL.createObjectURL(hit.entry.blob)
        src = objectUrl
      } else {
        this.request = null
        this.publish(EMPTY_VIEW)
        onMiss()
        return
      }
      const audio = new Audio(src)
      audio.volume = this.volume
      applyMediaVoiceRate(audio, hit.entry.voiceRateApplied ? 1 : this.voiceRate)
      const finish = (err: boolean) => {
        if (this.activeSessionId !== sessionId || this.current?.audio !== audio) return
        this.releaseCurrentAudio(audio)
        this.captions?.clear(this)
        this.publish(err ? { sessionId, messageId, source: 'complete', status: 'error', error: 'play-failed', fromArchive: true } : EMPTY_VIEW)
      }
      const current: SynthesizedAudio = {
        url: objectUrl,
        audio,
        caption: readingCaptionText(hit.entry.text),
        fromArchive: true,
        onEnded: () => finish(false),
        onError: () => finish(true),
      }
      this.current = current
      this.lastArchiveHit = { sessionId, messageId }
      this.request = null
      audio.addEventListener('ended', current.onEnded)
      audio.addEventListener('error', current.onError)
      const isCurrent = () => generation === this.generation && this.activeSessionId === sessionId && this.current?.audio === audio
      try {
        await audio.play()
        if (!isCurrent()) return
        if (!audio.paused) {
          this.musicFocus.acquire()
          if (!isCurrent()) return
        }
        this.captions?.show(this, sessionId, current.caption, mediaCaptionTiming(audio))
        this.publish({ sessionId, messageId, source: 'complete', status: 'playing', error: null, fromArchive: true })
      } catch {
        if (isCurrent()) {
          this.publish({ sessionId, messageId, source: 'complete', status: 'paused', error: automatic ? 'autoplay-blocked' : 'play-failed', fromArchive: true })
        }
      }
    } catch {
      if (controller.signal.aborted || generation !== this.generation || this.activeSessionId !== sessionId) return
      this.request = null
      this.publish(EMPTY_VIEW)
      onMiss()
    }
  }

  async segmented(sessionId: string, messageId: string, text: string, automatic: boolean, fallback?: () => void): Promise<void> {
    if (this.beginOperation(sessionId) === null) return
    const previous = this.segmentedState
    const resume = previous !== null && previous.sessionId === sessionId && previous.messageId === messageId
    if (!resume) this.abandonSegmentedState()
    this.clearArchiveHit(sessionId, messageId)
    this.stopCurrent()
    if (!resume) this.captions?.clear(this)
    let segments: string[]
    try { segments = resume ? previous.segments : splitSelectionSegments(text, this.selection, this.maxTextLength) }
    catch { this.publish({ sessionId, messageId, source: 'segmented', status: 'error', error: 'text-too-long' }); return }
    const startIndex = resume ? previous.index : 0
    const cloudRate = !externalEngine() && this.selection !== undefined && usesCloudVoiceRate(this.selection.provider)
    const voiceRate = resume ? previous.voiceRate : cloudRate ? 1 : this.voiceRate
    if (segments.length === 0) { this.publish({ sessionId, messageId, source: 'segmented', status: 'error', error: 'no-text' }); return }
    const replyId = makeReplyArchiveId(sessionId, messageId)
    const state: SegmentedPlaybackState = resume ? previous : {
      sessionId,
      messageId,
      fullText: text,
      segments,
      index: startIndex,
      voiceRate,
      archiveInit: {
        id: replyId,
        replyId,
        text,
        source: 'conversation',
        sessionId,
        messageId,
        voiceRateApplied: cloudRate,
        ...buildArchiveMetadata(this.selection, this.voiceRate),
      },
      archiveSessionPromise: null,
      archiveUploads: [],
      uploadedCount: 0,
      archiveFinalized: false,
    }
    this.segmentedState = state
    const generation = ++this.generation
    const controller = new AbortController()
    this.request = controller
    let audioStarted = false
    this.publish({ sessionId, messageId, source: 'segmented', status: 'loading', error: null })
    try {
      let nextAudio = prefetchSegmentAudio(segments[startIndex]!, controller.signal, this.selection)
      for (let index = startIndex; index < segments.length; index += 1) {
        state.index = index
        const result = await nextAudio
        if (generation !== this.generation || this.activeSessionId !== sessionId) return
        if (!result.ok) throw result.error
        const blob = result.blob
        if (this.history) {
          state.archiveSessionPromise ??= this.history.beginMultipart(state.archiveInit)
          state.uploadedCount += 1
          const upload = state.archiveSessionPromise.then(session => session?.uploadPart(index, blob)).catch(() => false)
          state.archiveUploads.push(upload)
        }
        if (index + 1 < segments.length) nextAudio = prefetchSegmentAudio(segments[index + 1]!, controller.signal, this.selection)
        await playSegmentAudio(blob, {
          signal: controller.signal, volume: this.volume, voiceRate, automatic,
          onCreated: audio => { this.segmentQueue.add(audio) },
          onReleased: audio => { this.segmentQueue.delete(audio) },
          onStarted: audio => {
            if (generation !== this.generation || this.activeSessionId !== sessionId) return
            this.musicFocus.acquire()
            if (generation !== this.generation || this.activeSessionId !== sessionId) return
            audioStarted = true
            this.captions?.show(this, sessionId, readingCaptionText(segments[index]!, this.selection), mediaCaptionTiming(audio))
            this.publish({ sessionId, messageId, source: 'segmented', status: 'playing', error: null })
          },
        })
        if (generation !== this.generation || this.activeSessionId !== sessionId) return
        this.captions?.setPaused(this, true)
        state.index = index + 1
      }
      if (generation === this.generation && this.activeSessionId === sessionId) {
        this.musicFocus.release()
        this.segmentedState = null
        this.finalizeSegmentedArchive(state, 'complete')
        this.captions?.clear(this)
        this.publish(EMPTY_VIEW)
      }
    } catch (error) {
      if (!controller.signal.aborted && generation === this.generation && this.activeSessionId === sessionId) {
        controller.abort()
        this.musicFocus.release()
        this.captions?.clear(this)
        this.finalizeSegmentedArchive(state, 'partial')
        if (!audioStarted && fallback !== undefined) { this.segmentedState = null; this.publish(EMPTY_VIEW); fallback(); return }
        this.publish({ sessionId, messageId, source: 'segmented', status: 'error', error: error instanceof Error ? error.message : String(error) })
      }
    } finally { if (generation === this.generation) this.request = null }
  }

  async toggle(sessionId: string, messageId: string, text: string, automatic: boolean, fallback?: () => void, format: 'mp3' | 'wav' = 'mp3'): Promise<void> {
    if (this.view.source === 'complete' && this.view.sessionId === sessionId && this.view.messageId === messageId && this.current !== null) {
      const operation = this.beginOperation(sessionId)
      if (operation === null) return
      const { audio, caption, fromArchive } = this.current, generation = this.generation
      const isCurrent = () => generation === this.generation && this.playbackOperation === operation && this.activeSessionId === sessionId && this.current?.audio === audio
      if (audio.paused) {
        try {
          await audio.play()
          if (!isCurrent() || audio.paused) return
          this.musicFocus.acquire()
          if (!isCurrent() || audio.paused) return
          this.captions?.show(this, sessionId, caption, mediaCaptionTiming(audio))
          this.publish({ sessionId, messageId, source: 'complete', status: 'playing', error: null, ...(fromArchive ? { fromArchive: true } : {}) })
        } catch {
          if (isCurrent()) {
            this.publish({ sessionId, messageId, source: 'complete', status: 'paused', error: automatic ? 'autoplay-blocked' : 'play-failed', ...(fromArchive ? { fromArchive: true } : {}) })
          }
        }
      } else {
        audio.pause()
        this.musicFocus.release()
        this.captions?.setPaused(this, true)
        this.publish({ sessionId, messageId, source: 'complete', status: 'paused', error: null, ...(fromArchive ? { fromArchive: true } : {}) })
      }
      return
    }
    if (text.length > this.maxTextLength) return this.segmented(sessionId, messageId, text, automatic, fallback)
    const operation = this.beginOperation(sessionId)
    if (operation === null) return
    if (text.length === 0) { this.publish({ sessionId, messageId, source: 'complete', status: 'error', error: 'no-text' }); return }
    this.abandonSegmentedState()
    this.clearArchiveHit(sessionId, messageId)
    this.stopCurrent()
    this.captions?.clear(this)
    const selection = this.selection
    const voiceRateApplied = !externalEngine() && selection !== undefined && usesCloudVoiceRate(selection.provider)
    const generation = ++this.generation
    const controller = new AbortController()
    this.request = controller
    let audioCreated = false
    this.publish({ sessionId, messageId, source: 'complete', status: 'loading', error: null })
    try {
      const response = await postTtsRoute(TTS_ROUTE, speechRequestBody({ ...selection, text, format }), controller.signal)
      if (!response.ok) {
        const statusMsg = response.status === 401 ? 'api-key-rejected' : response.status === 429 ? 'rate-limited' : response.status === 409 ? 'speech-engine-changed' : `${response.status}`
        const payload = await readHttpErrorPayload(response)
        throw new Error(payload.code || (statusMsg === `${response.status}` && payload.message ? payload.message : statusMsg))
      }
      const blob = await response.blob()
      if (generation !== this.generation || this.activeSessionId !== sessionId) return
      const actualFormat = response.headers.get('content-type')?.includes('wav') ? 'wav' : format
      const replyId = makeReplyArchiveId(sessionId, messageId)
      void this.history?.add({
        id: replyId,
        replyId,
        blob,
        text,
        format: actualFormat,
        source: 'conversation',
        status: 'complete',
        sessionId,
        messageId,
        voiceRateApplied,
        ...buildArchiveMetadata(selection, this.voiceRate),
      })
      const url = URL.createObjectURL(blob), audio = new Audio(url)
      audio.volume = this.volume
      applyMediaVoiceRate(audio, voiceRateApplied ? 1 : this.voiceRate)
      audioCreated = true
      const finish = (err: boolean) => {
        if (this.activeSessionId !== sessionId || this.current?.audio !== audio) return
        this.releaseCurrentAudio(audio)
        this.captions?.clear(this)
        this.publish(err ? { sessionId, messageId, source: 'complete', status: 'error', error: 'play-failed' } : EMPTY_VIEW)
      }
      const current: SynthesizedAudio = { url, audio, caption: readingCaptionText(text, selection), fromArchive: false, onEnded: () => finish(false), onError: () => finish(true) }
      this.current = current
      this.request = null
      audio.addEventListener('ended', current.onEnded)
      audio.addEventListener('error', current.onError)
      const isCurrent = () => generation === this.generation && this.activeSessionId === sessionId && this.current?.audio === audio
      try {
        await audio.play()
        if (!isCurrent()) return
        if (!audio.paused) {
          this.musicFocus.acquire()
          if (!isCurrent()) return
        }
        this.captions?.show(this, sessionId, current.caption, mediaCaptionTiming(audio))
        this.publish({ sessionId, messageId, source: 'complete', status: 'playing', error: null })
      } catch {
        if (isCurrent()) this.publish({ sessionId, messageId, source: 'complete', status: 'paused', error: automatic ? 'autoplay-blocked' : 'play-failed' })
      }
    } catch (error) {
      if (controller.signal.aborted || generation !== this.generation || this.activeSessionId !== sessionId) return
      this.captions?.clear(this)
      this.request = null
      if (!audioCreated && fallback !== undefined) { this.publish(EMPTY_VIEW); fallback(); return }
      this.publish({ sessionId, messageId, source: 'complete', status: 'error', error: error instanceof Error ? error.message : String(error) })
    }
  }

  dispose(): void { this.clearSessionState(null); this.automaticallyPlayed.clear(); this.listeners.clear() }

  private stopAndClear(): void { this.generation += 1; this.abandonSegmentedState(); this.stopCurrent(); this.captions?.clear(this) }
  private clearTurnTracking(): void { this.liveSessions.clear(); this.completedSessions.clear(); this.completedMessages.clear(); this.attachedMidRun.clear() }
  private clearSessionState(nextSessionId: string | null): void {
    this.stopAndClear(); this.clearTurnTracking(); this.finishedTurn = this.runFloor = this.runTurn = this.seenTurn = null
    this.lastArchiveHit = null
    this.activeSessionId = nextSessionId
  }
  private stopCurrent(): void {
    this.request?.abort(); this.request = null; this.segmentQueue.clear()
    if (this.current !== null) this.releaseCurrentAudio(this.current.audio)
    this.musicFocus.release()
  }
  private releaseCurrentAudio(audio: HTMLAudioElement): void {
    if (this.current?.audio !== audio) return
    const current = this.current
    this.current = null
    audio.removeEventListener('ended', current.onEnded)
    audio.removeEventListener('error', current.onError)
    this.musicFocus.release()
    releaseAudioElement(audio, current.url)
  }
  private publish(view: PlaybackView): void {
    if (
      this.view.sessionId === view.sessionId
      && this.view.messageId === view.messageId
      && this.view.source === view.source
      && this.view.status === view.status
      && this.view.error === view.error
      && Boolean(this.view.fromArchive) === Boolean(view.fromArchive)
    ) return
    this.view = view
    for (const listener of this.listeners) listener()
  }
}
