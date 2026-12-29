import type { ArchiveMetadata } from './archive-metadata.js'
import {
  ARCHIVE_MAX_BYTES,
  ARCHIVE_MAX_ENTRIES,
  ARCHIVE_MAX_ENTRY_BYTES,
  ARCHIVE_MAX_TEXT_LENGTH,
  ARCHIVE_STREAM_MAX_PCM_BYTES,
  TTS_ARCHIVE_ALL_ROUTE,
  TTS_ARCHIVE_AUDIO_ROUTE,
  TTS_ARCHIVE_ENTRY_AUDIO_ROUTE,
  TTS_ARCHIVE_ENTRY_FINALIZE_ROUTE,
  TTS_ARCHIVE_ENTRY_PARTS_ROUTE,
  TTS_ARCHIVE_ENTRY_ROUTE,
  TTS_ARCHIVE_LIST_ROUTE,
  TTS_ARCHIVE_STATS_ROUTE,
  TTS_DESKTOP_WRITE_HEADER,
} from '../../constants.js'
import type { ArchiveFormat, ArchiveListResponse, ArchiveRecord, ArchiveSource, ArchiveStats, ArchiveStatus } from '../../types/archive.js'
import { makeReplyArchiveId } from '../../types/archive.js'
import { decodeWavMono16, resamplePcm16 } from '../../utils/wav-mono.js'
import { hostRoute } from '../host-route.js'
import { isArchiveMigrated, LEGACY_IDB_DATABASE_NAME, LEGACY_IDB_STORE_NAME, type MigrationFlagStorage } from './migration-flag.js'
import type { LegacyIndexedDbDriver, LegacyIndexedDbRecord } from './archive-migration.js'

export const AUDIO_HISTORY_MAX_ENTRIES = ARCHIVE_MAX_ENTRIES
export const AUDIO_HISTORY_MAX_BYTES = ARCHIVE_MAX_BYTES
export const AUDIO_HISTORY_MAX_ENTRY_BYTES = ARCHIVE_MAX_ENTRY_BYTES

const FALLBACK_MAX_ENTRIES = 100
const FALLBACK_MAX_BYTES = 100 * 1024 * 1024
const AUDIO_HISTORY_CHANNEL = 'dsh-xiaomi-mimo-tts:audio-history'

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

export function audioHistoryCapacity(status: AudioHistoryView['status']): { entries: number; bytes: number } {
  return status === 'fallback' || status === 'memory'
    ? { entries: FALLBACK_MAX_ENTRIES, bytes: FALLBACK_MAX_BYTES }
    : { entries: AUDIO_HISTORY_MAX_ENTRIES, bytes: AUDIO_HISTORY_MAX_BYTES }
}

export interface AudioHistoryOptions {
  storage?: AudioHistoryStorage
  remote?: RemoteArchiveClient
  fallbackStorage?: AudioHistoryStorage
  migrationDriver?: LegacyIndexedDbDriver
  migrationFlagStorage?: MigrationFlagStorage | null
  disableMigration?: boolean
}

export function archiveAudioUrl(id: string, version?: number, download = false): string {
  const params = new URLSearchParams({ id })
  if (download) params.set('download', '1')
  else if (version !== undefined) params.set('v', String(version))
  return `${hostRoute(TTS_ARCHIVE_AUDIO_ROUTE)}?${params.toString()}`
}

function recordToEntry(record: ArchiveRecord): AudioHistoryEntry {
  const audioUrl = record.bytes > 0 ? archiveAudioUrl(record.id, record.updatedAt) : undefined
  return {
    id: record.id,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    text: record.text,
    textLength: record.textLength,
    source: record.source,
    status: record.status,
    format: record.format,
    bytes: record.bytes,
    ...(record.durationMs !== undefined ? { durationMs: record.durationMs } : {}),
    ...(record.replyId !== undefined ? { replyId: record.replyId } : {}),
    ...(record.sessionId !== undefined ? { sessionId: record.sessionId } : {}),
    ...(record.messageId !== undefined ? { messageId: record.messageId } : {}),
    voiceRateApplied: record.voiceRateApplied,
    ...(record.configFingerprint !== undefined ? { configFingerprint: record.configFingerprint } : {}),
    ...(record.configLabel !== undefined ? { configLabel: record.configLabel } : {}),
    ...(record.partCount !== undefined ? { partCount: record.partCount } : {}),
    ...(record.engine !== undefined ? { engine: record.engine } : {}),
    ...(audioUrl !== undefined ? { audioUrl } : {}),
    getBlob: async () => {
      if (!audioUrl) throw new Error('archive-audio-unavailable')
      const response = await fetch(audioUrl)
      if (!response.ok) throw new Error(`archive-audio-${response.status}`)
      return response.blob()
    },
  }
}

function legacyToEntry(record: LegacyIndexedDbRecord): AudioHistoryEntry {
  const replyId = record.sessionId && record.messageId ? makeReplyArchiveId(record.sessionId, record.messageId) : undefined
  const text = record.text ?? ''
  return {
    id: record.id,
    createdAt: record.createdAt,
    updatedAt: record.createdAt,
    text,
    textLength: Array.from(text).length,
    source: record.source,
    status: 'complete',
    format: record.format,
    bytes: record.blob.size,
    ...(replyId !== undefined ? { replyId } : {}),
    ...(record.sessionId !== undefined ? { sessionId: record.sessionId } : {}),
    ...(record.messageId !== undefined ? { messageId: record.messageId } : {}),
    ...(record.voiceRateApplied !== undefined ? { voiceRateApplied: record.voiceRateApplied } : {}),
    blob: record.blob,
    getBlob: () => Promise.resolve(record.blob),
  }
}

function normalizeLocalEntry(raw: Partial<AudioHistoryEntry> & { id: string; createdAt: number; text: string; source: ArchiveSource; format: ArchiveFormat }): AudioHistoryEntry {
  const blob = raw.blob
  const bytes = raw.bytes ?? blob?.size ?? 0
  const audioUrl = raw.audioUrl
  return {
    id: raw.id,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt ?? raw.createdAt,
    text: raw.text,
    textLength: raw.textLength ?? Array.from(raw.text).length,
    source: raw.source,
    status: raw.status ?? 'complete',
    format: raw.format,
    bytes,
    ...(raw.durationMs !== undefined ? { durationMs: raw.durationMs } : {}),
    ...(raw.replyId !== undefined ? { replyId: raw.replyId } : {}),
    ...(raw.sessionId !== undefined ? { sessionId: raw.sessionId } : {}),
    ...(raw.messageId !== undefined ? { messageId: raw.messageId } : {}),
    ...(raw.voiceRateApplied !== undefined ? { voiceRateApplied: raw.voiceRateApplied } : {}),
    ...(raw.configFingerprint !== undefined ? { configFingerprint: raw.configFingerprint } : {}),
    ...(raw.configLabel !== undefined ? { configLabel: raw.configLabel } : {}),
    ...(raw.partCount !== undefined ? { partCount: raw.partCount } : {}),
    ...(raw.engine !== undefined ? { engine: raw.engine } : {}),
    ...(audioUrl !== undefined ? { audioUrl } : {}),
    ...(blob !== undefined ? { blob } : {}),
    getBlob: raw.getBlob ?? (async () => {
      if (blob) return blob
      if (audioUrl) {
        const response = await fetch(audioUrl)
        if (!response.ok) throw new Error(`archive-audio-${response.status}`)
        return response.blob()
      }
      throw new Error('archive-audio-unavailable')
    }),
  }
}

class RemoteArchiveUnavailableError extends Error {
  constructor(message = 'archive-remote-unavailable') { super(message) }
}

export class RemoteArchiveClient {
  private readonly writeHeaders = { [TTS_DESKTOP_WRITE_HEADER]: '1' }

  async list(): Promise<ArchiveRecord[]> {
    let response: Response
    try {
      response = await fetch(hostRoute(TTS_ARCHIVE_LIST_ROUTE))
    } catch {
      throw new RemoteArchiveUnavailableError()
    }
    if (response.status === 404 || response.status === 502 || response.status === 503) {
      throw new RemoteArchiveUnavailableError(`archive-list-${response.status}`)
    }
    if (!response.ok) throw new Error(`archive-list-${response.status}`)
    const data = await response.json() as ArchiveListResponse
    return Array.isArray(data.entries) ? data.entries : []
  }

  async lookupReply(replyId: string, signal?: AbortSignal): Promise<ArchiveRecord | null> {
    const url = `${hostRoute(TTS_ARCHIVE_ENTRY_ROUTE)}?replyId=${encodeURIComponent(replyId)}`
    let response: Response
    try {
      response = await fetch(url, signal ? { signal } : undefined)
    } catch (error) {
      if (signal?.aborted) throw error
      throw new RemoteArchiveUnavailableError()
    }
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`archive-entry-${response.status}`)
    return await response.json() as ArchiveRecord
  }

  async upsertEntry(body: Record<string, unknown>): Promise<ArchiveRecord> {
    let response: Response
    try {
      response = await fetch(hostRoute(TTS_ARCHIVE_ENTRY_ROUTE), {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...this.writeHeaders },
        body: JSON.stringify(body),
      })
    } catch {
      throw new RemoteArchiveUnavailableError()
    }
    if (response.status === 404) throw new RemoteArchiveUnavailableError('archive-entry-404')
    if (!response.ok) throw new Error(`archive-upsert-${response.status}`)
    const payload = await response.json() as { entry: ArchiveRecord }
    return payload.entry
  }

  async putAudio(id: string, format: ArchiveFormat, blob: Blob, status: 'complete' | 'partial' = 'complete'): Promise<{ entry: ArchiveRecord | null; skipped: boolean }> {
    const params = new URLSearchParams({ id, status })
    const contentType = format === 'mp3' ? 'audio/mpeg' : 'audio/wav'
    let response: Response
    try {
      response = await fetch(`${hostRoute(TTS_ARCHIVE_ENTRY_AUDIO_ROUTE)}?${params.toString()}`, {
        method: 'PUT',
        headers: { 'content-type': contentType, ...this.writeHeaders },
        body: blob,
      })
    } catch {
      throw new RemoteArchiveUnavailableError()
    }
    if (response.status === 404) throw new RemoteArchiveUnavailableError('archive-audio-404')
    if (response.status === 413) {
      const payload = await response.json().catch(() => ({})) as { entry?: ArchiveRecord }
      return { entry: payload.entry ?? null, skipped: true }
    }
    if (!response.ok) throw new Error(`archive-put-audio-${response.status}`)
    const payload = await response.json() as { entry: ArchiveRecord }
    return { entry: payload.entry, skipped: false }
  }

  async uploadPart(id: string, seq: number, blob: Blob): Promise<boolean> {
    const params = new URLSearchParams({ id, seq: String(seq) })
    const response = await fetch(`${hostRoute(TTS_ARCHIVE_ENTRY_PARTS_ROUTE)}?${params.toString()}`, {
      method: 'POST',
      headers: { 'content-type': 'audio/wav', ...this.writeHeaders },
      body: blob,
    })
    return response.ok
  }

  async finalize(id: string, status: 'complete' | 'partial' | 'failed', text?: string): Promise<{ entry: ArchiveRecord; skipped: boolean }> {
    const params = new URLSearchParams({ id })
    const response = await fetch(`${hostRoute(TTS_ARCHIVE_ENTRY_FINALIZE_ROUTE)}?${params.toString()}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...this.writeHeaders },
      body: JSON.stringify({ status, ...(text !== undefined ? { text } : {}) }),
    })
    if (!response.ok) throw new Error(`archive-finalize-${response.status}`)
    const payload = await response.json() as { entry: ArchiveRecord; skipped?: boolean }
    return { entry: payload.entry, skipped: payload.skipped === true }
  }

  async remove(id: string): Promise<void> {
    const response = await fetch(`${hostRoute(TTS_ARCHIVE_ENTRY_ROUTE)}?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: this.writeHeaders,
    })
    if (!response.ok && response.status !== 404) throw new Error(`archive-delete-${response.status}`)
  }

  async clear(): Promise<void> {
    const response = await fetch(hostRoute(TTS_ARCHIVE_ALL_ROUTE), {
      method: 'DELETE',
      headers: this.writeHeaders,
    })
    if (!response.ok) throw new Error(`archive-clear-${response.status}`)
  }

  async stats(): Promise<ArchiveStats | null> {
    try {
      const response = await fetch(hostRoute(TTS_ARCHIVE_STATS_ROUTE))
      if (!response.ok) return null
      return await response.json() as ArchiveStats
    } catch {
      return null
    }
  }
}

function mergeEntries(primary: readonly AudioHistoryEntry[], extra: readonly AudioHistoryEntry[]): AudioHistoryEntry[] {
  const byId = new Map<string, AudioHistoryEntry>()
  for (const item of extra) byId.set(item.id, item)
  for (const item of primary) byId.set(item.id, item)
  return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt || (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt))
}

function sumBytes(entries: readonly AudioHistoryEntry[]): number {
  return entries.reduce((sum, entry) => sum + entry.bytes, 0)
}

function generateId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

async function mergeWavBlobsLocally(parts: Map<number, Blob>): Promise<Blob | null> {
  const ordered = [...parts.entries()].sort((a, b) => a[0] - b[0]).map(([, blob]) => blob)
  if (ordered.length === 0) return null
  if (ordered.length === 1) return ordered[0]!
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let totalBytes = 0
  for (const blob of ordered) {
    const wav = decodeWavMono16(new Uint8Array(await blob.arrayBuffer()), true)
    const resampled = resamplePcm16(wav.samples, wav.sampleRate, 24000)
    const bytes = new Uint8Array(resampled.buffer, resampled.byteOffset, resampled.byteLength)
    totalBytes += bytes.length
    if (totalBytes > ARCHIVE_STREAM_MAX_PCM_BYTES) return null
    chunks.push(Uint8Array.from(bytes))
  }
  if (totalBytes === 0 || totalBytes % 2 !== 0) return null
  const header = new ArrayBuffer(44)
  const view = new DataView(header)
  const writeTag = (offset: number, value: string): void => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index))
  }
  writeTag(0, 'RIFF')
  view.setUint32(4, 36 + totalBytes, true)
  writeTag(8, 'WAVE')
  writeTag(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 24000, true)
  view.setUint32(28, 48000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeTag(36, 'data')
  view.setUint32(40, totalBytes, true)
  return new Blob([header, ...chunks], { type: 'audio/wav' })
}

function isAudioHistoryStorage(value: AudioHistoryStorage | AudioHistoryOptions | undefined): value is AudioHistoryStorage {
  return value !== undefined && 'load' in value && typeof value.load === 'function'
}

export class AudioHistory {
  private view: AudioHistoryView = { entries: [], status: 'loading', skipped: false, totalBytes: 0 }
  private remoteEntries: AudioHistoryEntry[] = []
  private pendingLegacyEntries: AudioHistoryEntry[] = []
  private readonly listeners = new Set<() => void>()
  private readonly replayStops = new Set<() => void>()
  private chain: Promise<void> = Promise.resolve()
  private readonly pendingFinalizes = new Set<Promise<unknown>>()
  private loadPromise: Promise<void> | null = null
  private migrationPromise: Promise<void> | null = null
  private disposed = false
  private mode: 'remote' | 'fallback' | 'memory' = 'remote'
  private readonly remote: RemoteArchiveClient | null
  private readonly fallback: AudioHistoryStorage
  private readonly customStorage: boolean
  private readonly migrationDriver: LegacyIndexedDbDriver | undefined
  private readonly migrationFlagStorage: MigrationFlagStorage | null | undefined
  private readonly disableMigration: boolean
  private channel: BroadcastChannel | null = null

  constructor(storageOrOptions?: AudioHistoryStorage | AudioHistoryOptions) {
    const options: AudioHistoryOptions = isAudioHistoryStorage(storageOrOptions)
      ? { storage: storageOrOptions }
      : (storageOrOptions ?? {})
    this.customStorage = options.storage !== undefined
    this.remote = this.customStorage ? null : (options.remote ?? new RemoteArchiveClient())
    this.fallback = options.storage ?? options.fallbackStorage ?? new IndexedDbAudioHistoryStorage()
    this.migrationDriver = options.migrationDriver
    this.migrationFlagStorage = options.migrationFlagStorage
    this.disableMigration = options.disableMigration === true
    if (this.customStorage) this.mode = 'fallback'

    if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel(AUDIO_HISTORY_CHANNEL)
        this.channel.onmessage = () => {
          if (!this.disposed && this.loadPromise !== null) void this.reloadFromStorage()
        }
      } catch {
        this.channel = null
      }
    }
    if (this.customStorage) void this.ensureLoaded()
  }

  ensureLoaded(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    if (this.loadPromise === null) {
      const load = this.performInitialLoad()
      this.chain = this.chain.then(() => load)
      this.loadPromise = this.chain
    }
    return this.loadPromise
  }

  private async performInitialLoad(): Promise<void> {
    if (this.disposed) return
    if (this.remote !== null) {
      try {
        const records = await this.remote.list()
        if (this.disposed) return
        this.mode = 'remote'
        this.remoteEntries = records.map(recordToEntry)
        this.publishMerged('ready')
        if (!this.disableMigration) this.startMigration()
        return
      } catch (error) {
        if (!(error instanceof RemoteArchiveUnavailableError)) {
          // Transient host error: fall back cleanly without crashing UI.
        }
      }
    }
    try {
      const entries = (await this.fallback.load()).map(normalizeLocalEntry)
      if (this.disposed) return
      this.mode = 'fallback'
      const retained = retainAudioHistory(entries)
      this.publish({ entries: retained, status: this.customStorage ? 'ready' : 'fallback', skipped: false, totalBytes: sumBytes(retained) })
    } catch {
      if (!this.disposed) {
        this.mode = 'memory'
        this.publish({ entries: [], status: 'memory', skipped: false, totalBytes: 0 })
      }
    }
  }

  startMigration(): void {
    if (this.disposed || this.remote === null || this.mode !== 'remote' || this.migrationPromise !== null) return
    if (isArchiveMigrated(this.migrationFlagStorage) || (!this.migrationDriver && typeof indexedDB === 'undefined')) return
    const remote = this.remote
    this.migrationPromise = import('./archive-migration.js').then(async ({ createBrowserLegacyIndexedDbDriver, runLegacyArchiveMigration }) => {
      if (this.disposed || this.mode !== 'remote') return
      const outcome = await runLegacyArchiveMigration({
        driver: this.migrationDriver ?? createBrowserLegacyIndexedDbDriver(),
        ...(this.migrationFlagStorage !== undefined ? { flagStorage: this.migrationFlagStorage } : {}),
        isDisposed: () => this.disposed || this.mode !== 'remote',
        onPendingChange: remaining => {
          if (this.disposed || this.mode !== 'remote') return
          this.pendingLegacyEntries = remaining.map(legacyToEntry)
          this.publishMerged('ready')
        },
        onEntryMigrated: () => {
          if (!this.disposed && this.mode === 'remote') this.channel?.postMessage('changed')
        },
        upload: async record => {
          if (record.blob.size > AUDIO_HISTORY_MAX_ENTRY_BYTES) return 'skipped'
          await remote.upsertEntry({
            id: record.id,
            ...(record.sessionId !== undefined ? { sessionId: record.sessionId } : {}),
            ...(record.messageId !== undefined ? { messageId: record.messageId } : {}),
            source: record.source,
            status: 'recording',
            createdAt: record.createdAt,
            text: record.text,
            format: record.format,
            voiceRateApplied: record.voiceRateApplied === true,
          })
          const uploaded = await remote.putAudio(record.id, record.format, record.blob, 'complete')
          if (uploaded.entry && !this.disposed && this.mode === 'remote') {
            this.remoteEntries = mergeEntries([recordToEntry(uploaded.entry)], this.remoteEntries)
            this.publishMerged('ready')
          }
          return uploaded.skipped ? 'skipped' : 'migrated'
        },
      })
      if (!this.disposed && outcome.migrated > 0 && this.mode === 'remote') {
        await this.reloadFromStorage()
      }
    }).catch(() => {
      // Migration failures remain in IndexedDB for retry on next startup.
    })
  }

  waitForMigration(): Promise<void> {
    return this.migrationPromise ?? Promise.resolve()
  }

  reload(): Promise<void> {
    return this.reloadFromStorage()
  }

  private reloadFromStorage(): Promise<void> {
    this.chain = this.chain.then(async () => {
      if (this.disposed) return
      if (this.mode === 'remote' && this.remote !== null) {
        try {
          const records = await this.remote.list()
          if (this.disposed) return
          this.remoteEntries = records.map(recordToEntry)
          this.publishMerged('ready')
        } catch {
          // Keep current snapshot if refresh fails.
        }
        return
      }
      if (this.mode === 'fallback') {
        try {
          const entries = retainAudioHistory((await this.fallback.load()).map(normalizeLocalEntry))
          if (!this.disposed) this.publish({ ...this.view, entries, status: this.customStorage ? 'ready' : 'fallback', totalBytes: sumBytes(entries) })
        } catch {
          // Keep current in-memory snapshot if reload fails.
        }
      }
    })
    return this.chain
  }

  getSnapshot = (): AudioHistoryView => this.view

  get storageLocation(): 'temporary' | 'browser' | 'host' {
    if (this.mode === 'memory' || this.customStorage) return 'temporary'
    return this.mode === 'remote' ? 'host' : 'browser'
  }

  getCapacity(): { entries: number; bytes: number } {
    return audioHistoryCapacity(this.mode === 'remote' ? 'ready' : 'fallback')
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  onStopReplay(listener: () => void): () => void {
    this.replayStops.add(listener)
    return () => { this.replayStops.delete(listener) }
  }

  stopReplay(): void {
    for (const stop of this.replayStops) stop()
  }

  private async waitPendingMutations(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError')
    const settle = async (): Promise<void> => {
      await this.chain.catch(() => {})
      while (this.pendingFinalizes.size > 0) {
        await Promise.allSettled([...this.pendingFinalizes])
      }
      await this.chain.catch(() => {})
    }
    if (!signal) {
      await settle()
      return
    }
    await new Promise<void>((resolve, reject) => {
      const onAbort = (): void => { reject(signal.reason ?? new DOMException('Aborted', 'AbortError')) }
      signal.addEventListener('abort', onAbort, { once: true })
      void settle().then(() => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      })
    })
  }

  async lookupReply(sessionId: string, messageId: string, signal?: AbortSignal): Promise<ArchiveReplyHit | null> {
    if (this.disposed || !sessionId || !messageId) return null
    await this.waitPendingMutations(signal)
    if (this.disposed || signal?.aborted) return null
    const replyId = makeReplyArchiveId(sessionId, messageId)
    if (this.remote !== null && this.mode === 'remote') {
      try {
        const record = await this.remote.lookupReply(replyId, signal)
        if (!record || record.status !== 'complete' || record.bytes <= 0) return null
        const entry = recordToEntry(record)
        return entry.audioUrl ? { entry, audioUrl: entry.audioUrl } : null
      } catch (error) {
        if (signal?.aborted) throw error
        if (!(error instanceof RemoteArchiveUnavailableError)) return null
      }
    }
    await this.ensureLoaded()
    if (signal?.aborted || this.disposed) return null
    const found = this.view.entries.find(entry =>
      (entry.replyId === replyId || entry.id === replyId) && entry.status === 'complete' && entry.bytes > 0,
    )
    if (!found) return null
    return { entry: found, ...(found.audioUrl !== undefined ? { audioUrl: found.audioUrl } : {}) }
  }

  add(input: AudioHistoryInput): Promise<void> {
    if (this.disposed) return Promise.resolve()
    const replyId = input.replyId ?? (input.sessionId && input.messageId ? makeReplyArchiveId(input.sessionId, input.messageId) : undefined)
    const id = input.id ?? replyId ?? generateId()
    const text = input.text.slice(0, ARCHIVE_MAX_TEXT_LENGTH)
    const desiredStatus = input.status ?? 'complete'

    if (input.blob && input.blob.size > AUDIO_HISTORY_MAX_ENTRY_BYTES) {
      return this.enqueue(async () => {
        const configLabel = typeof input.configLabel === 'function' ? await input.configLabel() : input.configLabel
        if (this.disposed) return
        if (this.mode === 'remote' && this.remote !== null) {
          try {
            const record = await this.remote.upsertEntry({
              id,
              ...(replyId !== undefined ? { replyId } : {}),
              ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
              ...(input.messageId !== undefined ? { messageId: input.messageId } : {}),
              source: input.source,
              status: 'partial',
              text,
              format: input.format,
              voiceRateApplied: input.voiceRateApplied === true,
              ...(input.configFingerprint !== undefined ? { configFingerprint: input.configFingerprint } : {}),
              ...(configLabel !== undefined ? { configLabel } : {}),
              ...(input.engine !== undefined ? { engine: input.engine } : {}),
            })
            this.remoteEntries = mergeEntries([recordToEntry(record)], this.remoteEntries).slice(0, AUDIO_HISTORY_MAX_ENTRIES)
            this.publishMerged('ready', true)
            this.channel?.postMessage('changed')
            return
          } catch {
            // Fall through to mark skipped locally.
          }
        }
        this.publish({ ...this.view, skipped: true })
      })
    }

    if (!input.blob && desiredStatus === 'complete') return Promise.resolve()
    if (input.blob && input.blob.size === 0 && desiredStatus === 'complete') return Promise.resolve()

    return this.enqueue(async () => {
      const configLabel = typeof input.configLabel === 'function' ? await input.configLabel() : input.configLabel
      if (this.disposed) return
      if (this.mode === 'remote' && this.remote !== null) {
        try {
          const entry = await this.remote.upsertEntry({
            id,
            ...(replyId !== undefined ? { replyId } : {}),
            ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
            ...(input.messageId !== undefined ? { messageId: input.messageId } : {}),
            source: input.source,
            status: input.blob && input.blob.size > 0 ? 'recording' : desiredStatus,
            ...(input.createdAt !== undefined ? { createdAt: input.createdAt } : {}),
            text,
            format: input.format,
            voiceRateApplied: input.voiceRateApplied === true,
            ...(input.configFingerprint !== undefined ? { configFingerprint: input.configFingerprint } : {}),
            ...(configLabel !== undefined ? { configLabel } : {}),
            ...(input.engine !== undefined ? { engine: input.engine } : {}),
          })
          let finalRecord = entry
          let skipped = false
          if (input.blob && input.blob.size > 0) {
            const uploaded = await this.remote.putAudio(entry.id, input.format, input.blob, desiredStatus === 'partial' ? 'partial' : 'complete')
            if (uploaded.entry) finalRecord = uploaded.entry
            skipped = uploaded.skipped
          }
          this.remoteEntries = mergeEntries([recordToEntry(finalRecord)], this.remoteEntries).slice(0, AUDIO_HISTORY_MAX_ENTRIES)
          this.publishMerged('ready', this.view.skipped || skipped)
          this.channel?.postMessage('changed')
          return
        } catch (error) {
          if (error instanceof RemoteArchiveUnavailableError) {
            await this.activateFallback()
          } else {
            return
          }
        }
      }

      if (!input.blob || input.blob.size === 0) return
      if (input.blob.size > FALLBACK_MAX_BYTES) {
        this.publish({ ...this.view, skipped: true })
        return
      }
      const now = Date.now()
      const entry = normalizeLocalEntry({
        id,
        createdAt: input.createdAt ?? now,
        updatedAt: now,
        text: text.slice(0, 500),
        textLength: Array.from(text).length,
        source: input.source,
        status: desiredStatus,
        format: input.format,
        bytes: input.blob.size,
        ...(replyId !== undefined ? { replyId } : {}),
        ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
        ...(input.messageId !== undefined ? { messageId: input.messageId } : {}),
        ...(input.voiceRateApplied !== undefined ? { voiceRateApplied: input.voiceRateApplied } : {}),
        ...(input.configFingerprint !== undefined ? { configFingerprint: input.configFingerprint } : {}),
        ...(configLabel !== undefined ? { configLabel } : {}),
        ...(input.engine !== undefined ? { engine: input.engine } : {}),
        blob: input.blob,
      })
      const nextEntries = retainAudioHistory([entry, ...this.view.entries.filter(item => item.id !== id)])
      await this.commitLocalEntries(nextEntries, false)
    })
  }

  async beginMultipart(init: AudioHistoryMultipartInit): Promise<AudioHistoryMultipartSession | null> {
    if (this.disposed) return null
    await this.ensureLoaded()
    if (this.disposed) return null

    const configLabel = typeof init.configLabel === 'function' ? await init.configLabel() : init.configLabel
    if (this.disposed) return null
    const replyId = init.replyId ?? (init.sessionId && init.messageId ? makeReplyArchiveId(init.sessionId, init.messageId) : undefined)
    const id = init.id ?? replyId ?? generateId()
    const text = init.text.slice(0, ARCHIVE_MAX_TEXT_LENGTH)

    if (this.mode === 'remote' && this.remote !== null) {
      try {
        const created = await this.remote.upsertEntry({
          id,
          ...(replyId !== undefined ? { replyId } : {}),
          ...(init.sessionId !== undefined ? { sessionId: init.sessionId } : {}),
          ...(init.messageId !== undefined ? { messageId: init.messageId } : {}),
          source: init.source,
          status: 'recording',
          text,
          format: 'wav',
          voiceRateApplied: init.voiceRateApplied === true,
          ...(init.configFingerprint !== undefined ? { configFingerprint: init.configFingerprint } : {}),
          ...(configLabel !== undefined ? { configLabel } : {}),
          ...(init.engine !== undefined ? { engine: init.engine } : {}),
        })
        const remote = this.remote
        let finalized = false
        return {
          id: created.id,
          uploadPart: async (seq, blob) => {
            if (this.disposed || finalized || blob.size === 0) return false
            try {
              return await remote.uploadPart(created.id, seq, blob)
            } catch {
              return false
            }
          },
          finalize: async (status = 'complete', finalText) => {
            if (finalized) return null
            finalized = true
            const task = (async () => {
              try {
                const result = await remote.finalize(created.id, status, finalText?.slice(0, ARCHIVE_MAX_TEXT_LENGTH))
                const entry = recordToEntry(result.entry)
                if (!this.disposed && this.mode === 'remote') {
                  this.remoteEntries = mergeEntries([entry], this.remoteEntries).slice(0, AUDIO_HISTORY_MAX_ENTRIES)
                  this.publishMerged('ready', this.view.skipped || result.skipped)
                  this.channel?.postMessage('changed')
                }
                return entry
              } catch {
                return null
              }
            })()
            this.pendingFinalizes.add(task)
            try { return await task } finally { this.pendingFinalizes.delete(task) }
          },
        }
      } catch (error) {
        if (error instanceof RemoteArchiveUnavailableError) {
          await this.activateFallback()
        } else {
          return null
        }
      }
    }

    const parts = new Map<number, Blob>()
    let finalized = false
    return {
      id,
      uploadPart: async (seq, blob) => {
        if (this.disposed || finalized || blob.size === 0) return false
        parts.set(seq, blob)
        return true
      },
      finalize: async (status = 'complete', finalText) => {
        if (finalized) return null
        finalized = true
        const merged = await mergeWavBlobsLocally(parts)
        parts.clear()
        if (!merged) {
          if (status === 'complete') await this.reportSkipped()
          return null
        }
        await this.add({
          id,
          ...(replyId !== undefined ? { replyId } : {}),
          text: finalText ?? text,
          source: init.source,
          status,
          format: 'wav',
          blob: merged,
          ...(init.sessionId !== undefined ? { sessionId: init.sessionId } : {}),
          ...(init.messageId !== undefined ? { messageId: init.messageId } : {}),
          ...(init.voiceRateApplied !== undefined ? { voiceRateApplied: init.voiceRateApplied } : {}),
          ...(init.configFingerprint !== undefined ? { configFingerprint: init.configFingerprint } : {}),
          ...(configLabel !== undefined ? { configLabel } : {}),
          ...(init.engine !== undefined ? { engine: init.engine } : {}),
        })
        return this.view.entries.find(item => item.id === id) ?? null
      },
    }
  }

  remove(id: string): Promise<void> {
    if (this.disposed) return Promise.resolve()
    return this.enqueue(async () => {
      if (this.disposed) return
      if (this.mode === 'remote' && this.remote !== null) {
        await this.remote.remove(id)
        this.remoteEntries = this.remoteEntries.filter(entry => entry.id !== id)
        this.pendingLegacyEntries = this.pendingLegacyEntries.filter(entry => entry.id !== id)
        this.publishMerged('ready')
        this.channel?.postMessage('changed')
        return
      }
      const next = this.view.entries.filter(entry => entry.id !== id)
      await this.commitLocalEntries(next, false)
    })
  }

  clear(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    return this.enqueue(async () => {
      if (this.disposed) return
      if (this.mode === 'remote' && this.remote !== null) {
        await this.remote.clear()
        this.remoteEntries = []
        this.pendingLegacyEntries = []
        this.publish({ entries: [], status: 'ready', skipped: false, totalBytes: 0 })
        this.channel?.postMessage('changed')
        return
      }
      await this.commitLocalEntries([], true)
    })
  }

  async getStats(): Promise<ArchiveStats | null> {
    if (this.disposed || this.remote === null) return null
    return this.remote.stats()
  }

  reportSkipped(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    return this.enqueue(async () => {
      if (!this.disposed) this.publish({ ...this.view, skipped: true })
    })
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.channel?.close()
    this.channel = null
    this.stopReplay()
    this.replayStops.clear()
    this.listeners.clear()
    await this.chain
    this.fallback.close()
  }

  private enqueue(action: () => Promise<void>): Promise<void> {
    if (this.disposed) return Promise.resolve()
    void this.ensureLoaded()
    this.chain = this.chain.then(action)
    return this.chain
  }

  private async activateFallback(): Promise<void> {
    if (this.mode !== 'remote') return
    try {
      const entries = retainAudioHistory((await this.fallback.load()).map(normalizeLocalEntry))
      this.mode = 'fallback'
      this.publish({ entries, status: this.customStorage ? 'ready' : 'fallback', skipped: this.view.skipped, totalBytes: sumBytes(entries) })
    } catch {
      this.mode = 'memory'
      this.publish({ entries: [], status: 'memory', skipped: this.view.skipped, totalBytes: 0 })
    }
  }

  private async commitLocalEntries(entries: AudioHistoryEntry[], clear: boolean): Promise<void> {
    const baseStatus = this.mode === 'memory' ? 'memory' : (this.customStorage ? 'ready' : 'fallback')
    this.publish({ entries, status: baseStatus, skipped: clear ? false : this.view.skipped, totalBytes: sumBytes(entries) })
    if (this.mode !== 'fallback') return
    try {
      const saved = await this.fallback.replace(entries, clear)
      this.channel?.postMessage('changed')
      const finalEntries = saved ? saved.map(normalizeLocalEntry) : entries
      this.publish({
        entries: finalEntries,
        status: this.customStorage ? 'ready' : 'fallback',
        skipped: clear ? false : this.view.skipped,
        totalBytes: sumBytes(finalEntries),
      })
    } catch {
      this.mode = 'memory'
      this.publish({ ...this.view, status: 'memory' })
    }
  }

  private publishMerged(status: 'ready', skipped = this.view.skipped): void {
    const merged = mergeEntries(this.remoteEntries, this.pendingLegacyEntries)
    this.publish({ entries: merged, status, skipped, totalBytes: sumBytes(merged) })
  }

  private publish(view: AudioHistoryView): void {
    this.view = view
    for (const listener of this.listeners) listener()
  }
}

export function retainAudioHistory(entries: readonly AudioHistoryEntry[]): AudioHistoryEntry[] {
  let bytes = 0
  const retained: AudioHistoryEntry[] = []
  for (const entry of [...entries].sort((a, b) => b.createdAt - a.createdAt)) {
    const size = entry.bytes || entry.blob?.size || 0
    if (size === 0 || size > FALLBACK_MAX_BYTES) continue
    if (retained.length >= FALLBACK_MAX_ENTRIES || bytes + size > FALLBACK_MAX_BYTES) break
    bytes += size
    retained.push(entry)
  }
  return retained
}

class IndexedDbAudioHistoryStorage implements AudioHistoryStorage {
  private database: IDBDatabase | null = null
  private ids = new Set<string>()

  async load(): Promise<AudioHistoryEntry[]> {
    this.database ??= await new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('indexeddb-unavailable')); return }
      let blocked = false
      const request = indexedDB.open(LEGACY_IDB_DATABASE_NAME, 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(LEGACY_IDB_STORE_NAME)) {
          request.result.createObjectStore(LEGACY_IDB_STORE_NAME, { keyPath: 'id' })
        }
      }
      request.onsuccess = () => {
        if (blocked) { request.result.close(); return }
        const database = request.result
        database.onversionchange = () => {
          database.close()
          if (this.database === database) this.database = null
        }
        resolve(database)
      }
      request.onerror = () => reject(request.error)
      request.onblocked = () => { blocked = true; reject(new Error('audio-history-blocked')) }
    })
    return new Promise((resolve, reject) => {
      const transaction = this.database!.transaction(LEGACY_IDB_STORE_NAME, 'readonly')
      const request = transaction.objectStore(LEGACY_IDB_STORE_NAME).getAll()
      transaction.oncomplete = () => {
        const entries = (request.result as AudioHistoryEntry[]).map(normalizeLocalEntry)
        this.ids = new Set(entries.map(entry => entry.id))
        resolve(entries)
      }
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  }

  async replace(entries: readonly AudioHistoryEntry[], clear = false): Promise<readonly AudioHistoryEntry[]> {
    if (this.database === null) throw new Error('audio-history-unavailable')
    const nextIds = new Set(entries.map(entry => entry.id))
    const byId = new Map(entries.map(entry => [entry.id, entry]))
    const additions = entries.filter(entry => !this.ids.has(entry.id) || entry.blob !== undefined)
    let retained: AudioHistoryEntry[] = []
    await new Promise<void>((resolve, reject) => {
      const transaction = this.database!.transaction(LEGACY_IDB_STORE_NAME, 'readwrite')
      const store = transaction.objectStore(LEGACY_IDB_STORE_NAME)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
      if (clear) { store.clear(); return }
      const current = store.getAll()
      current.onsuccess = () => {
        const stored = (current.result as AudioHistoryEntry[]).map(normalizeLocalEntry)
        const additionIds = new Set(additions.map(entry => entry.id))
        retained = retainAudioHistory([
          ...additions,
          ...stored.filter(entry => !additionIds.has(entry.id) && (!this.ids.has(entry.id) || nextIds.has(entry.id))),
        ])
        const retainedIds = new Set(retained.map(entry => entry.id))
        for (const { id } of stored) if (!retainedIds.has(id)) store.delete(id)
        for (const entry of retained) {
          const fresh = byId.get(entry.id)
          if (fresh && fresh.blob !== undefined) {
            const { getBlob: _omit, audioUrl: _omitUrl, ...storable } = fresh
            store.put(storable)
          }
        }
      }
    })
    this.ids = new Set(retained.map(entry => entry.id))
    return retained
  }

  close(): void {
    this.database?.close()
    this.database = null
  }
}
