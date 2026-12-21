export const CALL_TONES = ['connecting', 'loading', 'streaming', 'recording'] as const
export type CallTone = typeof CALL_TONES[number]

export interface CallPreferences {
  voiceCallCompanion: boolean
  voiceCallKeepOnSwitch: boolean
  voiceCallRingtone: CallTone
}
export const DEFAULT_CALL_PREFERENCES: CallPreferences = {
  voiceCallCompanion: false,
  voiceCallKeepOnSwitch: false,
  voiceCallRingtone: 'connecting',
}
export const CALL_PAUSES = ['short', 'normal', 'longPause'] as const
export const CALL_SENSITIVITIES = ['veryLow', 'low', 'medium', 'high'] as const
export const CALL_AVATARS = ['whale', 'live2d-bust', 'live2d-full'] as const
export type CallAvatarMode = typeof CALL_AVATARS[number]
export type CallSettings = {
  voiceCallPause: typeof CALL_PAUSES[number]
  voiceCallSensitivity: typeof CALL_SENSITIVITIES[number]
  voiceCallAvatar: CallAvatarMode
  voiceCallModel: string
  voiceCallRandomExpressions: boolean
  voiceCallShowHoldButton: boolean
  voiceCallImmersive: boolean
  voiceCallSmartPause: boolean
  voiceCallBargeIn: boolean
  voiceCallWaitForReply: boolean
}
export const DEFAULT_CALL_SETTINGS: CallSettings = {
  voiceCallPause: 'normal', voiceCallSensitivity: 'low', voiceCallAvatar: 'whale', voiceCallModel: '', voiceCallRandomExpressions: true,
  voiceCallShowHoldButton: false, voiceCallImmersive: false, voiceCallSmartPause: true, voiceCallBargeIn: true, voiceCallWaitForReply: true,
}
export const CALL_PAUSE_MS = { short: 500, normal: 800, longPause: 1200 } as const
