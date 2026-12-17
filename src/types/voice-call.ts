export const CALL_TONES = ['connecting', 'loading', 'streaming', 'recording'] as const
export type CallTone = typeof CALL_TONES[number]

export interface CallPreferences {
  voiceCallKeepOnSwitch: boolean
  voiceCallJobs: boolean
  voiceCallRingtone: CallTone
}
export const DEFAULT_CALL_PREFERENCES: CallPreferences = {
  voiceCallKeepOnSwitch: false,
  voiceCallJobs: false,
  voiceCallRingtone: 'connecting',
}
export const CALL_PAUSES = ['short', 'normal', 'longPause'] as const
export const CALL_SENSITIVITIES = ['veryLow', 'low', 'medium', 'high'] as const
export const CALL_AVATARS = ['whale', 'live2d-bust', 'live2d-full'] as const
export const CALL_POSITIONS = ['right', 'composer', 'left'] as const
export type CallAvatarMode = typeof CALL_AVATARS[number]
export type CallWindowPosition = typeof CALL_POSITIONS[number]
export type CallSettings = {
  voiceCallPause: typeof CALL_PAUSES[number]
  voiceCallSensitivity: typeof CALL_SENSITIVITIES[number]
  voiceCallAvatar: CallAvatarMode
  voiceCallModel: string
  voiceCallPosition: CallWindowPosition
  voiceCallShowHoldButton: boolean
  voiceCallImmersive: boolean
  voiceCallSmartPause: boolean
  voiceCallBargeIn: boolean
  voiceCallWaitForReply: boolean
}
export const DEFAULT_CALL_SETTINGS: CallSettings = {
  voiceCallPause: 'normal', voiceCallSensitivity: 'medium', voiceCallAvatar: 'whale', voiceCallModel: '', voiceCallPosition: 'right', voiceCallShowHoldButton: false, voiceCallImmersive: false, voiceCallSmartPause: true, voiceCallBargeIn: true, voiceCallWaitForReply: false,
}
export const CALL_PAUSE_MS = { short: 500, normal: 800, longPause: 1200 } as const
