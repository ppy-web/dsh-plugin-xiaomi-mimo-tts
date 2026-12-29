import { ARCHIVE_MAX_TEXT_LENGTH } from '../../constants.js'
import { makeReplyArchiveId, type ArchiveFormat, type ArchiveSource, type ArchiveStatus } from '../../types/archive.js'
import type { ArchiveMetadata } from './archive-metadata.js'

export interface AudioHistoryEntry {
  id: string
  createdAt: number
  updatedAt?: number
  text: string
  textLength: number
  source: ArchiveSource
  status: ArchiveStatus
  format: ArchiveFormat
  bytes: number
  durationMs?: number
  replyId?: string
  sessionId?: string
  messageId?: string
  voiceRateApplied?: boolean
  configFingerprint?: string
  configLabel?: string
  partCount?: number
  engine?: string
  audioUrl?: string
  blob?: Blob
  getBlob: () => Promise<Blob>
}

export interface AudioHistoryInput extends ArchiveMetadata {
  id?: string
  replyId?: string
  createdAt?: number
  text: string
  source: ArchiveSource
  status?: 'complete' | 'partial' | 'failed'
  format: ArchiveFormat
  blob?: Blob
  sessionId?: string
  messageId?: string
  voiceRateApplied?: boolean
}

export interface AudioHistoryMultipartInit extends ArchiveMetadata {
  id?: string
  replyId?: string
  text: string
  source: ArchiveSource
  sessionId?: string
  messageId?: string
  voiceRateApplied?: boolean
}

export interface AudioHistoryMultipartSession {
  readonly id: string
  uploadPart(seq: number, blob: Blob): Promise<boolean>
  finalize(status?: 'complete' | 'partial' | 'failed', text?: string): Promise<AudioHistoryEntry | null>
}

export interface ArchiveReplyHit {
  entry: AudioHistoryEntry
  audioUrl?: string
}

export interface AudioHistoryStorage {
  load(): Promise<AudioHistoryEntry[]>
  replace(entries: readonly AudioHistoryEntry[], clear?: boolean): Promise<readonly AudioHistoryEntry[] | void>
  close(): void
}

export interface AudioHistoryView {
  entries: readonly AudioHistoryEntry[]
  status: 'loading' | 'ready' | 'fallback' | 'memory'
  skipped: boolean
  totalBytes: number
}

export function mergeEntries(primary: readonly AudioHistoryEntry[], extra: readonly AudioHistoryEntry[]): AudioHistoryEntry[] {
  const byId = new Map<string, AudioHistoryEntry>()
  for (const item of extra) byId.set(item.id, item)
  for (const item of primary) byId.set(item.id, item)
  return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt || (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt))
}

export function sumBytes(entries: readonly AudioHistoryEntry[]): number {
  return entries.reduce((sum, entry) => sum + entry.bytes, 0)
}

function generateId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

export async function prepareHistoryEntry(input: AudioHistoryMultipartInit) {
  const configLabel = typeof input.configLabel === 'function' ? await input.configLabel() : input.configLabel
  const replyId = input.replyId ?? (input.sessionId && input.messageId ? makeReplyArchiveId(input.sessionId, input.messageId) : undefined)
  return {
    id: input.id ?? replyId ?? generateId(),
    text: input.text.slice(0, ARCHIVE_MAX_TEXT_LENGTH),
    source: input.source,
    ...(replyId !== undefined ? { replyId } : {}),
    ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
    ...(input.messageId !== undefined ? { messageId: input.messageId } : {}),
    ...(input.voiceRateApplied !== undefined ? { voiceRateApplied: input.voiceRateApplied } : {}),
    ...(input.configFingerprint !== undefined ? { configFingerprint: input.configFingerprint } : {}),
    ...(configLabel !== undefined ? { configLabel } : {}),
    ...(input.engine !== undefined ? { engine: input.engine } : {}),
  }
}

export type HistoryDraft = Awaited<ReturnType<typeof prepareHistoryEntry>>
