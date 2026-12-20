import { createHash, randomUUID } from 'node:crypto'
import { readFile as readFileCallback } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { mkdir, open, readdir, readFile, rm, stat, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import {
  ARCHIVE_MAX_BYTES,
  ARCHIVE_MAX_ENTRIES,
  ARCHIVE_MAX_ENTRY_BYTES,
  ARCHIVE_MAX_TEXT_LENGTH,
  ARCHIVE_MIN_FREE_DISK_BYTES,
  ARCHIVE_RECORDING_TIMEOUT_MS,
} from '../constants.js'
import type { ArchiveFormat, ArchiveListResponse, ArchiveRecord, ArchiveSource, ArchiveStatus, ArchiveStats } from '../types/archive.js'
import { inspectWav } from '../utils/wav-mono.js'
import { renameWithRetry } from './atomic-json.js'
import { hasMp3Header, hasWavHeader } from './audio-format.js'
import { TtsProviderError } from './provider-error.js'
import { prepareSpeechData, SPEECH_DATA_ROOT } from './speech-data.js'
import { stitchWavSegments, wavHeader } from './wav-stitcher.js'

export const ARCHIVE_DATA_ROOT = join(SPEECH_DATA_ROOT, 'archive')

const ARCHIVE_SOURCES = new Set<ArchiveSource>(['conversation', 'preview', 'service'])
const ARCHIVE_STATUSES = new Set<ArchiveStatus>(['recording', 'complete', 'partial', 'failed'])
const ARCHIVE_FORMATS = new Set<ArchiveFormat>(['wav', 'mp3'])
// Hundreds of tiny JSON reads share the host's file pool. Avoid a FileHandle
// wrapper per sidecar and cap open descriptors while a cold list is loading.
const readMetadata = promisify(readFileCallback)
const METADATA_CONCURRENCY = 64
const MAX_ID_LENGTH = 512
const MAX_PART_SEQ = 10000
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/u
const PART_FILE_RE = /^(\d+)\.wav$/u
const WAV_HEADER_PROBE_BYTES = 4096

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

interface ParsedWavLayout {
  audioFormat: number
  channels: number
  sampleRate: number
  bytesPerSample: number
  dataChunks: Array<{ offset: number; length: number }>
  totalDataBytes: number
}

interface ArchiveSnapshot {
  entries: ArchiveRecord[]
  byId: Map<string, ArchiveRecord>
  dirMtimeMs: number
}

function compareArchiveEntries(a: ArchiveRecord, b: ArchiveRecord): number {
  return b.createdAt - a.createdAt || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)
}

function notFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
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

function assertPartSeq(seq: number): number {
  if (!Number.isSafeInteger(seq) || seq < 0 || seq > MAX_PART_SEQ) {
    throw new TtsProviderError('invalid-archive-part', 'Invalid archive part sequence.', 400)
  }
  return seq
}

function normalizeText(value: string): { text: string; textLength: number } {
  const truncated = value.length > ARCHIVE_MAX_TEXT_LENGTH ? value.slice(0, ARCHIVE_MAX_TEXT_LENGTH) : value
  return { text: truncated, textLength: Array.from(truncated).length }
}

function optionalString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed.slice(0, maxLength) : undefined
}

function parseArchiveRecord(raw: unknown): ArchiveRecord | null {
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
    ...(typeof value.durationMs === 'number' && Number.isFinite(value.durationMs) && value.durationMs >= 0 ? { durationMs: Math.round(value.durationMs) } : {}),
    voiceRateApplied: value.voiceRateApplied === true,
    ...(typeof value.configFingerprint === 'string' && value.configFingerprint ? { configFingerprint: value.configFingerprint } : {}),
    ...(typeof value.configLabel === 'string' && value.configLabel ? { configLabel: value.configLabel } : {}),
    ...(typeof value.partCount === 'number' && Number.isSafeInteger(value.partCount) && value.partCount >= 0 ? { partCount: value.partCount } : {}),
    ...(typeof value.engine === 'string' && value.engine ? { engine: value.engine } : {}),
  }
}

async function defaultFreeDiskBytes(directory: string): Promise<number> {
  try {
    const info = await statfs(directory)
    return Number(info.bavail) * Number(info.bsize)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code
    if (code === 'ENOSYS' || code === 'ENOTSUP') return Number.POSITIVE_INFINITY
    throw error
  }
}

async function inspectWavFileLayout(filePath: string): Promise<ParsedWavLayout> {
  const handle = await open(filePath, 'r')
  try {
    const fileSize = (await handle.stat()).size
    if (fileSize < 44) throw new TtsProviderError('invalid-audio-format', 'Truncated WAV file.', 400)
    const riff = Buffer.allocUnsafe(12)
    await handle.read(riff, 0, 12, 0)
    if (riff.toString('ascii', 0, 4) !== 'RIFF' || riff.toString('ascii', 8, 12) !== 'WAVE') {
      throw new TtsProviderError('invalid-audio-format', 'Expected a RIFF WAVE file.', 400)
    }
    let audioFormat = 0
    let channels = 0
    let sampleRate = 0
    let bitsPerSample = 0
    const dataChunks: Array<{ offset: number; length: number }> = []
    let offset = 12
    const chunkHeader = Buffer.allocUnsafe(8)
    while (offset + 8 <= fileSize) {
      const { bytesRead } = await handle.read(chunkHeader, 0, 8, offset)
      if (bytesRead < 8) break
      const chunkId = chunkHeader.toString('ascii', 0, 4)
      const chunkSize = chunkHeader.readUInt32LE(4)
      const bodyStart = offset + 8
      const bodyEnd = bodyStart + chunkSize
      if (bodyEnd > fileSize) throw new TtsProviderError('invalid-audio-format', 'Truncated WAV chunk.', 400)
      if (chunkId === 'fmt ') {
        if (chunkSize < 16) throw new TtsProviderError('invalid-audio-format', 'Truncated WAV fmt chunk.', 400)
        const fmtLen = Math.min(chunkSize, 40)
        const fmt = Buffer.allocUnsafe(fmtLen)
        await handle.read(fmt, 0, fmtLen, bodyStart)
        const rawFormat = fmt.readUInt16LE(0)
        channels = fmt.readUInt16LE(2)
        sampleRate = fmt.readUInt32LE(4)
        bitsPerSample = fmt.readUInt16LE(14)
        audioFormat = rawFormat === 0xfffe && fmtLen >= 26 ? fmt.readUInt16LE(24) : rawFormat
      } else if (chunkId === 'data' && chunkSize > 0) {
        dataChunks.push({ offset: bodyStart, length: chunkSize })
      }
      offset = bodyEnd + (chunkSize % 2)
    }
    const bytesPerSample = bitsPerSample / 8
    const totalDataBytes = dataChunks.reduce((sum, item) => sum + item.length, 0)
    const frameBytes = bytesPerSample * channels
    if (
      (audioFormat !== 1 && audioFormat !== 3)
      || channels < 1 || channels > 8
      || sampleRate < 4000 || sampleRate > 192000
      || ![1, 2, 3, 4].includes(bytesPerSample)
      || (audioFormat === 3 && bytesPerSample !== 4)
      || frameBytes <= 0
      || totalDataBytes <= 0
      || totalDataBytes % frameBytes !== 0
    ) {
      throw new TtsProviderError('invalid-audio-format', 'Unsupported WAV parameters.', 400)
    }
    return { audioFormat, channels, sampleRate, bytesPerSample, dataChunks, totalDataBytes }
  } finally {
    await handle.close()
  }
}

async function copyFileSlice(src: FileHandle, dest: FileHandle, offset: number, length: number): Promise<void> {
  const chunkSize = Math.min(length, 256 * 1024)
  const buffer = Buffer.allocUnsafe(chunkSize)
  let remaining = length
  let position = offset
  while (remaining > 0) {
    const toRead = Math.min(remaining, buffer.length)
    const { bytesRead } = await src.read(buffer, 0, toRead, position)
    if (bytesRead <= 0) throw new TtsProviderError('invalid-audio-format', 'Unexpected EOF while stitching WAV.', 500)
    await dest.write(buffer, 0, bytesRead)
    position += bytesRead
    remaining -= bytesRead
  }
}

function estimateWavDurationMsFromHead(head: Buffer): number | undefined {
  if (!hasWavHeader(head) || head.length < 44) return undefined
  let audioFormat = 0
  let channels = 0
  let sampleRate = 0
  let bitsPerSample = 0
  let totalDataBytes = 0
  let offset = 12
  while (offset + 8 <= head.length) {
    const chunkId = head.toString('ascii', offset, offset + 4)
    const chunkSize = head.readUInt32LE(offset + 4)
    const bodyStart = offset + 8
    if (chunkId === 'fmt ' && bodyStart + 16 <= head.length) {
      const rawFormat = head.readUInt16LE(bodyStart)
      channels = head.readUInt16LE(bodyStart + 2)
      sampleRate = head.readUInt32LE(bodyStart + 4)
      bitsPerSample = head.readUInt16LE(bodyStart + 14)
      audioFormat = rawFormat === 0xfffe && bodyStart + 26 <= head.length ? head.readUInt16LE(bodyStart + 24) : rawFormat
    } else if (chunkId === 'data') {
      totalDataBytes += chunkSize
      break
    }
    offset = bodyStart + chunkSize + (chunkSize % 2)
  }
  const bytesPerSample = bitsPerSample / 8
  const frameBytes = bytesPerSample * channels
  if ((audioFormat !== 1 && audioFormat !== 3) || sampleRate <= 0 || frameBytes <= 0 || totalDataBytes <= 0) return undefined
  return Math.round((totalDataBytes / frameBytes / sampleRate) * 1000)
}

export class ArchiveDiskStore {
  readonly root: string
  readonly maxEntries: number
  readonly maxBytes: number
  readonly maxEntryBytes: number
  readonly minFreeDiskBytes: number
  private readonly recordingTimeoutMs: number
  private readonly now: () => number
  private readonly getFreeDiskBytes: (directory: string) => Promise<number>
  private readonly logger: ArchiveStoreLogger | undefined
  private snapshot: ArchiveSnapshot | null = null
  private lastTmpCleanupAt = 0

  constructor(options: ArchiveDiskStoreOptions = {}) {
    this.root = options.root ?? ARCHIVE_DATA_ROOT
    this.maxEntries = options.maxEntries ?? ARCHIVE_MAX_ENTRIES
    this.maxBytes = options.maxBytes ?? ARCHIVE_MAX_BYTES
    this.maxEntryBytes = options.maxEntryBytes ?? ARCHIVE_MAX_ENTRY_BYTES
    this.minFreeDiskBytes = options.minFreeDiskBytes ?? ARCHIVE_MIN_FREE_DISK_BYTES
    this.recordingTimeoutMs = options.recordingTimeoutMs ?? ARCHIVE_RECORDING_TIMEOUT_MS
    this.now = options.now ?? (() => Date.now())
    this.getFreeDiskBytes = options.freeDiskBytes ?? defaultFreeDiskBytes
    this.logger = options.logger
  }

  get entriesDir(): string { return join(this.root, 'entries') }
  get partsDir(): string { return join(this.root, 'parts') }
  get tmpDir(): string { return join(this.root, 'tmp') }

  private sidecarPath(hash: string): string { return join(this.entriesDir, `${hash}.json`) }
  private audioPath(hash: string, format: ArchiveFormat): string { return join(this.entriesDir, `${hash}.${format}`) }
  private entryPartsDir(hash: string): string { return join(this.partsDir, hash) }

  private async entriesDirMtimeMs(): Promise<number> {
    try {
      return (await stat(this.entriesDir)).mtimeMs
    } catch (error) {
      if (notFound(error)) return -1
      throw error
    }
  }

  private async patchSnapshot(updated?: ArchiveRecord, removedIds?: readonly string[]): Promise<void> {
    const snapshot = this.snapshot
    if (snapshot === null) return
    if (removedIds !== undefined) for (const id of removedIds) snapshot.byId.delete(id)
    if (updated !== undefined) snapshot.byId.set(updated.id, updated)
    snapshot.entries = [...snapshot.byId.values()].sort(compareArchiveEntries)
    snapshot.dirMtimeMs = await this.entriesDirMtimeMs()
  }

  private async ensureDirectories(): Promise<void> {
    await prepareSpeechData(this.root)
    await Promise.all([
      mkdir(this.entriesDir, { recursive: true }),
      mkdir(this.tmpDir, { recursive: true }),
    ])
  }

  private async assertDiskSpace(extraBytes = 0): Promise<void> {
    if (this.minFreeDiskBytes <= 0) return
    await mkdir(this.root, { recursive: true })
    const available = await this.getFreeDiskBytes(this.root)
    if (Number.isFinite(available) && available - extraBytes < this.minFreeDiskBytes) {
      throw new TtsProviderError('archive-disk-low', 'Insufficient free disk space for archive storage.', 507)
    }
  }

  private async writeSidecar(hash: string, record: ArchiveRecord): Promise<void> {
    await this.ensureDirectories()
    const tempPath = join(this.tmpDir, `${hash}.${randomUUID()}.json.tmp`)
    const handle = await open(tempPath, 'wx', 0o600)
    try {
      await handle.writeFile(JSON.stringify(record), 'utf8')
    } finally {
      await handle.close()
    }
    try {
      await renameWithRetry(tempPath, this.sidecarPath(hash))
    } finally {
      await rm(tempPath, { force: true })
    }
  }

  private async readSidecarByHash(hash: string): Promise<ArchiveRecord | null> {
    let raw: string
    try {
      raw = await readMetadata(this.sidecarPath(hash), 'utf8')
    } catch (error) {
      if (notFound(error)) return null
      throw error
    }
    try {
      const parsed = parseArchiveRecord(JSON.parse(raw))
      if (!parsed) this.logger?.warn('xiaomi-mimo-tts: corrupt archive metadata %s.json', hash)
      return parsed
    } catch {
      this.logger?.warn('xiaomi-mimo-tts: invalid archive metadata JSON %s.json', hash)
      return null
    }
  }

  private async statAudio(hash: string, format: ArchiveFormat): Promise<number | null> {
    try {
      const info = await stat(this.audioPath(hash, format))
      return info.isFile() && info.size > 0 ? info.size : null
    } catch (error) {
      if (notFound(error)) return null
      throw error
    }
  }

  private async statAnyAudio(hash: string): Promise<{ format: ArchiveFormat; bytes: number } | null> {
    for (const format of ['wav', 'mp3'] as const) {
      const bytes = await this.statAudio(hash, format)
      if (bytes !== null) return { format, bytes }
    }
    return null
  }

  private async healAndVerify(hash: string, record: ArchiveRecord, presentFiles?: ReadonlySet<string>): Promise<ArchiveRecord> {
    let current = record
    if (current.status === 'recording' && this.now() - current.updatedAt > this.recordingTimeoutMs) {
      const previous = await this.statAnyAudio(hash)
      current = previous === null
        ? { ...current, status: 'partial', bytes: 0, updatedAt: this.now() }
        : { ...current, status: 'complete', format: previous.format, bytes: previous.bytes, updatedAt: this.now() }
      await this.writeSidecar(hash, current).catch(() => {})
      await rm(this.entryPartsDir(hash), { recursive: true, force: true }).catch(() => {})
    }
    if (current.status === 'recording') return current
    if (presentFiles !== undefined) {
      const hasFile = presentFiles.has(`${hash}.${current.format}`)
      if (!hasFile) {
        return current.status === 'failed'
          ? { ...current, bytes: 0 }
          : { ...current, status: 'partial', bytes: 0 }
      }
      if (current.bytes > 0) return current
    }
    const actualBytes = await this.statAudio(hash, current.format)
    if (actualBytes === null) {
      return current.status === 'failed'
        ? { ...current, bytes: 0 }
        : { ...current, status: 'partial', bytes: 0 }
    }
    return actualBytes === current.bytes ? current : { ...current, bytes: actualBytes }
  }

  private async cleanupStaleTmp(): Promise<void> {
    const entries = await readdir(this.tmpDir, { withFileTypes: true }).catch(error => {
      if (notFound(error)) return []
      throw error
    })
    const cutoff = this.now() - this.recordingTimeoutMs
    await Promise.all(entries.filter(item => item.isFile()).map(async item => {
      const full = join(this.tmpDir, item.name)
      try {
        const info = await stat(full)
        if (info.mtimeMs < cutoff) await rm(full, { force: true })
      } catch {
        // Ignore racing cleanup on transient temp files.
      }
    }))
  }

  async upsertEntry(input: ArchiveUpsertInput): Promise<ArchiveRecord> {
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
    const hash = hashArchiveId(id)
    await this.ensureDirectories()
    await this.assertDiskSpace()

    if (status === 'recording') {
      await rm(this.entryPartsDir(hash), { recursive: true, force: true })
    }

    const now = this.now()
    const createdAt = typeof input.createdAt === 'number' && Number.isFinite(input.createdAt) && input.createdAt > 0
      ? input.createdAt
      : now
    const { text, textLength } = normalizeText(typeof input.text === 'string' ? input.text : '')
    const sessionId = optionalString(input.sessionId, 256)
    const messageId = optionalString(input.messageId, 256)
    const configFingerprint = optionalString(input.configFingerprint, 1024)
    const configLabel = optionalString(input.configLabel, 256)
    const engine = optionalString(input.engine, 128)
    const record: ArchiveRecord = {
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
    await this.writeSidecar(hash, record)
    if (status === 'partial' || status === 'failed') {
      await Promise.all([
        rm(this.audioPath(hash, 'wav'), { force: true }),
        rm(this.audioPath(hash, 'mp3'), { force: true }),
        rm(this.entryPartsDir(hash), { recursive: true, force: true }),
      ])
      await this.patchSnapshot(record)
      await this.enforceQuota()
    } else {
      await this.patchSnapshot(record)
    }
    return record
  }

  private async streamToTemp(
    hash: string,
    ext: string,
    source: AsyncIterable<Uint8Array | Buffer> | Uint8Array,
    limit: number,
    declaredLength?: number,
  ): Promise<{ tempPath: string; bytes: number; head: Buffer }> {
    if (declaredLength !== undefined && (!Number.isSafeInteger(declaredLength) || declaredLength < 0 || declaredLength > limit)) {
      throw new TtsProviderError('archive-entry-too-large', 'Archive audio exceeds size limit.', 413)
    }
    await this.ensureDirectories()
    await this.assertDiskSpace(declaredLength ?? 0)
    const tempPath = join(this.tmpDir, `${hash}.${randomUUID()}.${ext}.tmp`)
    const handle = await open(tempPath, 'wx', 0o600)
    let bytes = 0
    const headParts: Buffer[] = []
    let headBytes = 0
    let committed = false
    try {
      if (source instanceof Uint8Array) {
        if (source.byteLength > limit) {
          throw new TtsProviderError('archive-entry-too-large', 'Archive audio exceeds size limit.', 413)
        }
        const buf = Buffer.isBuffer(source) ? source : Buffer.from(source.buffer, source.byteOffset, source.byteLength)
        if (buf.length > 0) {
          await handle.writeFile(buf)
          bytes = buf.length
          headParts.push(buf.subarray(0, Math.min(buf.length, WAV_HEADER_PROBE_BYTES)))
        }
      } else {
        for await (const rawChunk of source) {
          const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk)
          if (chunk.length === 0) continue
          bytes += chunk.length
          if (bytes > limit) {
            throw new TtsProviderError('archive-entry-too-large', 'Archive audio exceeds size limit.', 413)
          }
          if (headBytes < WAV_HEADER_PROBE_BYTES) {
            const slice = chunk.subarray(0, WAV_HEADER_PROBE_BYTES - headBytes)
            headParts.push(Buffer.from(slice))
            headBytes += slice.length
          }
          await handle.write(chunk, 0, chunk.length)
        }
      }
      committed = true
      return { tempPath, bytes, head: Buffer.concat(headParts) }
    } finally {
      await handle.close()
      if (!committed) await rm(tempPath, { force: true })
    }
  }

  async putAudio(
    rawId: string,
    format: ArchiveFormat,
    source: AsyncIterable<Uint8Array | Buffer> | Uint8Array,
    options: { status?: 'complete' | 'partial'; declaredLength?: number } = {},
  ): Promise<ArchiveRecord> {
    if (!ARCHIVE_FORMATS.has(format)) {
      throw new TtsProviderError('invalid-archive-format', 'Unsupported archive audio format.', 415)
    }
    const id = assertArchiveId(rawId)
    const hash = hashArchiveId(id)
    const existing = await this.readSidecarByHash(hash)
    if (!existing) throw new TtsProviderError('archive-entry-not-found', 'Archive entry not found.', 404)

    let staged: { tempPath: string; bytes: number; head: Buffer }
    try {
      staged = await this.streamToTemp(hash, format, source, this.maxEntryBytes, options.declaredLength)
    } catch (error) {
      if (error instanceof TtsProviderError && error.code === 'archive-entry-too-large') {
        const previous = await this.statAnyAudio(hash)
        if (previous !== null) {
          const restored: ArchiveRecord = { ...existing, status: 'complete', format: previous.format, bytes: previous.bytes, updatedAt: this.now() }
          await this.writeSidecar(hash, restored)
          await this.patchSnapshot(restored)
          await this.enforceQuota()
        } else {
          const partial: ArchiveRecord = { ...existing, status: 'partial', bytes: 0, updatedAt: this.now() }
          await Promise.all([
            rm(this.audioPath(hash, 'wav'), { force: true }),
            rm(this.audioPath(hash, 'mp3'), { force: true }),
            rm(this.entryPartsDir(hash), { recursive: true, force: true }),
          ])
          await this.writeSidecar(hash, partial)
          await this.patchSnapshot(partial)
          await this.enforceQuota()
        }
      }
      throw error
    }

    try {
      if (staged.bytes === 0) {
        throw new TtsProviderError('archive-empty-audio', 'Archive audio is empty.', 400)
      }
      if (format === 'wav' && !hasWavHeader(staged.head)) {
        throw new TtsProviderError('invalid-audio-format', 'Expected a RIFF WAVE audio body.', 400)
      }
      if (format === 'mp3' && !hasMp3Header(staged.head)) {
        throw new TtsProviderError('invalid-audio-format', 'Expected an MP3 audio body.', 400)
      }
      await this.assertDiskSpace()
      const target = this.audioPath(hash, format)
      await renameWithRetry(staged.tempPath, target)
      const otherFormat: ArchiveFormat = format === 'wav' ? 'mp3' : 'wav'
      await Promise.all([
        rm(this.audioPath(hash, otherFormat), { force: true }),
        rm(this.entryPartsDir(hash), { recursive: true, force: true }),
      ])
      const durationMs = format === 'wav' ? estimateWavDurationMsFromHead(staged.head) : existing.durationMs
      const updated: ArchiveRecord = {
        ...existing,
        status: options.status ?? 'complete',
        format,
        bytes: staged.bytes,
        ...(durationMs !== undefined ? { durationMs } : {}),
        updatedAt: this.now(),
      }
      await this.writeSidecar(hash, updated)
      await this.patchSnapshot(updated)
      await this.enforceQuota()
      return updated
    } catch (error) {
      await rm(staged.tempPath, { force: true })
      throw error
    }
  }

  async putPart(
    rawId: string,
    rawSeq: number,
    source: AsyncIterable<Uint8Array | Buffer> | Uint8Array,
    declaredLength?: number,
  ): Promise<{ id: string; seq: number; bytes: number }> {
    const id = assertArchiveId(rawId)
    const seq = assertPartSeq(rawSeq)
    const hash = hashArchiveId(id)
    const existing = await this.readSidecarByHash(hash)
    if (!existing) throw new TtsProviderError('archive-entry-not-found', 'Archive entry not found.', 404)

    const staged = await this.streamToTemp(hash, `part-${seq}.wav`, source, this.maxEntryBytes, declaredLength)
    try {
      if (staged.bytes === 0) {
        throw new TtsProviderError('archive-empty-audio', 'Archive part is empty.', 400)
      }
      if (!hasWavHeader(staged.head)) {
        throw new TtsProviderError('invalid-audio-format', 'Archive part must be a WAV audio segment.', 400)
      }
      const partDir = this.entryPartsDir(hash)
      await mkdir(partDir, { recursive: true })
      await renameWithRetry(staged.tempPath, join(partDir, `${seq}.wav`))
      const touched: ArchiveRecord = { ...existing, updatedAt: this.now() }
      await this.writeSidecar(hash, touched)
      await this.patchSnapshot(touched)
      return { id, seq, bytes: staged.bytes }
    } catch (error) {
      await rm(staged.tempPath, { force: true })
      throw error
    }
  }

  async finalizeEntry(rawId: string, options: ArchiveFinalizeOptions = {}): Promise<ArchiveFinalizeResult> {
    const id = assertArchiveId(rawId)
    const hash = hashArchiveId(id)
    const existing = await this.readSidecarByHash(hash)
    if (!existing) throw new TtsProviderError('archive-entry-not-found', 'Archive entry not found.', 404)
    await this.ensureDirectories()

    const desiredStatus: 'complete' | 'partial' | 'failed' = options.status ?? 'complete'
    const textPatch = typeof options.text === 'string' ? normalizeText(options.text) : null
    const partDir = this.entryPartsDir(hash)
    const partNames = await readdir(partDir).catch(error => {
      if (notFound(error)) return []
      throw error
    })
    const orderedParts = partNames
      .map(name => {
        const match = PART_FILE_RE.exec(name)
        return match ? { seq: Number(match[1]), path: join(partDir, name) } : null
      })
      .filter((item): item is { seq: number; path: string } => item !== null)
      .sort((a, b) => a.seq - b.seq)

    if (orderedParts.length === 0) {
      const existingBytes = await this.statAudio(hash, existing.format)
      const status: ArchiveStatus = existingBytes !== null ? desiredStatus : desiredStatus === 'failed' ? 'failed' : 'partial'
      const updated: ArchiveRecord = {
        ...existing,
        ...(textPatch ?? {}),
        status,
        bytes: existingBytes ?? 0,
        updatedAt: this.now(),
      }
      await rm(partDir, { recursive: true, force: true })
      await this.writeSidecar(hash, updated)
      await this.patchSnapshot(updated)
      await this.enforceQuota()
      return { entry: updated, skipped: false }
    }

    const layouts = await Promise.all(orderedParts.map(part => inspectWavFileLayout(part.path)))
    const first = layouts[0]!
    const canFastConcat = layouts.every(
      layout => layout.audioFormat === 1 && layout.channels === 1 && layout.bytesPerSample === 2 && layout.sampleRate === first.sampleRate,
    )

    let bytes = 0
    let durationMs = 0
    let skipped = false

    if (canFastConcat) {
      const totalDataBytes = layouts.reduce((sum, layout) => sum + layout.totalDataBytes, 0)
      const totalWavBytes = 44 + totalDataBytes
      if (totalWavBytes > this.maxEntryBytes) {
        skipped = true
      } else {
        await this.assertDiskSpace(totalWavBytes)
        const tempPath = join(this.tmpDir, `${hash}.${randomUUID()}.wav.tmp`)
        const dest = await open(tempPath, 'wx', 0o600)
        let committed = false
        try {
          await dest.write(wavHeader(totalDataBytes, first.sampleRate))
          for (let index = 0; index < orderedParts.length; index += 1) {
            const src = await open(orderedParts[index]!.path, 'r')
            try {
              for (const chunk of layouts[index]!.dataChunks) {
                await copyFileSlice(src, dest, chunk.offset, chunk.length)
              }
            } finally {
              await src.close()
            }
          }
          committed = true
        } finally {
          await dest.close()
          if (!committed) await rm(tempPath, { force: true })
        }
        try {
          await renameWithRetry(tempPath, this.audioPath(hash, 'wav'))
        } catch (error) {
          await rm(tempPath, { force: true })
          throw error
        }
        bytes = totalWavBytes
        durationMs = Math.round((totalDataBytes / 2 / first.sampleRate) * 1000)
      }
    } else {
      const totalRawBytes = layouts.reduce((sum, layout) => sum + layout.totalDataBytes, 0)
      if (totalRawBytes > this.maxEntryBytes * 2) {
        skipped = true
      } else {
        const buffers = await Promise.all(orderedParts.map(part => readFile(part.path)))
        for (const wav of buffers) inspectWav(wav)
        const stitched = stitchWavSegments(buffers.map(wav => ({ wav, pauseAfterMs: 0 })))
        if (stitched.wav.length > this.maxEntryBytes) {
          skipped = true
        } else {
          await this.assertDiskSpace(stitched.wav.length)
          const tempPath = join(this.tmpDir, `${hash}.${randomUUID()}.wav.tmp`)
          const dest = await open(tempPath, 'wx', 0o600)
          try {
            await dest.writeFile(stitched.wav)
          } finally {
            await dest.close()
          }
          try {
            await renameWithRetry(tempPath, this.audioPath(hash, 'wav'))
          } finally {
            await rm(tempPath, { force: true })
          }
          bytes = stitched.wav.length
          durationMs = stitched.durationMs
        }
      }
    }

    await rm(partDir, { recursive: true, force: true })
    const previous = skipped ? await this.statAnyAudio(hash) : null
    if (skipped && previous === null) {
      await Promise.all([
        rm(this.audioPath(hash, 'wav'), { force: true }),
        rm(this.audioPath(hash, 'mp3'), { force: true }),
      ])
    } else if (!skipped) {
      await rm(this.audioPath(hash, 'mp3'), { force: true })
    }

    const updated: ArchiveRecord = {
      ...existing,
      ...(textPatch ?? {}),
      status: skipped ? (previous === null ? 'partial' : 'complete') : desiredStatus,
      format: skipped ? (previous?.format ?? existing.format) : 'wav',
      bytes: skipped ? (previous?.bytes ?? 0) : bytes,
      ...(skipped || previous !== null ? {} : { durationMs }),
      partCount: orderedParts.length,
      updatedAt: this.now(),
    }
    await this.writeSidecar(hash, updated)
    await this.patchSnapshot(updated)
    await this.enforceQuota()
    return { entry: updated, skipped }
  }

  private async loadSnapshot(force = false): Promise<ArchiveSnapshot> {
    const dirMtimeMs = await this.entriesDirMtimeMs()
    if (!force && this.snapshot !== null && this.snapshot.dirMtimeMs === dirMtimeMs) {
      await this.healStaleRecordings(this.snapshot)
      return this.snapshot
    }

    if (this.now() - this.lastTmpCleanupAt >= this.recordingTimeoutMs) {
      this.lastTmpCleanupAt = this.now()
      void this.cleanupStaleTmp().catch(() => {})
    }
    const files = await readdir(this.entriesDir, { withFileTypes: true }).catch(error => {
      if (notFound(error)) return []
      throw error
    })
    const presentFiles = new Set<string>()
    const jsonHashes: string[] = []
    for (const item of files) {
      if (!item.isFile()) continue
      presentFiles.add(item.name)
      if (item.name.endsWith('.json')) jsonHashes.push(item.name.slice(0, -5))
    }
    const readEntry = async (hash: string): Promise<ArchiveRecord | null> => {
      const record = await this.readSidecarByHash(hash)
      if (!record) return null
      if (record.status !== 'recording') {
        if (!presentFiles.has(`${hash}.${record.format}`)) {
          return record.status === 'failed' ? { ...record, bytes: 0 } : { ...record, status: 'partial' as const, bytes: 0 }
        }
        if (record.bytes > 0) return record
      }
      return this.healAndVerify(hash, record, presentFiles)
    }
    const entries: ArchiveRecord[] = []
    const pending = jsonHashes.values()
    const worker = async () => {
      for (const hash of pending) {
        const entry = await readEntry(hash)
        if (entry) entries.push(entry)
      }
    }
    await Promise.all(Array.from({ length: Math.min(jsonHashes.length, METADATA_CONCURRENCY) }, worker))
    entries.sort(compareArchiveEntries)
    this.snapshot = { entries, byId: new Map(entries.map(entry => [entry.id, entry])), dirMtimeMs }
    return this.snapshot
  }

  private async healStaleRecordings(snapshot: ArchiveSnapshot): Promise<void> {
    const stale = snapshot.entries.filter(entry => entry.status === 'recording' && this.now() - entry.updatedAt > this.recordingTimeoutMs)
    if (stale.length === 0) return
    let changed = false
    for (const entry of stale) {
      const healed = await this.healAndVerify(hashArchiveId(entry.id), entry)
      if (healed !== entry) {
        snapshot.byId.set(healed.id, healed)
        changed = true
      }
    }
    if (!changed) return
    snapshot.entries = [...snapshot.byId.values()].sort(compareArchiveEntries)
    snapshot.dirMtimeMs = await this.entriesDirMtimeMs()
  }

  async list(options: { limit?: number; offset?: number } = {}): Promise<ArchiveListResponse> {
    const all = (await this.loadSnapshot(false)).entries
    const offset = options.offset !== undefined && Number.isSafeInteger(options.offset) && options.offset > 0 ? options.offset : 0
    const limit = options.limit !== undefined && Number.isSafeInteger(options.limit) && options.limit >= 0 ? options.limit : all.length
    const totalBytes = all.reduce((sum, item) => sum + item.bytes, 0)
    return {
      entries: all.slice(offset, offset + limit),
      total: all.length,
      bytes: totalBytes,
    }
  }

  async getEntry(rawId: string): Promise<ArchiveRecord | null> {
    const id = assertArchiveId(rawId)
    const hash = hashArchiveId(id)
    const record = await this.readSidecarByHash(hash)
    if (!record) return null
    return this.healAndVerify(hash, record)
  }

  async lookupCompleteReply(rawReplyId: string): Promise<ArchiveRecord | null> {
    const replyId = assertArchiveId(rawReplyId)
    const hash = hashArchiveId(replyId)
    const record = await this.readSidecarByHash(hash)
    if (!record || record.id !== replyId) return null
    const verified = await this.healAndVerify(hash, record)
    if (verified.status !== 'complete' || verified.bytes <= 0) return null
    return verified
  }

  async getAudioFile(rawId: string): Promise<ArchiveAudioFile> {
    const id = assertArchiveId(rawId)
    const hash = hashArchiveId(id)
    const record = await this.readSidecarByHash(hash)
    if (!record) throw new TtsProviderError('archive-audio-not-found', 'Archive entry not found.', 404)
    const actualBytes = await this.statAudio(hash, record.format)
    if (actualBytes === null) {
      throw new TtsProviderError('archive-audio-not-found', 'Archive audio file is missing.', 404)
    }
    return {
      path: this.audioPath(hash, record.format),
      record: { ...record, bytes: actualBytes },
      contentType: record.format === 'mp3' ? 'audio/mpeg' : 'audio/wav',
    }
  }

  async deleteEntry(rawId: string): Promise<boolean> {
    const id = assertArchiveId(rawId)
    const hash = hashArchiveId(id)
    await prepareSpeechData(this.root)
    const existed = (await this.readSidecarByHash(hash)) !== null
    await Promise.all([
      rm(this.sidecarPath(hash), { force: true }),
      rm(this.audioPath(hash, 'wav'), { force: true }),
      rm(this.audioPath(hash, 'mp3'), { force: true }),
      rm(this.entryPartsDir(hash), { recursive: true, force: true }),
    ])
    if (existed) await this.patchSnapshot(undefined, [id])
    return existed
  }

  async clearAll(): Promise<void> {
    await prepareSpeechData(this.root)
    await Promise.all([
      rm(this.entriesDir, { recursive: true, force: true }),
      rm(this.partsDir, { recursive: true, force: true }),
      rm(this.tmpDir, { recursive: true, force: true }),
    ])
    this.snapshot = { entries: [], byId: new Map(), dirMtimeMs: await this.entriesDirMtimeMs() }
  }

  async getStats(): Promise<ArchiveStats> {
    const all = (await this.loadSnapshot(false)).entries
    const bytes = all.reduce((sum, item) => sum + item.bytes, 0)
    return {
      count: all.length,
      bytes,
      directory: this.root,
      maxEntries: this.maxEntries,
      maxBytes: this.maxBytes,
    }
  }

  async enforceQuota(): Promise<number> {
    const all = (await this.loadSnapshot(false)).entries
    let count = all.length
    let totalBytes = all.reduce((sum, item) => sum + item.bytes, 0)
    if (count <= this.maxEntries && totalBytes <= this.maxBytes) return 0

    const evictable = all
      .filter(entry => entry.status !== 'recording')
      .sort((a, b) => a.createdAt - b.createdAt || a.updatedAt - b.updatedAt || a.id.localeCompare(b.id))

    const evictedIds: string[] = []
    for (const entry of evictable) {
      if (count <= this.maxEntries && totalBytes <= this.maxBytes) break
      const hash = hashArchiveId(entry.id)
      await Promise.all([
        rm(this.sidecarPath(hash), { force: true }),
        rm(this.audioPath(hash, 'wav'), { force: true }),
        rm(this.audioPath(hash, 'mp3'), { force: true }),
        rm(this.entryPartsDir(hash), { recursive: true, force: true }),
      ])
      count -= 1
      totalBytes -= entry.bytes
      evictedIds.push(entry.id)
    }
    if (evictedIds.length > 0) await this.patchSnapshot(undefined, evictedIds)
    return evictedIds.length
  }
}
