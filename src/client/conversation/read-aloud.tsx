import type { ReactElement } from 'react'
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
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
import { automaticAssistantMessageId, runningAssistant, messageText, messageTime, messageLiveIdentity } from './message-text.js'
import { automaticReplyMode } from './automatic-reading.js'
import { useApiKeySupported } from './api-key-status.js'
import { useEngineState } from '../use-engine-state.js'
import { engineCanRequest, externalEngine } from '../engine-state.js'
import { handleReadAloudClick, playCompletedReply } from '../playback/read-aloud-playback.js'
import { unrestrictedAudioFocus } from '../playback/tab-audio-focus.js'
import type { AutomaticReading } from './automatic-reading.js'
import type { ObservedTurns } from './observed-turns.js'
import type { AudioFocus } from '../playback/tab-audio-focus.js'
import type { SnapshotSource } from '../plugin-activity.js'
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
  t: Translate; automaticReading: AutomaticReading; observedTurns: ObservedTurns; audioFocus?: AudioFocus; automaticAudioFocus?: AudioFocus; callSession?: SnapshotSource<string | null> | undefined
}
export function ReadAloudAction({ sessionId, messageId, useSession, useSessionRetainInfo, useChat, playback, live, local, settings, t, automaticReading, observedTurns, audioFocus = unrestrictedAudioFocus, automaticAudioFocus = audioFocus, callSession }: ReadAloudActionProps): ReactElement | null {
  const isMainSession = useIsMainSessionView(useSessionRetainInfo)
  const subscribeCall = useCallback((listener: () => void) => callSession ? callSession.subscribe(listener) : () => {}, [callSession])
  const getCallSnapshot = useCallback(() => callSession?.getSnapshot() ?? null, [callSession])
  const activeCallId = useSyncExternalStore(subscribeCall, getCallSnapshot, getCallSnapshot)
  const ownsAudio = useSyncExternalStore(automaticAudioFocus.subscribe, automaticAudioFocus.canPlay, automaticAudioFocus.canPlay)
  const observedTurn = useSyncExternalStore(observedTurns.subscribe, observedTurns.getSnapshot, observedTurns.getSnapshot); const sessionSnapshot = useSession(snapshot => snapshot)
  const nodes = useChat(chat => chat.nodes.values()); const partial = runningAssistant(nodes); const foldedReplies = useSyncExternalStore(automaticReading.subscribe, automaticReading.getSnapshot, automaticReading.getSnapshot)
  const settingsSlice = useSettingsSlice(settings, selectConversationSettings); const resolvedSettings = resolvedSettingsSnapshot(settings.getSnapshot())
  const waveSettings = useSettingsSlice(settings, selectReadAloudWaveSettings)
  const replyMode = automaticReplyMode(foldedReplies, resolvedSettings.readScope); const latestMessageId = useChat(chat => automaticAssistantMessageId(chat, replyMode))
  const inCall = useSyncExternalStore(automaticReading.subscribe, automaticReading.getCall, automaticReading.getCall) === sessionId
  const running = sessionSnapshot.running
  const message = useMemo(() => ({ text: messageText(nodes, messageId), time: messageTime(nodes, messageId), identity: messageLiveIdentity(nodes, messageId) }), [nodes, messageId])
  const text = message.text; const engineView = useEngineState()
  const apiKeySupported = useApiKeySupported(ownsAudio && resolvedSettings.localSpeechMode !== 'disabled', externalEngine() ? 'external' : resolvedSettings.provider)
  const view = useSyncExternalStore(playback.subscribe, playback.getSnapshot, playback.getSnapshot)
  const request = { sessionId, messageId, text, playback, live, local, turn: partial?.turn ?? message.identity?.turn, settings: resolvedSettings, apiKeySupported }
  const latestRequest = () => {
    const current = resolvedSettingsSnapshot(settings.getSnapshot())
    return { ...request, settings: current, apiKeySupported: current.provider === request.settings.provider ? apiKeySupported : null, canStart: () => {
      const snapshot = settings.getSnapshot(); return snapshot.status === 'ready' && resolvedSettingsSnapshot(snapshot).readScope === current.readScope && audioFocus.canPlay()
    } }
  }
  useEffect(() => {
    if (activeCallId !== null || !settingsSlice.ready || !isMainSession || !engineCanRequest() || !automaticReading.allowed(sessionId) || !automaticReading.allowsReply(sessionId, message.identity?.turn, message.identity?.step) || !ownsAudio || !automaticAudioFocus.canPlay() || text.length === 0 || (!inCall && !settingsSlice.autoPlay) || (live.hasHandled(sessionId, message.identity) || local.hasHandled(sessionId, message.identity)) || running || latestMessageId !== messageId || message.time === null || message.time < playback.autoPlayArmedAt || observedTurn.sessionId !== sessionId || observedTurn.turn === null || observedTurn.turn !== message.identity?.turn) return
    let active = true
    const cancel = window.setTimeout(() => {
      const pending = latestRequest()
      playCompletedReply({ ...pending, canStart: () => active && (callSession?.getSnapshot() ?? null) === null && isMainSession && pending.canStart() && (automaticReading.getCall() === sessionId || resolvedSettingsSnapshot(settings.getSnapshot()).autoPlay)
        && automaticAudioFocus.canPlay() && !live.hasHandled(sessionId, message.identity) && !local.hasHandled(sessionId, message.identity)
        && automaticReading.allowed(sessionId) && automaticReading.allowsReply(sessionId, message.identity?.turn, message.identity?.step) && observedTurns.getSnapshot().sessionId === sessionId
        && observedTurns.getSnapshot().turn === message.identity?.turn && playback.claimAutomaticPlayback(sessionId, messageId) }, true, () => automaticReading.markAutomatic())
    }, 0)
    return () => { active = false; window.clearTimeout(cancel) }
  }, [activeCallId, callSession, engineView, inCall, isMainSession, automaticReading, latestMessageId, audioFocus, automaticAudioFocus, ownsAudio, apiKeySupported, live, local, message.identity, message.time, messageId, observedTurn, observedTurns, playback, running, sessionId, settings, settingsSlice, text])
  if (!settingsSlice.ready || text.length === 0 || (activeCallId !== null && activeCallId !== sessionId)) return null; const mine = view.sessionId === sessionId && view.messageId === messageId; const status = mine ? view.status : 'idle'
  const source = mine ? view.source : null; const liveActive = (source === 'live' || source === 'system') && (status === 'loading' || status === 'playing')
  const label = status === 'loading'
    ? source === 'complete' ? t('action.loading') : t('action.cancel')
    : status === 'playing' ? t('action.pause') : status === 'paused' ? t('action.resume') : status === 'error' ? t('action.retry') : t('action.play')
  const error = mine ? view.error : null; const errorText = error === null ? null : t(PLAYBACK_ERROR_KEYS[error] ?? 'error.request')
  const statusText = errorText ?? (source === 'system' && (status === 'loading' || status === 'playing' || status === 'paused') ? t('action.localFallback') : null)
  const canRegenerate = settingsSlice.savingReplay && (status === 'idle' || (view.fromArchive && (status === 'playing' || status === 'paused')))
  const description = statusText ?? (canRegenerate ? t('action.regenerate') : undefined)
  return (
    <Tooltip label={description ? `${label} · ${description}` : label} side="bottom" portal>
      <Button
        variant="ghost" size="sm"
        className={errorText === null ? 'xmimo-tts-action' : 'xmimo-tts-action xmimo-tts-failed'}
        aria-label={label}
        aria-description={description}
        aria-keyshortcuts={canRegenerate ? 'Shift+Enter' : undefined}
        aria-pressed={status === 'playing' || liveActive}
        disabled={status === 'loading' && source === 'complete'}
        onClick={event => {
          audioFocus.claim()
          if (!audioFocus.canPlay()) return
          automaticReading.markManual()
          handleReadAloudClick({ ...latestRequest(), bypassArchive: canRegenerate && event.shiftKey }, view)
        }}
      >
        {status === 'playing' ? <AnimatedAudioLines size={16} variant={effectiveReadAloudWaveStyle(waveSettings)} rainbow={waveSettings.readAloudWaveRainbow} /> : <RiVoiceAiFill className={status === 'loading' ? 'xmimo-tts-pulse' : undefined} size={16} />}
      </Button>
    </Tooltip>
  )
}
