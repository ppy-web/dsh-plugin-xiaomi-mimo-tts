import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../shared.js'
import type { LiveSpeechController, LocalSpeechController, PlaybackController } from '../playback/index.js'
import { RealtimeSpeechSession } from '../playback/realtime-speech-session.js'
import { preloadConciseText } from '../playback/concise-loader.js'
import { playCompletedReply } from '../playback/read-aloud-playback.js'
import { resolvedSettingsSnapshot, useSettingsSlice } from '../settings/scope.js'
import { selectConversationSettings } from '../settings/conversation-settings.js'
import { assistantText, automaticAssistantMessageId, runningAssistant, finalLiveMessage, messageLiveIdentity, messageText, messageTime } from './message-text.js'
import { automaticReplyMode } from './automatic-reading.js'
import { latestTurn } from './turn-state.js'
import type { AutomaticReading } from './automatic-reading.js'
import type { ObservedTurns } from './observed-turns.js'
import { useApiKeySupported } from './api-key-status.js'
import { useEngineState } from '../use-engine-state.js'
import { engineCanRequest, engineSupportsRealtime, externalEngine } from '../engine-state.js'
import { unrestrictedAudioFocus } from '../playback/tab-audio-focus.js'
import type { AudioFocus } from '../playback/tab-audio-focus.js'
import type { SnapshotSource } from '../plugin-activity.js'
import type { QuestionTitleCollector } from '../announcements/question-titles.js'
import { useIsMainSessionView, type SessionRetainInfoSelector } from './session-retain-info.js'
import { isVoiceCallGreetingPlayback } from '../call/call-greeting.js'
interface SessionPlaybackObserverProps {
  sessionId: string; messageId?: string; useSession: <T>(selector: (snapshot: SessionSnapshot) => T) => T; useSessionRetainInfo?: SessionRetainInfoSelector
  useChat: <T>(selector: (snapshot: ChatSnapshot) => T) => T; playback: PlaybackController; live: LiveSpeechController; local: LocalSpeechController; settings: ConfigForm<TtsSettings>
  audioFocus?: AudioFocus; automaticAudioFocus?: AudioFocus; automaticReading: AutomaticReading; observedTurns: ObservedTurns; questions?: QuestionTitleCollector
  callSession?: SnapshotSource<string | null> | undefined; callOwner?: boolean | undefined
}
export function SessionPlaybackObserver({ sessionId, useSession, useSessionRetainInfo, useChat, playback, live, local, settings, questions, automaticReading, observedTurns, audioFocus = unrestrictedAudioFocus, automaticAudioFocus = audioFocus, callSession, callOwner = false }: SessionPlaybackObserverProps): null {
  const isMainSession = useIsMainSessionView(useSessionRetainInfo)
  const subscribeCall = useCallback((listener: () => void) => callSession ? callSession.subscribe(listener) : () => {}, [callSession])
  const getCallSnapshot = useCallback(() => callSession?.getSnapshot() ?? null, [callSession])
  const activeCallId = useSyncExternalStore(subscribeCall, getCallSnapshot, getCallSnapshot)
  const owned = callOwner ? activeCallId === sessionId : isMainSession && activeCallId === null
  useEffect(() => owned && !callOwner ? questions?.activateSession(sessionId) : undefined, [callOwner, owned, questions, sessionId])
  const ownsAudio = useSyncExternalStore(automaticAudioFocus.subscribe, automaticAudioFocus.canPlay, automaticAudioFocus.canPlay)
  const playbackView = useSyncExternalStore(playback.subscribe, playback.getSnapshot, playback.getSnapshot)
  const observedTurn = useSyncExternalStore(observedTurns.subscribe, observedTurns.getSnapshot, observedTurns.getSnapshot)
  const settingsSlice = useSettingsSlice(settings, selectConversationSettings); const resolvedSettings = resolvedSettingsSnapshot(settings.getSnapshot()); const engineView = useEngineState()
  const builtinKeySupported = useApiKeySupported(ownsAudio && !externalEngine() && resolvedSettings.localSpeechMode !== 'disabled', resolvedSettings.provider)
  const apiKeySupported = externalEngine() ? engineView.engine?.ready ?? false : builtinKeySupported; const runningSnapshot = useSession(snapshot => snapshot.running)
  const openState = useSession(snapshot => snapshot.openState); const nodes = useChat(chat => chat.nodes.values()); const partial = runningAssistant(nodes)
  const foldedReplies = useSyncExternalStore(automaticReading.subscribe, automaticReading.getSnapshot, automaticReading.getSnapshot)
  const floor = useSyncExternalStore(automaticReading.subscribe, automaticReading.getCallFloor, automaticReading.getCallFloor)
  const inCall = useSyncExternalStore(automaticReading.subscribe, automaticReading.getCall, automaticReading.getCall) === sessionId
  const voiceCallGreeting = isVoiceCallGreetingPlayback(playbackView, sessionId)
  const replyMode = automaticReplyMode(foldedReplies, resolvedSettings.readScope); const concise = resolvedSettings.readScope === 'concise'
  useEffect(() => { if (concise) preloadConciseText() }, [concise]); const [speech] = useState(() => new RealtimeSpeechSession(live, local))
  const selectionKey = useMemo(() => JSON.stringify([settingsSlice.selection, engineView, concise]), [settingsSlice.selection, engineView, concise])
  const previousSelection = useRef(selectionKey); const active = useRef<{ turn: number; step: number } | null>(null); const wasRunning = useRef(runningSnapshot)
  const runArmed = useRef(true); const latestMessageId = useChat(chat => automaticAssistantMessageId(chat, replyMode)); const turn = useChat(chat => latestTurn(chat))
  const partialText = replyMode === 'final' || partial === null ? '' : assistantText(partial.blocks); const attachedMidRun = useRef(runningSnapshot)
  const resumeCheckpoint = useRef(runningSnapshot ? partial : null); const awaitingOpen = useRef(runningSnapshot && openState !== 'open')
  useEffect(() => {
    if (!owned) return
    active.current = null; wasRunning.current = runningSnapshot; runArmed.current = true; attachedMidRun.current = runningSnapshot
    resumeCheckpoint.current = runningSnapshot ? partial : null; awaitingOpen.current = runningSnapshot && openState !== 'open'
    playback.activateSession(sessionId); speech.activate(sessionId)
    return () => {
      active.current = null
      if (!callOwner && callSession?.getSnapshot() === sessionId) return
      automaticReading.release(sessionId); speech.deactivate(sessionId); playback.deactivateSession(sessionId)
    }
  }, [automaticReading, callOwner, callSession, owned, playback, sessionId, speech])
  useEffect(() => {
    if (!owned) return
    if (voiceCallGreeting) return
    if (previousSelection.current !== selectionKey) {
      previousSelection.current = selectionKey; const previousTurn = active.current?.turn ?? (observedTurn.sessionId === sessionId ? observedTurn.turn : null) ?? turn?.turn; speech.cancel()
      playback.resetAutomaticPlayback(); if (previousTurn !== undefined && previousTurn !== null) { live.blockTurn(sessionId, previousTurn); local.blockTurn(sessionId, previousTurn) }
      active.current = null; if (runningSnapshot) runArmed.current = false
    }
    speech.configure({ localSpeechMode: resolvedSettings.localSpeechMode, apiKeySupported, readScope: resolvedSettings.readScope }); const beganRun = runningSnapshot && !wasRunning.current
    wasRunning.current = runningSnapshot
    if (!runningSnapshot) runArmed.current = true
    else if (beganRun) {
      runArmed.current = true; attachedMidRun.current = false; resumeCheckpoint.current = null; awaitingOpen.current = false; playback.activateSession(sessionId); speech.activate(sessionId)
      speech.cancel(); playback.cancelPlayback(sessionId); active.current = null
    }
    automaticReading.observe(sessionId, runningSnapshot); if (!automaticReading.allowed(sessionId)) runArmed.current = false
    const realtimeSpeechEnabled = engineCanRequest() && engineSupportsRealtime(resolvedSettings)
    playback.observeSession(sessionId, runningSnapshot, latestMessageId,
      attachedMidRun.current, { chat: turn?.turn ?? null, observed: observedTurn.sessionId === sessionId ? observedTurn.turn : null,
        duringRun: observedTurn.sessionId === sessionId && observedTurn.duringRun, armed: ownsAudio && automaticAudioFocus.canPlay() && runArmed.current })
    if (!runningSnapshot && turn?.end && turn.end.data.reason.kind !== 'completed') {
      automaticReading.stopAutomatic(() => speech.cancel()); active.current = null; runArmed.current = false; return
    }
    if (inCall && partial !== null) automaticReading.observeStep(sessionId, partial.turn, partial.step)
    const replyTurn = partial?.turn ?? turn?.turn ?? observedTurn.turn
    const replyStep = partial?.step ?? (active.current?.turn === replyTurn ? active.current.step : null)
    if (inCall && !automaticReading.allowsReply(sessionId, replyTurn, replyStep)) {
      active.current = null
      return
    }
    if (!ownsAudio || !automaticAudioFocus.canPlay() || (!inCall && !settingsSlice.autoPlay) || (!concise && !realtimeSpeechEnabled)) {
      if (!audioFocus.canPlay() || automaticReading.isAutomatic()) speech.cancel(); active.current = null; if (runningSnapshot) runArmed.current = false; return
    }
    if (replyMode === 'final') { if (active.current !== null) speech.cancel(); active.current = null; return } if (!runArmed.current) return
    if (awaitingOpen.current) { if (openState !== 'open') return; resumeCheckpoint.current = partial; awaitingOpen.current = false }
    if (partial !== null) {
      if (active.current !== null && (active.current.turn !== partial.turn || active.current.step !== partial.step)) {
        const previous = finalLiveMessage(nodes, active.current.turn, active.current.step); if (previous !== null) { speech.finish(sessionId, previous) }
      }
      active.current = { turn: partial.turn, step: partial.step }
      const prime = resumeCheckpoint.current !== null && resumeCheckpoint.current.turn === partial.turn && resumeCheckpoint.current.step === partial.step; resumeCheckpoint.current = null
      automaticReading.markAutomatic(); speech.observe(sessionId, partial.turn, partial.step, partialText, prime); return
    }
    if (active.current !== null) {
      const final = finalLiveMessage(nodes, active.current.turn, active.current.step)
      if (final !== null) { speech.finish(sessionId, final); active.current = null } else if (!runningSnapshot) { speech.cancel(); active.current = null }
      // Keep the cursor across a gap between the partial and durable message snapshots.
    }
  }, [automaticReading, floor, inCall, owned, replyMode, concise, audioFocus, automaticAudioFocus, ownsAudio, selectionKey, apiKeySupported, nodes, latestMessageId, live, local, observedTurn, partial, partialText, playback, settingsSlice.autoPlay, resolvedSettings.localSpeechMode, resolvedSettings.localVoiceEngine, resolvedSettings.mossBaseURL, resolvedSettings.mossVoice, resolvedSettings.model, resolvedSettings.provider, resolvedSettings.doubaoModel, resolvedSettings.doubaoVoice, resolvedSettings.doubaoClonedVoice, resolvedSettings.readScope, runningSnapshot, sessionId, openState, speech, turn, voiceCallGreeting])
  const completedMessage = useMemo(() => {
    if (!callOwner || latestMessageId === null) return null
    return {
      messageId: latestMessageId,
      text: messageText(nodes, latestMessageId),
      time: messageTime(nodes, latestMessageId),
      identity: messageLiveIdentity(nodes, latestMessageId),
    }
  }, [callOwner, latestMessageId, nodes])
  useEffect(() => {
    if (!callOwner || !owned || !inCall || completedMessage === null) return
    if (voiceCallGreeting) return
    const { messageId, text, time, identity } = completedMessage
    if (!engineCanRequest() || !automaticReading.allowed(sessionId) || !automaticReading.allowsReply(sessionId, identity?.turn, identity?.step) || !ownsAudio || !automaticAudioFocus.canPlay() || text.length === 0 || live.hasHandled(sessionId, identity) || local.hasHandled(sessionId, identity) || runningSnapshot || time === null || time < playback.autoPlayArmedAt || observedTurn.sessionId !== sessionId || observedTurn.turn === null || observedTurn.turn !== identity?.turn) return
    let alive = true
    const cancel = window.setTimeout(() => {
      const current = resolvedSettingsSnapshot(settings.getSnapshot())
      playCompletedReply({
        sessionId, messageId, text, playback, live, local, turn: partial?.turn ?? identity?.turn,
        settings: current, apiKeySupported,
        canStart: () => alive && automaticReading.getCall() === sessionId && resolvedSettingsSnapshot(settings.getSnapshot()).readScope === current.readScope
          && audioFocus.canPlay() && automaticAudioFocus.canPlay()
          && !live.hasHandled(sessionId, identity) && !local.hasHandled(sessionId, identity)
          && automaticReading.allowed(sessionId) && automaticReading.allowsReply(sessionId, identity?.turn, identity?.step)
          && observedTurns.getSnapshot().sessionId === sessionId && observedTurns.getSnapshot().turn === identity?.turn
          && playback.claimAutomaticPlayback(sessionId, messageId),
      }, true, () => automaticReading.markAutomatic())
    }, 0)
    return () => { alive = false; window.clearTimeout(cancel) }
  }, [apiKeySupported, audioFocus, automaticAudioFocus, automaticReading, callOwner, completedMessage, engineView, inCall, partial?.turn, live, local, observedTurn, observedTurns, owned, ownsAudio, playback, runningSnapshot, sessionId, settings, voiceCallGreeting])
  return null
}
