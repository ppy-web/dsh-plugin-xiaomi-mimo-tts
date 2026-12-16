export type VoiceCallStatus = 'ringing' | 'connecting' | 'connected' | 'declined' | 'missed' | 'cancelled' | 'failed' | 'ended'
export interface VoiceCallRequest {
  sessionId: string
  reason: string
  opening?: string
  timeout?: number
  requestId?: string
}
export interface VoiceCallReceipt { callId: string; status: VoiceCallStatus; expiresAt: number }
export interface IncomingCall extends VoiceCallReceipt {
  sessionId: string
  reason: string
  source: 'agent' | 'plugin' | 'http' | 'job'
}
export interface VoiceCallService {
  invite(input: VoiceCallRequest): VoiceCallReceipt
  get(callId: string): VoiceCallReceipt
  cancel(callId: string): VoiceCallReceipt
  waitForAnswer(callId: string, signal?: AbortSignal): Promise<VoiceCallReceipt>
}
