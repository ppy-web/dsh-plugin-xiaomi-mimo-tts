import { randomUUID } from 'node:crypto'
import { readFile as readFileCallback } from 'node:fs'
import { open, readdir, rm, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { ARCHIVE_RECORDING_TIMEOUT_MS } from '../constants.js'
import type { ArchiveRecord } from '../types/archive.js'
import { type ArchiveFiles, notFound } from './archive-files.js'
import { type ArchiveDiskStoreOptions, type ArchiveStoreLogger, hashArchiveId, parseArchiveRecord } from './archive-record.js'
import { renameWithRetry } from './atomic-json.js'
import { TtsProviderError } from './provider-error.js'

// Hundreds of tiny JSON reads share the host's file pool. Avoid a FileHandle
// wrapper per sidecar and cap open descriptors while a cold list is loading.
const readMetadata = promisify(readFileCallback)
const METADATA_CONCURRENCY = 64

interface ArchiveSnapshot {
  entries: ArchiveRecord[]
  byId: Map<string, ArchiveRecord>
  dirMtimeMs: number
}

function compareArchiveEntries(a: ArchiveRecord, b: ArchiveRecord): number {
  return b.createdAt - a.createdAt || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)
}

// Stores that point at the same directory share the commit queue. Keep each
// instance's cache independent and invalidate it even on coarse filesystem clocks.
interface DirectoryLock {
  tail: Promise<void>
  revision: number
}
const locks = new Map<string, WeakRef<DirectoryLock>>()

function directoryLock(root: string): DirectoryLock {
  const absolute = resolve(root)
  const key = process.platform === 'win32' ? absolute.toLowerCase() : absolute
  const existing = locks.get(key)?.deref()
  if (existing) return existing
  for (const [path, value] of locks) {
    if (!value.deref()) locks.delete(path)
  }
  const lock = { tail: Promise.resolve(), revision: 0 }
  locks.set(key, new WeakRef(lock))
  return lock
}

export class ArchiveIndex {
  private readonly lock: DirectoryLock
  private revision = 0
  private readonly logger: ArchiveStoreLogger | undefined
  private readonly recordingTimeoutMs: number
  private snapshot: ArchiveSnapshot | null = null
  private lastTmpCleanupAt = 0

  constructor(private readonly files: ArchiveFiles, private readonly now: () => number, options: ArchiveDiskStoreOptions) {
    this.lock = directoryLock(files.root)
    this.logger = options.logger
    this.recordingTimeoutMs = options.recordingTimeoutMs ?? ARCHIVE_RECORDING_TIMEOUT_MS
  }

  // Callers stage incoming streams before entering this critical section.
  run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.lock.tail.then(async () => {
      if (this.snapshot && (this.revision !== this.lock.revision || this.snapshot.dirMtimeMs !== await this.entriesDirMtimeMs())) {
        this.snapshot = null
      }
      this.revision = this.lock.revision
      try {
        return await operation()
      } catch (error) {
        this.snapshot = null
        throw error
      }
    })
    this.lock.tail = result.then(() => {}, () => {})
    return result
  }

  async save(record: ArchiveRecord): Promise<void> {
    await this.writeSidecar(hashArchiveId(record.id), record)
    await this.patchSnapshot(record)
  }

  async forget(ids: readonly string[]): Promise<void> {
    this.revision = ++this.lock.revision
    await this.patchSnapshot(undefined, ids)
  }

  reset(): void {
    this.revision = ++this.lock.revision
    this.snapshot = null
  }

  async require(hash: string): Promise<ArchiveRecord> {
    const record = await this.readSidecarByHash(hash)
    if (!record) throw new TtsProviderError('archive-entry-not-found', 'Archive entry not found.', 404)
    return record
  }

  private async entriesDirMtimeMs(): Promise<number> {
    try {
      return (await stat(this.files.entriesDir)).mtimeMs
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

  private async writeSidecar(hash: string, record: ArchiveRecord): Promise<void> {
    this.revision = ++this.lock.revision
    await this.files.ensureDirectories()
    const tempPath = join(this.files.tmpDir, `${hash}.${randomUUID()}.json.tmp`)
    const handle = await open(tempPath, 'wx', 0o600)
    try {
      await handle.writeFile(JSON.stringify(record), 'utf8')
    } finally {
      await handle.close()
    }
    try {
      await renameWithRetry(tempPath, this.files.sidecarPath(hash))
    } finally {
      await rm(tempPath, { force: true })
    }
  }

  async readSidecarByHash(hash: string): Promise<ArchiveRecord | null> {
    let raw: string
    try {
      raw = await readMetadata(this.files.sidecarPath(hash), 'utf8')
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

  async healAndVerify(hash: string, record: ArchiveRecord, presentFiles?: ReadonlySet<string>): Promise<ArchiveRecord> {
    let current = record
    if (current.status === 'recording' && this.now() - current.updatedAt > this.recordingTimeoutMs) {
      const previous = await this.files.statAnyAudio(hash)
      current = previous === null
        ? { ...current, status: 'partial', bytes: 0, updatedAt: this.now() }
        : { ...current, status: 'complete', format: previous.format, bytes: previous.bytes, updatedAt: this.now() }
      await this.writeSidecar(hash, current).catch(() => {})
      await rm(this.files.entryPartsDir(hash), { recursive: true, force: true }).catch(() => {})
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
    const actualBytes = await this.files.statAudio(hash, current.format)
    if (actualBytes === null) {
      return current.status === 'failed'
        ? { ...current, bytes: 0 }
        : { ...current, status: 'partial', bytes: 0 }
    }
    return actualBytes === current.bytes ? current : { ...current, bytes: actualBytes }
  }

  async entries(): Promise<readonly ArchiveRecord[]> {
    if (this.snapshot) {
      await this.healStaleRecordings(this.snapshot)
      return this.snapshot.entries
    }

    if (this.now() - this.lastTmpCleanupAt >= this.recordingTimeoutMs) {
      this.lastTmpCleanupAt = this.now()
      void this.files.cleanupStaleTmp(this.now() - this.recordingTimeoutMs).catch(() => {})
    }
    // Keep the pre-scan timestamp so a concurrent external change invalidates the cache.
    const dirMtimeMs = await this.entriesDirMtimeMs()
    const files = await readdir(this.files.entriesDir, { withFileTypes: true }).catch(error => {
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
    return entries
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
}
