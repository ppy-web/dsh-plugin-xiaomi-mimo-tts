import { prepareProviderTtsText, stripXiaomiAudioTags, stripInlineAudioTags, splitTtsSegments, stripBreezeAudioTags } from '../shared.js'
import { applyNonConciseTtsPlaybackScope } from '../../text/scope-light.js'
import { getLoadedConciseText, loadConciseText } from './concise-loader.js'
import type { ResolvedTtsSettings } from '../shared.js'
import type { LiveSpeechController } from './live-speech-controller.js'
import type { LocalSpeechController } from './local-speech-controller.js'
import type { PlaybackController } from './playback-controller.js'
import type { PlaybackView } from './types.js'
import { engineSupportsRealtime, externalEngine, externalText, externalFallbackText } from '../engine-state.js'
import type { FallbackReason } from './cloud-synthesis.js'

export interface ReadAloudRequest {
  sessionId: string
  messageId: string
  text: string
  turn: number | undefined
  settings: ResolvedTtsSettings
  apiKeySupported: boolean | null
  playback: PlaybackController
  live: LiveSpeechController
  local: LocalSpeechController
  canStart?: (() => boolean) | undefined
  bypassArchive?: boolean | undefined
}

function nonConciseReadAloudText(text: string, settings: ResolvedTtsSettings): string {
  const scope = settings.readScope === 'concise' ? 'smart' : settings.readScope
  const prepare = externalEngine() ? externalText : (value: string) => prepareProviderTtsText(value, settings, true)
  return applyNonConciseTtsPlaybackScope(text, scope, undefined, prepare)
}

function fallbackText(text: string, settings: ResolvedTtsSettings): string {
  return externalEngine() ? externalFallbackText(text) : settings.provider === 'breeze' ? stripBreezeAudioTags(text) : settings.provider === 'xiaomi' ? stripXiaomiAudioTags(text, true) : stripInlineAudioTags(text)
}

export function startCompletedReply(request: ReadAloudRequest, automatic: boolean, scopedText: string): boolean {
  const { sessionId, messageId, settings, apiKeySupported, playback, live, local } = request
  if (settings.readScope === 'concise' && scopedText === '') { if (!automatic) void playback.toggle(sessionId, messageId, '', false); return false }
  live.configure(settings)
  playback.configure(settings)
  const localText = fallbackText(scopedText, settings)
  const localFallback = settings.localSpeechMode === 'auto'
    ? (reason: FallbackReason) => local.playCompleted(sessionId, messageId, localText, undefined, reason) : undefined
  const playRemote = (): void => {
    local.cancelSession(sessionId)
    if (!engineSupportsRealtime(settings)) {
      live.cancelSession(sessionId)
      if (externalEngine() || scopedText.length > settings.maxTextLength || splitTtsSegments(scopedText).length > 1) void playback.segmented(sessionId, messageId, scopedText, automatic, localFallback)
      else void playback.toggle(sessionId, messageId, scopedText, automatic, localFallback, 'mp3')
    } else {
      playback.cancelPlayback(sessionId)
      live.playCompleted(sessionId, messageId, scopedText, localFallback, automatic)
    }
  }
  if (settings.localSpeechMode === 'local-first' || (settings.localSpeechMode === 'auto' && apiKeySupported === false && !request.bypassArchive)) {
    live.cancelSession(sessionId)
    playback.cancelPlayback(sessionId)
    if (localFallback) localFallback(externalEngine() ? 'service' : 'credentials')
    else local.playCompleted(sessionId, messageId, localText, playRemote)
  } else {
    playRemote()
  }
  return true
}

function withScopedText<T>(request: ReadAloudRequest, run: (scopedText: string) => T): T | undefined {
  const { sessionId, text, settings, playback, canStart } = request
  const isCurrent = playback.beginReplyPreparation(sessionId)
  const start = (module: ReturnType<typeof getLoadedConciseText>): T | undefined => {
    if (!isCurrent() || canStart?.() === false) return
    return run(module ? module.prepareConciseTtsText(text) : nonConciseReadAloudText(text, settings))
  }
  if (settings.readScope !== 'concise') return start(null)
  const loaded = getLoadedConciseText()
  if (loaded !== null) return start(loaded)
  void loadConciseText().then(start)
}

export function playCompletedReply(request: ReadAloudRequest, automatic: boolean, onStarted?: () => void): boolean {
  const { sessionId, messageId, settings, playback, live, local, canStart, bypassArchive } = request
  if (settings.savingReplay && !bypassArchive && playback.canLookupArchive()) {
    const isCurrent = playback.beginReplyPreparation(sessionId)
    if (!isCurrent() || canStart?.() === false) return false
    onStarted?.()
    live.configure(settings)
    playback.configure(settings)
    live.cancelSession(sessionId)
    local.cancelSession(sessionId)
    void playback.tryPlayArchived(sessionId, messageId, automatic, () => {
      withScopedText({ ...request, canStart: undefined }, scopedText => startCompletedReply(request, automatic, scopedText))
    })
    return true
  }
  return withScopedText(request, scopedText => {
    const started = startCompletedReply(request, automatic, scopedText)
    if (started) onStarted?.()
    return started
  }) ?? false
}

export function handleReadAloudClick(request: ReadAloudRequest, view: PlaybackView): void {
  const { sessionId, messageId, turn, settings, playback, live, local } = request
  const mine = view.sessionId === sessionId && view.messageId === messageId
  const unlockLive = (): void => { if (settings.localSpeechMode !== 'local-first' && engineSupportsRealtime(settings)) live.unlockAudio?.() }
  if (mine && (view.source === 'live' || view.source === 'system')) {
    const controller = view.source === 'system' ? local : live
    if (view.status === 'loading') {
      playback.cancelReplyPreparation()
      if (controller.stop(sessionId) && turn !== undefined) { live.blockTurn(sessionId, turn); local.blockTurn(sessionId, turn) }
      playback.cancelPlayback(sessionId)
      return
    }
    playback.cancelReplyPreparation()
    if (view.status === 'playing') { void controller.pause(sessionId); return }
    if (view.status === 'paused') { if (view.source === 'live') live.unlockAudio?.(); void controller.resume(sessionId); return }
  }
  if (mine && view.source === 'complete') {
    if (view.fromArchive && (request.bypassArchive || view.status === 'error')) {
      unlockLive()
      // Release the archived player so toggle starts fresh without deleting the saved audio.
      playback.cancelPlayback(sessionId)
      playCompletedReply({ ...request, bypassArchive: true }, false)
    } else if (view.status === 'error' && settings.readScope === 'concise') {
      unlockLive()
      playCompletedReply(request, false)
    } else {
      withScopedText(request, scopedText => { void playback.toggle(sessionId, messageId, scopedText, false) })
    }
    return
  }
  if (mine && view.source === 'segmented') {
    if (view.status === 'playing' || view.status === 'loading') {
      playback.cancelReplyPreparation()
      playback.pauseSegmented(sessionId, messageId)
    } else {
      withScopedText(request, scopedText => {
        const localText = fallbackText(scopedText, settings)
        void playback.segmented(sessionId, messageId, scopedText, false, settings.localSpeechMode === 'auto'
          ? reason => local.playCompleted(sessionId, messageId, localText, undefined, reason) : undefined)
      })
    }
    return
  }
  playback.activateSession?.(sessionId)
  live.activateSession?.(sessionId)
  local.activateSession?.(sessionId)
  unlockLive()
  playCompletedReply(request, false)
}
