export type VoiceCallStatus = 'queued' | 'ringing' | 'notifying' | 'connecting' | 'connected' | 'declined' | 'missed' | 'cancelled' | 'failed' | 'ended' | 'expired' | 'suppressed' | 'offline' | 'reported'
export type VoiceCallSource = 'agent' | 'plugin' | 'http' | 'goal' | 'plan' | 'approval' | 'question'
export type VoiceCallDelivery = 'ring' | 'notify'
export interface VoiceCallRequest {
  sessionId: string
  reason: string
  opening?: string
  timeout?: number
  requestId?: string
  mode?: 'ring' | 'notify'
}
export interface VoiceCallReceipt { callId: string; status: VoiceCallStatus; expiresAt: number }
export interface IncomingCall extends VoiceCallReceipt {
  sessionId: string
  reason: string
  source: VoiceCallSource
  delivery?: VoiceCallDelivery
}

/** Internal producer contract. One dispatcher is scoped to one Host profile. */
export interface VoiceCallDispatch extends Omit<VoiceCallRequest, 'requestId' | 'mode'> {
  source: VoiceCallSource
  /** Stable native item identifier, scoped to source and session. */
  dedupeKey?: string
  /** Candidate lifetime in milliseconds, including time spent queued. */
  ttl: number
  notBefore?: number
  priority?: 'waiting' | 'normal'
  delivery?: VoiceCallDelivery
  waitForIdle?: boolean
  backgroundOnly?: boolean
  isRelevant?: () => boolean
}

export interface VoiceCallService {
  invite(input: VoiceCallRequest): VoiceCallReceipt
  get(callId: string): VoiceCallReceipt
  cancel(callId: string): VoiceCallReceipt
  waitForAnswer(callId: string, signal?: AbortSignal): Promise<VoiceCallReceipt>
}
