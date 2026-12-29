export const CALL_FIELD_LABELS = {
  voiceCallEnabled: 'call.switch',
  voiceCallKeepOnSwitch: 'call.keepOnSwitch',
  voiceCallSmartPause: 'call.smartPause',
  voiceCallShowHoldButton: 'call.showHoldButton',
  voiceCallIncoming: 'call.allowIncoming',
  voiceCallExternal: 'call.allowExternal',
  voiceCallBargeIn: 'call.bargeIn',
  voiceCallWaitForReply: 'call.waitForReply',
  voiceCallSensitivity: 'call.sensitivity',
  voiceCallPause: 'call.pause',
  voiceCallRingtone: 'call.ringtone',
  voiceCallAvatar: 'call.avatar',
  voiceCallModel: 'call.modelSelect',
  voiceCallRandomExpressions: 'call.randomExpressions',
  voiceCallImmersive: 'call.immersive',
  voiceCallCompanion: 'call.companionMode',
} as const
export type CallField = keyof typeof CALL_FIELD_LABELS
export const CALL_FIELDS = Object.keys(CALL_FIELD_LABELS) as CallField[]
