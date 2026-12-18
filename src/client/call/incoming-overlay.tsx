import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { IncomingCall } from '../../types/call-invitation.js'
import type { TtsSettings } from '../shared.js'
import type { Translate } from '../localization.js'
import type { ReadingCaptions } from '../playback/reading-captions.js'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SoundEffectsController } from '../sound-effects/types.js'
import { resolvedSettingsSnapshot, useSettingsSlice } from '../settings/scope.js'
import { getCallSettingsWrites } from '../settings/call-settings-writes.js'
import { useWarningToast } from '../use-warning-toast.js'
import type { CallEntry } from './call-entry.js'
import { listenForCalls } from './incoming-controller.js'

const IncomingWindow = lazy(() => import('./call-views.js').then(m => ({ default: m.IncomingWindow })))
interface Props {
  t: Translate
  scope: ConfigForm<TtsSettings>
  entry: CallEntry
  sessions: ISessions
  soundEffects: SoundEffectsController
  captions: ReadingCaptions
  navigate(session: string): void
  greet(call: IncomingCall, text: string): void
}
export function IncomingOverlay({ t, scope, entry, sessions, soundEffects, captions, navigate, greet }: Props) {
  const [call, display] = useState<IncomingCall | null>(null)
  const [warn, toast] = useWarningToast()
  const listener = useRef<ReturnType<typeof listenForCalls> | null>(null)
  const writes = useMemo(() => getCallSettingsWrites(scope), [scope])
  const { patch } = useSyncExternalStore(writes.subscribe, writes.getSnapshot, writes.getSnapshot)
  const { enabled, avatar, modelName, soundEnabled, tone } = useSettingsSlice(scope, snapshot => {
    const s = resolvedSettingsSnapshot(snapshot)
    return {
      enabled: snapshot.status === 'ready' && s.voiceCallEnabled,
      avatar: s.voiceCallAvatar, modelName: s.voiceCallModel, tone: s.voiceCallRingtone,
      soundEnabled: s.soundEnabled,
    }
  })
  useEffect(() => {
    if (!enabled) return
    const calls = listenForCalls({ entry, display, navigate, greet, eligible: () => {
      const snapshot = scope.getSnapshot()
      return snapshot.status === 'ready' && resolvedSettingsSnapshot(snapshot).voiceCallEnabled
    }, failed: () => warn(t('call.answerFailed')) })
    listener.current = calls
    return () => { calls.dispose(); listener.current = null }
  }, [enabled, entry, navigate, greet, scope, t, warn])
  const onPresented = useCallback((item: IncomingCall) => { void listener.current?.presented(item) }, [])
  const row = useSyncExternalStore(
    listener => call ? sessions.list.subscribe(listener) : () => {},
    () => call ? sessions.list.getSnapshot().byId[call.sessionId as SessionId] : undefined,
  )
  const activeCallId = useSyncExternalStore(entry.activeSession.subscribe, entry.activeSession.getSnapshot, entry.activeSession.getSnapshot)
  return <>
    {toast}
    {enabled && activeCallId === null && call && row?.origin !== 'subagent' && (row || entry.getSnapshot()?.sessionId === call.sessionId) && <Suspense fallback={null}>
      <IncomingWindow key={call.callId} call={call} title={row?.title || t('call.avatarWhale')} t={t} captions={captions} onPresented={onPresented}
        avatar={patch.voiceCallAvatar ?? avatar} modelName={patch.voiceCallModel ?? modelName} soundEffects={soundEffects} soundEnabled={soundEnabled} tone={patch.voiceCallRingtone ?? tone} answer={accept => void listener.current?.answer(call, accept)} />
    </Suspense>}
  </>
}
