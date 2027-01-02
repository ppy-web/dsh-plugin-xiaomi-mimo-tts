import { makeReplyArchiveId, type ArchiveStats } from '../../types/archive.js'
import { recordToEntry, RemoteArchiveClient, RemoteArchiveUnavailableError, saveRemoteAudio } from './archive-client.js'
import type { LegacyIndexedDbDriver } from './archive-migration.js'
import {
  AUDIO_HISTORY_MAX_ENTRIES, AUDIO_HISTORY_MAX_ENTRY_BYTES, audioHistoryCapacity, FALLBACK_MAX_BYTES,
  IndexedDbAudioHistoryStorage, normalizeLocalEntry, retainAudioHistory,
} from './browser-history-store.js'
import {
  mergeEntries, prepareHistoryEntry, sumBytes, type ArchiveReplyHit, type AudioHistoryEntry, type AudioHistoryInput,
  type AudioHistoryMultipartInit, type AudioHistoryMultipartSession, type AudioHistoryStorage, type AudioHistoryView,
} from './history-entry.js'
import { startLocalRecording, startRemoteRecording } from './history-multipart.js'
import { isArchiveMigrated, type MigrationFlagStorage } from './migration-flag.js'

export { archiveAudioUrl, RemoteArchiveClient } from './archive-client.js'
export {
  AUDIO_HISTORY_MAX_BYTES, AUDIO_HISTORY_MAX_ENTRIES, AUDIO_HISTORY_MAX_ENTRY_BYTES, audioHistoryCapacity, retainAudioHistory,
} from './browser-history-store.js'
export type {
  ArchiveReplyHit, AudioHistoryEntry, AudioHistoryInput, AudioHistoryMultipartInit, AudioHistoryMultipartSession, AudioHistoryStorage, AudioHistoryView,
} from './history-entry.js'

const AUDIO_HISTORY_CHANNEL = 'dsh-xiaomi-mimo-tts:audio-history'

export interface AudioHistoryOptions {
  storage?: AudioHistoryStorage
  remote?: RemoteArchiveClient
  fallbackStorage?: AudioHistoryStorage
  migrationDriver?: LegacyIndexedDbDriver
  migrationFlagStorage?: MigrationFlagStorage | null
  disableMigration?: boolean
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
  private refreshingView = false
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

  // Native clients can write to the host archive without a browser broadcast.
  watchView(target = document): () => void {
    const refresh = () => {
      if (this.disposed || target.hidden || this.refreshingView) return
      if (this.view.status === 'loading') {
        void this.ensureLoaded()
      } else if (this.mode === 'remote') {
        this.refreshingView = true
        void this.reloadFromStorage().finally(() => { this.refreshingView = false })
      }
    }
    refresh()
    target.addEventListener('visibilitychange', refresh)
    return () => target.removeEventListener('visibilitychange', refresh)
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
      } catch {
        // The browser cache remains usable when the host cannot be reached.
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
    this.migrationPromise = import('./archive-migration.js').then(async ({ createBrowserLegacyIndexedDbDriver, legacyToEntry, runLegacyArchiveMigration, uploadLegacyRecord }) => {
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
        upload: record => uploadLegacyRecord(remote, record, entry => {
          if (this.disposed || this.mode !== 'remote') return
          this.remoteEntries = mergeEntries([recordToEntry(entry)], this.remoteEntries)
          this.publishMerged('ready')
        }),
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
    this.chain = this.chain.catch(() => {}).then(async () => {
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

  private onRemoteSaved(entry: AudioHistoryEntry, skipped: boolean): void {
    if (this.disposed || this.mode !== 'remote') return
    this.remoteEntries = mergeEntries([entry], this.remoteEntries).slice(0, AUDIO_HISTORY_MAX_ENTRIES)
    this.publishMerged('ready', this.view.skipped || skipped)
    this.channel?.postMessage('changed')
  }

  add(input: AudioHistoryInput): Promise<void> {
    if (this.disposed) return Promise.resolve()
    const desiredStatus = input.status ?? 'complete'
    if (!input.blob?.size && desiredStatus === 'complete') return Promise.resolve()
    const oversized = (input.blob?.size ?? 0) > AUDIO_HISTORY_MAX_ENTRY_BYTES
    return this.enqueue(async () => {
      const draft = await prepareHistoryEntry(input)
      if (this.disposed) return
      if (this.mode === 'remote' && this.remote !== null) {
        try {
          const { entry, skipped } = await saveRemoteAudio(this.remote, draft, input, oversized)
          this.onRemoteSaved(entry, skipped)
          return
        } catch (error) {
          if (oversized) {
            this.publish({ ...this.view, skipped: true })
            return
          }
          if (!(error instanceof RemoteArchiveUnavailableError)) return
          await this.activateFallback()
        }
      }

      if (!input.blob?.size) return
      if (oversized || input.blob.size > FALLBACK_MAX_BYTES) {
        this.publish({ ...this.view, skipped: true })
        return
      }
      const now = Date.now()
      const entry = normalizeLocalEntry({
        ...draft,
        createdAt: input.createdAt ?? now,
        updatedAt: now,
        text: draft.text.slice(0, 500),
        textLength: Array.from(draft.text).length,
        status: desiredStatus,
        format: input.format,
        bytes: input.blob.size,
        blob: input.blob,
      })
      const next = retainAudioHistory([entry, ...this.view.entries.filter(item => item.id !== draft.id)])
      await this.commitLocalEntries(next, false)
    })
  }

  async beginMultipart(init: AudioHistoryMultipartInit): Promise<AudioHistoryMultipartSession | null> {
    if (this.disposed) return null
    await this.ensureLoaded()
    if (this.disposed) return null
    const draft = await prepareHistoryEntry(init)
    if (this.disposed) return null
    const disposed = () => this.disposed
    if (this.mode === 'remote' && this.remote !== null) {
      try {
        return await startRemoteRecording(draft, this.remote, this.pendingFinalizes, disposed, (entry, skipped) => {
          this.onRemoteSaved(entry, skipped)
        })
      } catch (error) {
        if (!(error instanceof RemoteArchiveUnavailableError)) return null
        await this.activateFallback()
      }
    }
    return startLocalRecording(draft, this, disposed)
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
