import type { PlaybackView } from '../playback/types.js'

const VOICE_CALL_GREETING_PREFIX = 'voice-call-'

export function voiceCallGreetingMessageId(callId: string): string { return VOICE_CALL_GREETING_PREFIX + callId }

export function isVoiceCallGreetingMessage(messageId: string | null): boolean { return messageId?.startsWith(VOICE_CALL_GREETING_PREFIX) === true }

/** A notification greeting owns the playback channel until its opening line finishes. */
export function isVoiceCallGreetingPlayback(view: PlaybackView, sessionId: string): boolean {
  return view.sessionId === sessionId && isVoiceCallGreetingMessage(view.messageId)
    && (view.status === 'loading' || view.status === 'playing' || view.status === 'paused')
}
