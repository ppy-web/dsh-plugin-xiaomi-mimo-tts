export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error'
export type PlaybackSource = 'live' | 'complete' | 'segmented' | 'system' | null
export interface PlaybackView {
  sessionId: string | null
  messageId: string | null
  source: PlaybackSource
  status: PlaybackStatus
  error: string | null
  fromArchive?: boolean
}
export interface LiveMessageIdentity { messageId: string; turn: number; step: number; text: string; interrupted: boolean }
