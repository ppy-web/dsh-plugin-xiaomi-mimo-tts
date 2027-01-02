export type ArchiveSource = 'conversation' | 'preview' | 'service'
export type ArchiveStatus = 'recording' | 'complete' | 'partial' | 'failed'
export type ArchiveFormat = 'wav' | 'mp3'

export interface ArchiveRecord {
  version: 1
  id: string
  replyId?: string
  sessionId?: string
  messageId?: string
  source: ArchiveSource
  status: ArchiveStatus
  createdAt: number
  updatedAt: number
  text: string
  textLength: number
  format: ArchiveFormat
  bytes: number
  audioSha256?: string
  durationMs?: number
  voiceRateApplied: boolean
  configFingerprint?: string
  configLabel?: string
  partCount?: number
  engine?: string
}

export interface ArchiveListResponse {
  entries: ArchiveRecord[]
  total: number
  bytes: number
}

export interface ArchiveStats {
  count: number
  bytes: number
  directory: string
  maxEntries: number
  maxBytes: number
}

export function makeReplyArchiveId(sessionId: string, messageId: string): string {
  return `${sessionId}:${messageId}`
}
