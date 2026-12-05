import { normalizeVoiceRate, prepareProviderTtsText, splitBreezeTtsSegments, splitTtsSegments, TTS_ROUTE } from '../shared.js'
import { TTS_DESKTOP_WRITE_HEADER } from '../../constants.js'
import { hostRoute } from '../host-route.js'
import type { PlaybackStatus, PlaybackView } from './types.js'
import { applyMediaVoiceRate } from './voice-rate.js'
import { playSegmentAudio, prefetchSegmentAudio } from './segmented-audio.js'
import type { AudioHistory } from '../history/audio-history.js'
import { ttsSelection, usesCloudVoiceRate } from '../../types/providers.js'
import type { TtsSelection } from '../../types/providers.js'
import type { ResolvedTtsSettings } from '../../types/settings.js'
import { externalEngine, speechRequestBody, splitExternalText } from '../engine-state.js'
import { mediaCaptionTiming, readingCaptionText } from './reading-captions.js'
import type { ReadingCaptions } from './reading-captions.js'
import { MusicAudioFocus } from './music-audio-focus.js'

interface SynthesizedAudio {
  url: string
  audio: HTMLAudioElement
  caption: string
  onEnded: () => void
  onError: () => void
}

export interface AutomaticTurnObservation {
  chat: number | null
  observed: number | null
  duringRun?: boolean
  armed?: boolean
}

export class PlaybackController {
  constructor(private readonly history?: AudioHistory, private readonly captions?: ReadingCaptions) {}
  autoPlayArmedAt = Date.now()
  private view: PlaybackView = { sessionId: null, messageId: null, source: null, status: 'idle', error: null }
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
  private segmentedState: { sessionId: string; messageId: string; segments: string[]; index: number; voiceRate: number } | null = null
  private request: AbortController | null = null
  private generation = 0
  private playbackOperation = 0
  private replyPreparation = 0
  private activeSessionId: string | null = null
  private beforePlayback: (() => void) | null = null
  private volume = 1
  private voiceRate = 1
  private selection: TtsSelection | undefined

  configure(settings: ResolvedTtsSettings): void {
    this.selection = ttsSelection(settings)
    this.voiceRate = normalizeVoiceRate(settings.voiceRate)
  }

  getSnapshot = (): PlaybackView => this.view

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  setBeforePlayback(handler: (() => void) | null): void { this.beforePlayback = handler }

  setVolume(value: number): void {
    this.volume = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1
    if (this.current !== null) this.current.audio.volume = this.volume
    for (const audio of this.segmentQueue) audio.volume = this.volume
  }

  setVoiceRate(value: number): void {
    this.voiceRate = normalizeVoiceRate(value)
    if (this.selection && this.selection.provider !== 'xiaomi') this.selection = { ...this.selection, voiceRate: this.voiceRate }
  }

  interrupt(): void {
    this.generation += 1
    this.stopCurrent()
    this.segmentedState = null
    this.captions?.clear(this)
    this.publish(this.emptyView())
  }

  activateSession(sessionId: string): void {
    if (this.activeSessionId === sessionId) return
    this.generation += 1
    this.stopCurrent()
    this.segmentedState = null
    this.captions?.clear(this)
    this.liveSessions.clear()
    this.completedSessions.clear()
    this.completedMessages.clear()
    this.attachedMidRun.clear()
    this.finishedTurn = this.runFloor = this.runTurn = this.seenTurn = null
    this.activeSessionId = sessionId
    this.publish(this.emptyView())
  }

  cancelPlayback(sessionId: string): void {
    if (this.activeSessionId !== sessionId) return
    this.segmentedState = null
    this.generation += 1
    this.stopCurrent()
    this.captions?.clear(this)
    this.publish(this.emptyView())
  }

  beginReplyPreparation(sessionId: string): () => boolean {
    const preparation = ++this.replyPreparation
    const generation = this.generation
    return () => this.activeSessionId === sessionId && this.generation === generation && this.replyPreparation === preparation
  }

  cancelReplyPreparation(): void { this.replyPreparation += 1 }

  deactivateSession(sessionId: string): void {
    if (this.activeSessionId !== sessionId) return
    this.generation += 1
    this.stopCurrent()
    this.segmentedState = null
    this.captions?.clear(this)
    this.liveSessions.clear()
    this.completedSessions.clear()
    this.completedMessages.clear()
    this.attachedMidRun.clear()
    this.finishedTurn = this.runFloor = this.runTurn = this.seenTurn = null
    this.activeSessionId = null
    this.publish(this.emptyView())
  }

  observeSession(sessionId: string, running: boolean, latestMessageId: string | null, attachedMidRun: boolean, turns: AutomaticTurnObservation): void {
    if (this.activeSessionId !== sessionId) return
    const { chat, observed, armed = true } = turns
    if (observed !== null && (this.seenTurn === null || observed > this.seenTurn)) this.seenTurn = observed
    if (!armed) {
      this.liveSessions.delete(sessionId)
      this.completedSessions.delete(sessionId)
      this.completedMessages.delete(sessionId)
      if (observed !== null) this.rememberFinishedTurn(observed)
      this.runTurn = null
      return
    }
    if (running) {
      if (!this.liveSessions.has(sessionId)) {
        this.runFloor = this.finishedTurn
        this.runTurn = null
      }
      if (observed !== null && (this.runFloor === null || observed > this.runFloor)) this.runTurn = observed
      if (attachedMidRun) this.attachedMidRun.add(sessionId)
      else this.attachedMidRun.delete(sessionId)
      this.liveSessions.add(sessionId)
      this.completedSessions.delete(sessionId)
      this.completedMessages.delete(sessionId)
      return
    }

    if (this.liveSessions.delete(sessionId)) {
      this.completedSessions.add(sessionId)
      this.rememberFinishedTurn(this.runTurn)
    }
    if (this.completedSessions.has(sessionId)) {
      if (observed !== null && this.runTurn !== null && observed > this.runTurn) {
        if (turns.duringRun) {
          // React may observe several turns only after the continuously running session ends.
          this.runTurn = observed
          this.rememberFinishedTurn(observed)
        } else {
          // A new open turn supersedes an unclaimed reply from the previous run.
          this.completedSessions.delete(sessionId)
          this.completedMessages.delete(sessionId)
          this.runTurn = null
          return
        }
      }
      if (observed !== null && (this.runFloor === null || observed > this.runFloor)
        && this.runTurn === null) {
        this.runTurn = observed
        this.rememberFinishedTurn(observed)
      }
      if (latestMessageId !== null && this.runTurn !== null && chat === this.runTurn && observed === this.runTurn) {
        this.completedMessages.set(sessionId, latestMessageId)
      } else this.completedMessages.delete(sessionId)
    }
  }

  claimAutomaticPlayback(sessionId: string, messageId: string): boolean {
    if (this.activeSessionId !== sessionId) return false
    if (this.completedMessages.get(sessionId) !== messageId) return false
    if (this.attachedMidRun.has(sessionId)) return false
    const played = this.automaticallyPlayed.get(sessionId)
    if (played?.has(messageId)) return false
    if (played === undefined) this.automaticallyPlayed.set(sessionId, new Set([messageId]))
    else played.add(messageId)
    this.completedSessions.delete(sessionId)
    this.completedMessages.delete(sessionId)
    return true
  }

  updateLivePlayback(sessionId: string, messageId: string, status: PlaybackStatus, source: 'live' | 'system' = 'live', error: string | null = null): void {
    if (this.activeSessionId !== sessionId) return
    if (status === 'idle') {
      if (this.view.source === source && this.view.messageId === messageId) this.publish(this.emptyView())
      return
    }
    if (this.view.source !== 'complete') this.publish({ sessionId, messageId, source, status, error: status === 'error' ? (error ?? 'play-failed') : null })
  }

  resetAutomaticPlayback(): void {
    this.autoPlayArmedAt = Date.now()
    this.rememberFinishedTurn(this.seenTurn)
    this.liveSessions.clear()
    this.completedSessions.clear()
    this.completedMessages.clear()
    this.attachedMidRun.clear()
    this.runFloor = this.runTurn = null
  }

  private rememberFinishedTurn(turn: number | null): void {
    if (turn !== null && (this.finishedTurn === null || turn > this.finishedTurn)) this.finishedTurn = turn
  }

  pauseSegmented(sessionId: string, messageId: string): void {
    if (this.activeSessionId !== sessionId || this.view.source !== 'segmented' || this.view.messageId !== messageId) return
    this.generation += 1
    this.stopCurrent()
    this.captions?.setPaused(this, true)
    this.publish({ sessionId, messageId, source: 'segmented', status: 'paused', error: null })
  }

  async segmented(sessionId: string, messageId: string, text: string, automatic: boolean, fallback?: () => void): Promise<void> {
    if (this.activeSessionId !== sessionId) return
    const entryGeneration = this.generation
    const operation = ++this.playbackOperation
    this.beforePlayback?.()
    if (this.activeSessionId !== sessionId || this.generation !== entryGeneration || this.playbackOperation !== operation) return
    const previous = this.segmentedState
    const resume = previous !== null && previous.sessionId === sessionId && previous.messageId === messageId
    this.stopCurrent()
    if (!resume) this.captions?.clear(this)
    const segments = resume ? previous.segments : (externalEngine() ? splitExternalText(text) : this.selection?.provider === 'breeze' ? splitBreezeTtsSegments(text) : splitTtsSegments(text, undefined, undefined, value => prepareProviderTtsText(value, this.selection ?? {})))
    const startIndex = resume ? previous.index : 0
    const voiceRate = resume ? previous.voiceRate : this.voiceRate
    if (segments.length === 0) {
      this.publish({ sessionId, messageId, source: 'segmented', status: 'error', error: 'no-text' })
      return
    }
    const state = { sessionId, messageId, segments, index: startIndex, voiceRate }
    this.segmentedState = state
    const generation = ++this.generation
    const controller = new AbortController()
    this.request = controller
    let audioStarted = false
    this.publish({ sessionId, messageId, source: 'segmented', status: 'loading', error: null })
    try {
      let nextAudio = prefetchSegmentAudio(segments[startIndex]!, controller.signal)
      for (let index = startIndex; index < segments.length; index += 1) {
        state.index = index
        const result = await nextAudio
        if (generation !== this.generation || this.activeSessionId !== sessionId) return
        if (!result.ok) throw result.error
        const blob = result.blob
        void this.history?.add({ blob, text: segments[index]!, format: 'wav', source: 'conversation', sessionId, messageId })
        if (index + 1 < segments.length) nextAudio = prefetchSegmentAudio(segments[index + 1]!, controller.signal)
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
        this.captions?.clear(this)
        this.publish(this.emptyView())
      }
    } catch (error) {
      if (!controller.signal.aborted && generation === this.generation && this.activeSessionId === sessionId) {
        controller.abort()
        this.musicFocus.release()
        this.captions?.clear(this)
        if (!audioStarted && fallback !== undefined) {
          this.segmentedState = null
          this.publish(this.emptyView())
          fallback()
          return
        }
        this.publish({ sessionId, messageId, source: 'segmented', status: 'error', error: error instanceof Error ? error.message : String(error) })
      }
    } finally {
      if (generation === this.generation) this.request = null
    }
  }

  async toggle(sessionId: string, messageId: string, text: string, automatic: boolean, fallback?: () => void, format: 'mp3' | 'wav' = 'mp3'): Promise<void> {
    if (this.activeSessionId !== sessionId) return
    const entryGeneration = this.generation
    const operation = ++this.playbackOperation
    this.beforePlayback?.()
    if (this.activeSessionId !== sessionId || this.generation !== entryGeneration || this.playbackOperation !== operation) return
    if (this.view.source === 'complete' && this.view.sessionId === sessionId && this.view.messageId === messageId && this.current !== null) {
      const audio = this.current.audio
      const generation = this.generation
      if (audio.paused) {
        try {
          await audio.play()
          if (generation !== this.generation || this.playbackOperation !== operation || this.activeSessionId !== sessionId || this.current?.audio !== audio || audio.paused) return
          this.musicFocus.acquire()
          if (generation !== this.generation || this.playbackOperation !== operation || this.activeSessionId !== sessionId || this.current?.audio !== audio || audio.paused) return
          this.captions?.show(this, sessionId, this.current.caption, mediaCaptionTiming(audio))
          this.publish({ sessionId, messageId, source: 'complete', status: 'playing', error: null })
        } catch {
          if (generation !== this.generation || this.playbackOperation !== operation || this.activeSessionId !== sessionId || this.current?.audio !== audio) return
          this.publish({ sessionId, messageId, source: 'complete', status: 'paused', error: automatic ? 'autoplay-blocked' : 'play-failed' })
        }
      } else {
        audio.pause()
        this.musicFocus.release()
        this.captions?.setPaused(this, true)
        this.publish({ sessionId, messageId, source: 'complete', status: 'paused', error: null })
      }
      return
    }

    if (text.length === 0) {
      this.publish({ sessionId, messageId, source: 'complete', status: 'error', error: 'no-text' })
      return
    }

    this.stopCurrent()
    this.captions?.clear(this)
    const selection = this.selection
    const voiceRateApplied = !externalEngine() && selection !== undefined && usesCloudVoiceRate(selection.provider)
    const voiceRate = voiceRateApplied ? 1 : this.voiceRate
    const generation = ++this.generation
    const controller = new AbortController()
    this.request = controller
    let audioCreated = false
    this.publish({ sessionId, messageId, source: 'complete', status: 'loading', error: null })

    try {
      const response = await fetch(hostRoute(TTS_ROUTE), {
        method: 'POST',
        headers: { 'content-type': 'application/json', [TTS_DESKTOP_WRITE_HEADER]: '1' },
        body: JSON.stringify(speechRequestBody({ ...selection, text, format })),
        signal: controller.signal,
      })
      if (!response.ok) {
        let message = response.status === 401 ? 'api-key-rejected'
          : response.status === 429 ? 'rate-limited'
            : response.status === 409 ? 'speech-engine-changed'
              : `${response.status}`
        try {
          const body = await response.json() as { error?: unknown; message?: unknown }
          if (typeof body.error === 'string' && body.error) message = body.error
          else if (typeof body.message === 'string' && body.message && message === `${response.status}`) message = body.message
        } catch {
          // Non-JSON error bodies leave the HTTP status mapping as the fallback code.
        }
        throw new Error(message)
      }

      const blob = await response.blob()
      if (generation !== this.generation || this.activeSessionId !== sessionId) return
      const actualFormat = response.headers.get('content-type')?.includes('wav') ? 'wav' : format
      void this.history?.add({ blob, text, format: actualFormat, source: 'conversation', sessionId, messageId, voiceRateApplied })
      const url = URL.createObjectURL(blob)
      const audio = new Audio(url)
      audio.volume = this.volume
      applyMediaVoiceRate(audio, voiceRate)
      audioCreated = true
      const current: SynthesizedAudio = {
        url,
        audio,
        caption: readingCaptionText(text, selection),
        onEnded: () => {
          if (this.activeSessionId !== sessionId || this.current?.audio !== audio) return
          this.releaseCurrentAudio(audio)
          this.captions?.clear(this)
          this.publish(this.emptyView())
        },
        onError: () => {
          if (this.activeSessionId !== sessionId || this.current?.audio !== audio) return
          this.releaseCurrentAudio(audio)
          this.captions?.clear(this)
          this.publish({ sessionId, messageId, source: 'complete', status: 'error', error: 'play-failed' })
        },
      }
      this.current = current
      this.request = null
      audio.addEventListener('ended', current.onEnded)
      audio.addEventListener('error', current.onError)

      try {
        await audio.play()
        if (generation !== this.generation || this.activeSessionId !== sessionId || this.current?.audio !== audio) return
        if (!audio.paused) {
          this.musicFocus.acquire()
          if (generation !== this.generation || this.activeSessionId !== sessionId || this.current?.audio !== audio) return
        }
        this.captions?.show(this, sessionId, current.caption, mediaCaptionTiming(audio))
        this.publish({ sessionId, messageId, source: 'complete', status: 'playing', error: null })
      } catch {
        if (generation !== this.generation || this.activeSessionId !== sessionId || this.current?.audio !== audio) return
        this.publish({ sessionId, messageId, source: 'complete', status: 'paused', error: automatic ? 'autoplay-blocked' : 'play-failed' })
      }
    } catch (error) {
      if (controller.signal.aborted || generation !== this.generation || this.activeSessionId !== sessionId) return
      this.captions?.clear(this)
      if (!audioCreated && fallback !== undefined) {
        this.request = null
        this.publish(this.emptyView())
        fallback()
        return
      }
      this.request = null
      this.publish({
        sessionId,
        messageId,
        source: 'complete',
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  dispose(): void {
    this.generation += 1
    this.stopCurrent()
    this.segmentedState = null
    this.captions?.clear(this)
    this.liveSessions.clear()
    this.completedSessions.clear()
    this.completedMessages.clear()
    this.attachedMidRun.clear()
    this.automaticallyPlayed.clear()
    this.finishedTurn = this.runFloor = this.runTurn = this.seenTurn = null
    this.activeSessionId = null
    this.listeners.clear()
  }

  private stopCurrent(): void {
    this.request?.abort()
    this.request = null
    this.segmentQueue.clear()
    if (this.current !== null) this.releaseCurrentAudio(this.current.audio)
    this.musicFocus.release()
  }

  private releaseCurrentAudio(audio: HTMLAudioElement): void {
    if (this.current?.audio !== audio) return
    const current = this.current
    this.current = null
    audio.removeEventListener('ended', current.onEnded)
    audio.removeEventListener('error', current.onError)
    audio.pause()
    this.musicFocus.release()
    audio.removeAttribute('src')
    audio.load()
    URL.revokeObjectURL(current.url)
  }

  private emptyView(): PlaybackView {
    return { sessionId: null, messageId: null, source: null, status: 'idle', error: null }
  }

  private publish(view: PlaybackView): void {
    if (this.view.sessionId === view.sessionId
      && this.view.messageId === view.messageId
      && this.view.source === view.source
      && this.view.status === view.status
      && this.view.error === view.error) return
    this.view = view
    for (const listener of this.listeners) listener()
  }
}
