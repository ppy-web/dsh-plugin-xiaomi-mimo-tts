import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../shared.js'
import { resolvedSettingsSnapshot, useSettingsSlice } from '../settings/scope.js'
import { getCallSettingsWrites } from '../settings/call-settings-writes.js'
import type { CallSettings } from '../../types/voice-call.js'

function selectCallWindowSettings(snapshot: ConfigFormSnapshot<TtsSettings>) {
  const ready = snapshot.status === 'ready'
  const resolved = resolvedSettingsSnapshot(snapshot)
  return {
    writable: ready && snapshot.writable,
    voiceCallPause: resolved.voiceCallPause,
    voiceCallSensitivity: resolved.voiceCallSensitivity,
    voiceCallAvatar: resolved.voiceCallAvatar,
    voiceCallModel: resolved.voiceCallModel,
    voiceCallRandomExpressions: resolved.voiceCallRandomExpressions,
    voiceCallShowHoldButton: resolved.voiceCallShowHoldButton,
    voiceCallImmersive: resolved.voiceCallImmersive,
    voiceCallSmartPause: resolved.voiceCallSmartPause,
    voiceCallBargeIn: resolved.voiceCallBargeIn,
    voiceCallWaitForReply: resolved.voiceCallWaitForReply,
  }
}

export function useCallWindowSettings(scope: ConfigForm<TtsSettings>) {
  const writes = useMemo(() => getCallSettingsWrites(scope), [scope])
  const writeState = useSyncExternalStore(writes.subscribe, writes.getSnapshot, writes.getSnapshot)
  const savedCall = useSettingsSlice(scope, selectCallWindowSettings)
  const preferences: CallSettings = useMemo(() => ({
    voiceCallPause: writeState.patch.voiceCallPause ?? savedCall.voiceCallPause,
    voiceCallSensitivity: writeState.patch.voiceCallSensitivity ?? savedCall.voiceCallSensitivity,
    voiceCallAvatar: writeState.patch.voiceCallAvatar ?? savedCall.voiceCallAvatar,
    voiceCallModel: writeState.patch.voiceCallModel ?? savedCall.voiceCallModel,
    voiceCallRandomExpressions: writeState.patch.voiceCallRandomExpressions ?? savedCall.voiceCallRandomExpressions,
    voiceCallShowHoldButton: writeState.patch.voiceCallShowHoldButton ?? savedCall.voiceCallShowHoldButton,
    voiceCallImmersive: writeState.patch.voiceCallImmersive ?? savedCall.voiceCallImmersive,
    voiceCallSmartPause: writeState.patch.voiceCallSmartPause ?? savedCall.voiceCallSmartPause,
    voiceCallBargeIn: writeState.patch.voiceCallBargeIn ?? savedCall.voiceCallBargeIn,
    voiceCallWaitForReply: writeState.patch.voiceCallWaitForReply ?? savedCall.voiceCallWaitForReply,
  }), [savedCall, writeState.patch])
  const writable = savedCall.writable
  const preferencesRef = useRef(preferences)
  preferencesRef.current = preferences
  useEffect(() => () => { void writes.flush() }, [writes])
  useEffect(() => { if (writable) void writes.flush() }, [writable, writes])
  return { writes, writeState, writable, preferences, preferencesRef }
}
