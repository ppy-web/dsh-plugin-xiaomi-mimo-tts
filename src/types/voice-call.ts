export const CALL_PAUSES = ['short', 'normal', 'longPause'] as const
export const CALL_SENSITIVITIES = ['low', 'medium', 'high'] as const
export type CallSettings = {
  voiceCallPause: typeof CALL_PAUSES[number]
  voiceCallSensitivity: typeof CALL_SENSITIVITIES[number]
  voiceCallSmartPause: boolean
  voiceCallBargeIn: boolean
}
export const DEFAULT_CALL_SETTINGS: CallSettings = {
  voiceCallPause: 'normal', voiceCallSensitivity: 'medium', voiceCallSmartPause: true, voiceCallBargeIn: true,
}
export const CALL_PAUSE_MS = { short: 500, normal: 800, longPause: 1200 } as const
