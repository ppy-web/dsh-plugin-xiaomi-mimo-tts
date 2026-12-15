import type { ReactElement } from 'react'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { IconRefreshOutlineMedium, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { RiVoiceAiFill } from '../core-icons.js'
import type { TtsSettings } from '../shared.js'
import { effectiveReadAloudWaveStyle } from '../shared.js'
import type { ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { Translate } from '../localization.js'
import type { LiveSpeechController, LocalSpeechController, PlaybackController } from '../playback/index.js'
import { resolvedSettingsSnapshot, useSettingsSlice } from '../settings/scope.js'
import { selectConversationSettings, selectReadAloudWaveSettings } from '../settings/conversation-settings.js'
import { AnimatedAudioLines } from './animated-audio-lines.js'
import { automaticAssistantMessageId, messageText, messageTime, messageLiveIdentity } from './message-text.js'
import { automaticReplyMode } from './automatic-reading.js'
import { useApiKeySupported } from './api-key-status.js'
import { useEngineState } from '../use-engine-state.js'
import { engineCanRequest, externalEngine } from '../engine-state.js'
import { handleReadAloudClick, playCompletedReply, regenerateCompletedReply } from '../playback/read-aloud-playback.js'
import { unrestrictedAudioFocus } from '../playback/tab-audio-focus.js'
import type { AutomaticReading } from './automatic-reading.js'
import type { ObservedTurns } from './observed-turns.js'
import type { AudioFocus } from '../playback/tab-audio-focus.js'
import { useIsMainSessionView, type SessionRetainInfoSelector } from './session-retain-info.js'
const PLAYBACK_ERROR_KEYS: Record<string, Parameters<Translate>[0]> = {
  'api-key-rejected': 'error.apiKeyRejected', 'voice-unavailable': 'error.voiceUnavailable', 'voice-required': 'error.voiceUnavailable', 'resource-unavailable': 'error.resourceUnavailable',
  'rate-limited': 'error.rateLimited', 'tts-timeout': 'error.timeout', 'timeout': 'error.timeout', 'pcm-pause-buffer-limit': 'error.bufferLimit', 'stream-buffer-limit': 'error.bufferLimit',
  'no-text': 'error.noText', 'local-speech-not-allowed': 'error.localNotAllowed', 'local-voice-unavailable': 'error.localVoiceUnavailable', 'local-speech-timeout': 'error.localTimeout',
  'local-speech-audio-device': 'error.localAudioDevice', 'local-speech-failed': 'error.localSynthesis', 'local-speech-unavailable': 'error.localSynthesis',
  'moss-unreachable': 'error.localMossUnreachable', 'moss-voice-required': 'error.localMossVoiceMissing', 'moss-invalid-url': 'error.localMossInvalidUrl',
  'moss-timeout': 'error.localMossTimeout', 'moss-api-error': 'error.localMossFailed', 'moss-audio-failed': 'error.localMossFailed', 'moss-request-failed': 'error.localMossFailed',
  'moss-invalid-response': 'error.localMossFailed', 'moss-response-too-large': 'error.localMossFailed', 'moss-audio-too-large': 'error.localMossFailed', 'autoplay-blocked': 'error.play',
  'play-failed': 'error.playFailed',
}
interface ReadAloudActionProps {
  sessionId: string; messageId: string; useSession: <T>(selector: (snapshot: SessionSnapshot) => T) => T; useSessionRetainInfo?: SessionRetainInfoSelector
  useChat: <T>(selector: (snapshot: ChatSnapshot) => T) => T; playback: PlaybackController; live: LiveSpeechController; local: LocalSpeechController; settings: ConfigForm<TtsSettings>
  t: Translate; automaticReading: AutomaticReading; observedTurns: ObservedTurns; audioFocus?: AudioFocus; automaticAudioFocus?: AudioFocus
}
export function ReadAloudAction({ sessionId, messageId, useSession, useSessionRetainInfo, useChat, playback, live, local, settings, t, automaticReading, observedTurns, audioFocus = unrestrictedAudioFocus, automaticAudioFocus = audioFocus }: ReadAloudActionProps): ReactElement | null {
  const isMainSession = useIsMainSessionView(useSessionRetainInfo)
  const ownsAudio = useSyncExternalStore(automaticAudioFocus.subscribe, automaticAudioFocus.canPlay, automaticAudioFocus.canPlay)
  const observedTurn = useSyncExternalStore(observedTurns.subscribe, observedTurns.getSnapshot, observedTurns.getSnapshot); const sessionSnapshot = useSession(snapshot => snapshot)
  const legacy = useChat(chat => chat.legacy); const foldedReplies = useSyncExternalStore(automaticReading.subscribe, automaticReading.getSnapshot, automaticReading.getSnapshot)
  const settingsSlice = useSettingsSlice(settings, selectConversationSettings); const resolvedSettings = resolvedSettingsSnapshot(settings.getSnapshot())
  const waveSettings = useSettingsSlice(settings, selectReadAloudWaveSettings)
  const replyMode = automaticReplyMode(foldedReplies, resolvedSettings.readScope); const latestMessageId = useChat(chat => automaticAssistantMessageId(chat, replyMode))
  const inCall = useSyncExternalStore(automaticReading.subscribe, automaticReading.getCall, automaticReading.getCall) === sessionId
  const running = sessionSnapshot.running
  const message = useMemo(() => ({ text: messageText(legacy, messageId), time: messageTime(legacy, messageId), identity: messageLiveIdentity(legacy, messageId) }), [legacy, messageId])
  const text = message.text; const engineView = useEngineState()
  const apiKeySupported = useApiKeySupported(ownsAudio && resolvedSettings.localSpeechMode !== 'disabled', externalEngine() ? 'external' : resolvedSettings.provider)
  const view = useSyncExternalStore(playback.subscribe, playback.getSnapshot, playback.getSnapshot)
  const request = { sessionId, messageId, text, playback, live, local, turn: legacy.partial?.turn ?? message.identity?.turn, settings: resolvedSettings, apiKeySupported }
  const latestRequest = () => {
    const current = resolvedSettingsSnapshot(settings.getSnapshot())
    return { ...request, settings: current, canStart: () => {
      const latest = resolvedSettingsSnapshot(settings.getSnapshot()); return (latest.enabled || automaticReading.getCall() === sessionId) && latest.readScope === current.readScope && audioFocus.canPlay()
    } }
  }
  useEffect(() => {
    if (!isMainSession || !engineCanRequest() || !automaticReading.allowed(sessionId) || !automaticReading.allowsReply(sessionId, message.identity?.turn, message.identity?.step) || !ownsAudio || !automaticAudioFocus.canPlay() || text.length === 0 || (!inCall && (settingsSlice.enabled !== true || settingsSlice.autoPlay !== true)) || (live.hasHandled(sessionId, message.identity) || local.hasHandled(sessionId, message.identity)) || running || latestMessageId !== messageId || message.time === null || message.time < playback.autoPlayArmedAt || observedTurn.sessionId !== sessionId || observedTurn.turn === null || observedTurn.turn !== message.identity?.turn) return
    let active = true
    const cancel = window.setTimeout(() => {
      const pending = latestRequest()
      playCompletedReply({ ...pending, canStart: () => active && isMainSession && pending.canStart() && (automaticReading.getCall() === sessionId || resolvedSettingsSnapshot(settings.getSnapshot()).autoPlay)
        && automaticAudioFocus.canPlay() && !live.hasHandled(sessionId, message.identity) && !local.hasHandled(sessionId, message.identity)
        && automaticReading.allowed(sessionId) && automaticReading.allowsReply(sessionId, message.identity?.turn, message.identity?.step) && observedTurns.getSnapshot().sessionId === sessionId
        && observedTurns.getSnapshot().turn === message.identity?.turn && playback.claimAutomaticPlayback(sessionId, messageId) }, true, () => automaticReading.markAutomatic())
    }, 0)
    return () => { active = false; window.clearTimeout(cancel) }
  }, [engineView, inCall, isMainSession, automaticReading, latestMessageId, audioFocus, automaticAudioFocus, ownsAudio, apiKeySupported, live, local, message.identity, message.time, messageId, observedTurn, observedTurns, playback, running, sessionId, settings, settingsSlice, text])
  if (settingsSlice.enabled !== true || text.length === 0) return null; const mine = view.sessionId === sessionId && view.messageId === messageId; const status = mine ? view.status : 'idle'
  const source = mine ? view.source : null; const liveActive = (source === 'live' || source === 'system') && (status === 'loading' || status === 'playing')
  const label = status === 'loading'
    ? source === 'complete' ? t('action.loading') : t('action.cancel')
    : status === 'playing' ? t('action.pause') : status === 'paused' ? t('action.resume') : status === 'error' ? t('action.retry') : t('action.play')
  const error = mine ? view.error : null; const errorText = error === null ? null : t(PLAYBACK_ERROR_KEYS[error] ?? 'error.request')
  const statusText = errorText ?? (source === 'system' && (status === 'loading' || status === 'playing' || status === 'paused') ? t('action.localFallback') : null)
  const tooltipLabel = statusText === null ? label : `${label} · ${statusText}`
  const showRegenerate = resolvedSettings.savingReplay && ((mine && view.fromArchive === true) || playback.wasArchiveHit(sessionId, messageId)) && !(mine && status === 'loading' && !view.fromArchive)
  return (
    <>
      <Tooltip label={tooltipLabel} side="bottom" portal>
        <button
          type="button"
          className={errorText === null ? 'xmimo-tts-action' : 'xmimo-tts-action xmimo-tts-failed'}
          aria-label={label}
          aria-description={statusText ?? undefined}
          aria-pressed={status === 'playing' || liveActive}
          disabled={status === 'loading' && source === 'complete'}
          onClick={() => { audioFocus.claim(); if (audioFocus.canPlay()) { automaticReading.markManual(); handleReadAloudClick(latestRequest(), view) } }}
        >
          {status === 'playing' ? <AnimatedAudioLines size={16} variant={effectiveReadAloudWaveStyle(waveSettings)} rainbow={waveSettings.readAloudWaveRainbow} /> : <RiVoiceAiFill className={status === 'loading' ? 'xmimo-tts-pulse' : undefined} size={16} />}
        </button>
      </Tooltip>
      {showRegenerate ? <Tooltip label={t('action.regenerate')} side="bottom" portal>
        <button
          type="button"
          className="xmimo-tts-action"
          aria-label={t('action.regenerate')}
          onClick={() => { audioFocus.claim(); if (audioFocus.canPlay()) { automaticReading.markManual(); regenerateCompletedReply(latestRequest()) } }}
        >
          <IconRefreshOutlineMedium size={15} aria-hidden="true" />
        </button>
      </Tooltip> : null}
    </>
  )
}
