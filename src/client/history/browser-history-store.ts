import { ARCHIVE_MAX_BYTES, ARCHIVE_MAX_ENTRIES, ARCHIVE_MAX_ENTRY_BYTES } from '../../constants.js'
import type { ArchiveFormat, ArchiveSource } from '../../types/archive.js'
import type { AudioHistoryEntry, AudioHistoryStorage, AudioHistoryView } from './history-entry.js'
import { LEGACY_IDB_DATABASE_NAME, LEGACY_IDB_STORE_NAME } from './migration-flag.js'

export const AUDIO_HISTORY_MAX_ENTRIES = ARCHIVE_MAX_ENTRIES
export const AUDIO_HISTORY_MAX_BYTES = ARCHIVE_MAX_BYTES
export const AUDIO_HISTORY_MAX_ENTRY_BYTES = ARCHIVE_MAX_ENTRY_BYTES

const FALLBACK_MAX_ENTRIES = 100
export const FALLBACK_MAX_BYTES = 100 * 1024 * 1024

export function audioHistoryCapacity(status: AudioHistoryView['status']): { entries: number; bytes: number } {
  return status === 'fallback' || status === 'memory'
    ? { entries: FALLBACK_MAX_ENTRIES, bytes: FALLBACK_MAX_BYTES }
    : { entries: AUDIO_HISTORY_MAX_ENTRIES, bytes: AUDIO_HISTORY_MAX_BYTES }
}

export function normalizeLocalEntry(raw: Partial<AudioHistoryEntry> & { id: string; createdAt: number; text: string; source: ArchiveSource; format: ArchiveFormat }): AudioHistoryEntry {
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

export class IndexedDbAudioHistoryStorage implements AudioHistoryStorage {
  private database: IDBDatabase | null = null
  private ids = new Set<string>()

  async load(): Promise<AudioHistoryEntry[]> {
    this.database ??= await new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('indexeddb-unavailable'))
        return
      }
      let blocked = false
      const request = indexedDB.open(LEGACY_IDB_DATABASE_NAME, 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(LEGACY_IDB_STORE_NAME)) {
          request.result.createObjectStore(LEGACY_IDB_STORE_NAME, { keyPath: 'id' })
        }
      }
      request.onsuccess = () => {
        if (blocked) {
          request.result.close()
          return
        }
        const database = request.result
        database.onversionchange = () => {
          database.close()
          if (this.database === database) this.database = null
        }
        resolve(database)
      }
      request.onerror = () => reject(request.error)
      request.onblocked = () => {
        blocked = true
        reject(new Error('audio-history-blocked'))
      }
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
      if (clear) {
        store.clear()
        return
      }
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
