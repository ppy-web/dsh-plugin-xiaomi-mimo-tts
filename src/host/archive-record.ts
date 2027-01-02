import { createHash, randomUUID } from 'node:crypto'
import { ARCHIVE_MAX_TEXT_LENGTH } from '../constants.js'
import type { ArchiveFormat, ArchiveRecord, ArchiveSource, ArchiveStatus } from '../types/archive.js'
import { TtsProviderError } from './provider-error.js'

const ARCHIVE_SOURCES = new Set<ArchiveSource>(['conversation', 'preview', 'service'])
const ARCHIVE_STATUSES = new Set<ArchiveStatus>(['recording', 'complete', 'partial', 'failed'])
export const ARCHIVE_FORMATS = new Set<ArchiveFormat>(['wav', 'mp3'])
const MAX_ID_LENGTH = 512
const MAX_PART_SEQ = 10000
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/u

export interface ArchiveStoreLogger {
  warn(message: string, ...args: unknown[]): void
}

export interface ArchiveDiskStoreOptions {
  root?: string
  maxEntries?: number
  maxBytes?: number
  maxEntryBytes?: number
  minFreeDiskBytes?: number
  recordingTimeoutMs?: number
  now?: () => number
  freeDiskBytes?: (directory: string) => Promise<number>
  logger?: ArchiveStoreLogger
}

export interface ArchiveUpsertInput {
  id?: string
  replyId?: string
  sessionId?: string
  messageId?: string
  source: ArchiveSource
  status?: ArchiveStatus
  createdAt?: number
  text: string
  format?: ArchiveFormat
  voiceRateApplied?: boolean
  configFingerprint?: string
  configLabel?: string
  partCount?: number
  engine?: string
}

export interface ArchiveFinalizeOptions {
  status?: 'complete' | 'partial' | 'failed'
  text?: string
}

export interface ArchiveFinalizeResult {
  entry: ArchiveRecord
  skipped: boolean
}

export interface ArchiveAudioFile {
  path: string
  record: ArchiveRecord
  contentType: 'audio/wav' | 'audio/mpeg'
}

export function hashArchiveId(id: string): string {
  return createHash('sha256').update(id).digest('hex')
}

export function assertArchiveId(raw: string): string {
  const id = raw.trim()
  if (!id || id.length > MAX_ID_LENGTH || CONTROL_CHAR_RE.test(id)) {
    throw new TtsProviderError('invalid-archive-id', 'Invalid archive identifier.', 400)
  }
  return id
}

export function assertPartSeq(seq: number): number {
  if (!Number.isSafeInteger(seq) || seq < 0 || seq > MAX_PART_SEQ) {
    throw new TtsProviderError('invalid-archive-part', 'Invalid archive part sequence.', 400)
  }
  return seq
}

export function normalizeText(value: string): { text: string; textLength: number } {
  const truncated = value.length > ARCHIVE_MAX_TEXT_LENGTH ? value.slice(0, ARCHIVE_MAX_TEXT_LENGTH) : value
  return { text: truncated, textLength: Array.from(truncated).length }
}

function optionalString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed.slice(0, maxLength) : undefined
}

export function parseArchiveRecord(raw: unknown): ArchiveRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  if (value.version !== 1) return null
  if (typeof value.id !== 'string' || !value.id.trim()) return null
  if (!ARCHIVE_SOURCES.has(value.source as ArchiveSource)) return null
  if (!ARCHIVE_STATUSES.has(value.status as ArchiveStatus)) return null
  if (!ARCHIVE_FORMATS.has(value.format as ArchiveFormat)) return null
  if (typeof value.createdAt !== 'number' || !Number.isFinite(value.createdAt)) return null
  const updatedAt = typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt) ? value.updatedAt : value.createdAt
  const text = typeof value.text === 'string' ? value.text : ''
  const textLength = typeof value.textLength === 'number' && Number.isFinite(value.textLength) && value.textLength >= 0
    ? Math.trunc(value.textLength)
    : Array.from(text).length
  const bytes = typeof value.bytes === 'number' && Number.isFinite(value.bytes) && value.bytes >= 0 ? Math.trunc(value.bytes) : 0
  return {
    version: 1,
    id: value.id,
    ...(typeof value.replyId === 'string' && value.replyId.trim() ? { replyId: value.replyId } : {}),
    ...(typeof value.sessionId === 'string' && value.sessionId.trim() ? { sessionId: value.sessionId } : {}),
    ...(typeof value.messageId === 'string' && value.messageId.trim() ? { messageId: value.messageId } : {}),
    source: value.source as ArchiveSource,
    status: value.status as ArchiveStatus,
    createdAt: value.createdAt,
    updatedAt,
    text,
    textLength,
    format: value.format as ArchiveFormat,
    bytes,
    ...(typeof value.audioSha256 === 'string' ? { audioSha256: value.audioSha256 } : {}),
    ...(typeof value.durationMs === 'number' && Number.isFinite(value.durationMs) && value.durationMs >= 0 ? { durationMs: Math.round(value.durationMs) } : {}),
    voiceRateApplied: value.voiceRateApplied === true,
    ...(typeof value.configFingerprint === 'string' && value.configFingerprint ? { configFingerprint: value.configFingerprint } : {}),
    ...(typeof value.configLabel === 'string' && value.configLabel ? { configLabel: value.configLabel } : {}),
    ...(typeof value.partCount === 'number' && Number.isSafeInteger(value.partCount) && value.partCount >= 0 ? { partCount: value.partCount } : {}),
    ...(typeof value.engine === 'string' && value.engine ? { engine: value.engine } : {}),
  }
}

export function createArchiveRecord(input: ArchiveUpsertInput, now: number): ArchiveRecord {
  if (!ARCHIVE_SOURCES.has(input.source)) {
    throw new TtsProviderError('invalid-archive-source', 'Invalid archive source.', 400)
  }
  const format: ArchiveFormat = input.format ?? 'wav'
  if (!ARCHIVE_FORMATS.has(format)) {
    throw new TtsProviderError('invalid-archive-format', 'Invalid archive format.', 400)
  }
  const status: ArchiveStatus = input.status ?? 'recording'
  if (!ARCHIVE_STATUSES.has(status)) {
    throw new TtsProviderError('invalid-archive-status', 'Invalid archive status.', 400)
  }
  const replyId = optionalString(input.replyId, MAX_ID_LENGTH)
  const id = assertArchiveId(input.id ?? replyId ?? randomUUID())
  const createdAt = typeof input.createdAt === 'number' && Number.isFinite(input.createdAt) && input.createdAt > 0
    ? input.createdAt
    : now
  const { text, textLength } = normalizeText(typeof input.text === 'string' ? input.text : '')
  const sessionId = optionalString(input.sessionId, 256)
  const messageId = optionalString(input.messageId, 256)
  const configFingerprint = optionalString(input.configFingerprint, 1024)
  const configLabel = optionalString(input.configLabel, 256)
  const engine = optionalString(input.engine, 128)
  return {
    version: 1,
    id,
    ...(replyId !== undefined ? { replyId } : {}),
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(messageId !== undefined ? { messageId } : {}),
    source: input.source,
    status,
    createdAt,
    updatedAt: now,
    text,
    textLength,
    format,
    bytes: 0,
    voiceRateApplied: input.voiceRateApplied === true,
    ...(configFingerprint !== undefined ? { configFingerprint } : {}),
    ...(configLabel !== undefined ? { configLabel } : {}),
    ...(typeof input.partCount === 'number' && Number.isSafeInteger(input.partCount) && input.partCount >= 0 ? { partCount: input.partCount } : {}),
    ...(engine !== undefined ? { engine } : {}),
  }
}
