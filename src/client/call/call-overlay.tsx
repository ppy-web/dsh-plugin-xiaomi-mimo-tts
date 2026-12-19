import { useCallback, useEffect, useMemo, useSyncExternalStore, type ReactElement } from 'react'
import type { ISessions, SessionBinding, SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { UiConversation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { UseSessionRetainInfo, UseSessions } from '@deepseek-ai/dsh-client-ui-session/client'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AutomaticReading } from '../conversation/automatic-reading.js'
import type { ObservedTurns } from '../conversation/observed-turns.js'
import { SessionPlaybackObserver } from '../conversation/session-playback-observer.js'
import { lazyPanel } from '../lazy-panel.js'
import type { Translate } from '../localization.js'
import type { LiveSpeechController, LocalSpeechController, PlaybackController } from '../playback/index.js'
import type { ReadingCaptions } from '../playback/reading-captions.js'
import type { AudioFocus } from '../playback/tab-audio-focus.js'
import type { SoundEffectsController } from '../sound-effects/types.js'
import { resolvedSettingsSnapshot, useSettingsSlice } from '../settings/scope.js'
import type { TtsSettings } from '../shared.js'
import type { ActiveCall, CallEntry } from './call-entry.js'
import type { CallWindowProps } from './call-window.js'
import type { CallServices } from './call-session.js'
import type { SessionPendingInteraction } from '@deepseek-ai/dsh-client-ui-session/client'
import { pendingCallInteraction } from './pending-call-interaction.js'
import { PreviewPlayer } from '../playback/preview-player.js'
import { renderVoiceQuestionPrompt } from './voice-question-answers.js'

const CallWindow = lazyPanel<CallWindowProps>(() => import('./call-views.js').then(module => module.CallWindow), { silentLoading: true })

const EMPTY_CHAT = {
  order: [],
  nodes: { get: () => undefined, values: () => [] },
  locations: { getTurn: () => [], getStep: () => [] },
  timeline: { turnOrder: [], turns: new Map() },
} as unknown as ChatSnapshot

const EMPTY_SESSION = {
  openState: 'closed',
  running: false,
  removed: true,
  blank: false,
  subagent: null,
} as unknown as SessionSnapshot

const NOOP_SUBSCRIBE = () => () => {}
const DENY_ACCESS = () => false

function selectOverlaySettings(snapshot: ConfigFormSnapshot<TtsSettings>) {
  const resolved = resolvedSettingsSnapshot(snapshot)
  return {
    autoCompanion: snapshot.status === 'ready' && resolved.voiceCallCompanion,
    enabled: snapshot.status === 'ready' && resolved.voiceCallEnabled,
    keepOnSwitch: resolved.voiceCallKeepOnSwitch,
    audioResponseStyle: resolved.audioResponseStyle,
  }
}

export interface CallOverlayProps {
  entry: CallEntry
  scope: ConfigForm<TtsSettings>
  t: Translate
  sessions: ISessions
  uiConversation?: UiConversation | undefined
  captions: ReadingCaptions
  playback: PlaybackController
  live: LiveSpeechController
  local: LocalSpeechController
  audioFocus: AudioFocus
  soundEffects: Pick<SoundEffectsController, 'playRingtone'>
  automaticAudioFocus: AudioFocus
  automaticReading: AutomaticReading
  observedTurns: ObservedTurns
  stopAllPlayback: () => void
  onSteer: (sessionId: string) => void
  navigate: (sessionId: string) => void
  onOpenCallSettings?: (() => void) | undefined
  checkSubmission?: CallServices['checkSubmission']
  connectPresence?: CallServices['connectPresence']
  appendDraft?: CallServices['appendDraft']
  nativeQuestions?(sessionId: string): NonNullable<CallServices['questionSource']>
  pendingInteractions?: { subscribe(listener: () => void): () => void; getSnapshot(): ReadonlyMap<SessionId, SessionPendingInteraction> }
  useSessions?: UseSessions | undefined
  useSessionRetainInfo?: UseSessionRetainInfo | undefined
  useSessionAccess?: ((sessionId: SessionId, action: 'session/prompt' | 'session/cancel') => boolean) | undefined
}

function ActiveCallOverlay(props: Omit<CallOverlayProps, 'entry'> & { entry: CallEntry; active: ActiveCall }): ReactElement | null {
  const {
    active, entry, scope, t, sessions, uiConversation, captions, playback, live, local,
    audioFocus, automaticAudioFocus, automaticReading, observedTurns, stopAllPlayback, onSteer, navigate,
    useSessionAccess = DENY_ACCESS,
  } = props
  const { id, mode, sessionId, incoming, reference } = active
  const companion = mode === 'companion'
  const launch = useMemo(() => ({ id }), [id])
  const { enabled, autoCompanion, keepOnSwitch, audioResponseStyle } = useSettingsSlice(scope, selectOverlaySettings)
  const targetId = sessionId as SessionId
  const interactionSource = props.pendingInteractions
  const waiting = useSyncExternalStore(
    useCallback(listener => interactionSource?.subscribe(listener) ?? (() => {}), [interactionSource]),
    () => pendingCallInteraction(interactionSource?.getSnapshot().get(targetId)),
  )
  const binding: SessionBinding | undefined = reference?.binding ?? sessions.binding(targetId)
  const sessionSource = binding?.session
  const subscribeSession = useCallback((listener: () => void) => sessionSource ? sessionSource.subscribe(listener) : () => {}, [sessionSource])
  const getSessionSnapshot = useCallback(() => sessionSource ? sessionSource.getSnapshot() : EMPTY_SESSION, [sessionSource])
  const sessionSnapshot = useSyncExternalStore(subscribeSession, getSessionSnapshot, getSessionSnapshot)

  const chatSource = useMemo(() => {
    if (!binding || !uiConversation) return null
    try {
      return uiConversation.binding(binding).target('chat')
    } catch {
      return null
    }
  }, [binding, uiConversation])
  const subscribeChat = useCallback((listener: () => void) => chatSource ? chatSource.subscribe(listener) : () => {}, [chatSource])
  const getChatSnapshot = useCallback(() => chatSource?.getSnapshot() ?? EMPTY_CHAT, [chatSource])

  const useSession = useCallback(<T,>(selector: (snapshot: SessionSnapshot) => T): T => {
    const snap = useSyncExternalStore(subscribeSession, getSessionSnapshot, getSessionSnapshot)
    return selector(snap)
  }, [subscribeSession, getSessionSnapshot])

  const useChat = useCallback(<T,>(selector: (snapshot: ChatSnapshot) => T): T => {
    const snap = useSyncExternalStore(subscribeChat, getChatSnapshot, getChatSnapshot)
    return selector(snap)
  }, [subscribeChat, getChatSnapshot])

  const retainSource = useMemo(() => sessions.retainInfo(targetId), [sessions, targetId])
  const inMainView = useSyncExternalStore(
    retainSource.subscribe,
    () => (retainSource.getSnapshot().retainedBy.mainView ?? 0) > 0,
    () => (retainSource.getSnapshot().retainedBy.mainView ?? 0) > 0,
  )
  const detached = !inMainView

  const sessionTitle = useSyncExternalStore(
    sessions.list ? sessions.list.subscribe : NOOP_SUBSCRIBE,
    () => sessions.list?.getSnapshot().byId[targetId]?.displayTitle,
    () => sessions.list?.getSnapshot().byId[targetId]?.displayTitle,
  )
  const canPrompt = useSessionAccess(targetId, 'session/prompt')
  const nativeQuestions = props.nativeQuestions
  const questionSource = useMemo(() => nativeQuestions?.(sessionId), [nativeQuestions, sessionId])
  const speakQuestion = useCallback<NonNullable<CallServices['speakQuestion']>>(async (prompt, signal) => {
    if (signal.aborted || !audioFocus.canPlay()) return
    const player = new PreviewPlayer(() => {})
    const stop = () => player.stop()
    signal.addEventListener('abort', stop, { once: true })
    try { await player.play(renderVoiceQuestionPrompt(prompt, t('call.start') === '语音通话'), resolvedSettingsSnapshot(scope.getSnapshot())) }
    finally { signal.removeEventListener('abort', stop); await player.dispose() }
  }, [audioFocus, scope, t])

  const canStartCall = Boolean(enabled && binding && inMainView && canPrompt && !sessionSnapshot.removed)
  const unavailable = companion
    ? !autoCompanion && (active.autoCompanion || !enabled)
    : !enabled || !binding || sessionSnapshot.removed || (!keepOnSwitch && detached)
  useEffect(() => {
    if (unavailable) entry.end(id)
  }, [entry, id, unavailable])

  if (unavailable) return null

  return <>
    {!companion && <SessionPlaybackObserver
      callOwner
      callSession={entry.activeSession}
      sessionId={sessionId}
      useSession={useSession}
      useChat={useChat}
      playback={playback}
      live={live}
      local={local}
      settings={scope}
      audioFocus={audioFocus}
      automaticAudioFocus={automaticAudioFocus}
      automaticReading={automaticReading}
      observedTurns={observedTurns}
    />}
    <CallWindow
      key={id}
      launch={launch}
      mode={mode}
      canStartCall={canStartCall}
      onModeChange={enabled ? next => { if (next === 'companion' || canStartCall) entry.setMode(next, id) } : undefined}
      sessionId={sessionId}
      incoming={incoming}
      ready={reference?.ready}
      scope={scope}
      canPromptAccess={canPrompt}
      keepOnSwitch={keepOnSwitch}
      detached={companion ? false : detached}
      sessionTitle={sessionTitle}
      waiting={waiting}
      onOpenCallSettings={props.onOpenCallSettings}
      onReturn={() => { try { navigate(sessionId) } catch {} }}
      variant={audioResponseStyle}
      running={sessionSnapshot.running}
      captions={captions}
      playback={playback}
      sessions={sessions}
      audioFocus={audioFocus}
      soundEffects={props.soundEffects}
      automaticReading={automaticReading}
      observedTurns={observedTurns}
      stopAllPlayback={stopAllPlayback}
      onSteer={onSteer}
      {...(props.connectPresence ? { connectPresence: props.connectPresence } : {})}
      {...(props.appendDraft ? { appendDraft: props.appendDraft } : {})}
      {...(props.checkSubmission ? { checkSubmission: props.checkSubmission } : {})}
      {...(questionSource ? { questionSource, speakQuestion } : {})}
      t={t}
      onBack={() => entry.end(id)}
    />
  </>
}

export function CallOverlay(props: CallOverlayProps): ReactElement | null {
  const active = useSyncExternalStore(props.entry.subscribe, props.entry.getActiveCall, props.entry.getActiveCall)
  if (active === null) return null
  return <ActiveCallOverlay {...props} key={active.id} active={active} />
}
