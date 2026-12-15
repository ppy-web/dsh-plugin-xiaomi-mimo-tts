import type { ArchiveFormat, ArchiveSource } from '../../types/archive.js'

export const ARCHIVE_MIGRATED_STORAGE_KEY = 'xiaomi-mimo-tts:archive-migrated'
export const LEGACY_IDB_DATABASE_NAME = 'dsh-xiaomi-tts-audio-history'
export const LEGACY_IDB_STORE_NAME = 'audio'

export interface LegacyIndexedDbRecord {
  id: string
  createdAt: number
  text: string
  source: ArchiveSource
  format: ArchiveFormat
  sessionId?: string
  messageId?: string
  voiceRateApplied?: boolean
  blob: Blob
}

export type LegacyMigrationUploadResult = 'migrated' | 'skipped' | 'retry'

export interface LegacyIndexedDbDriver {
  readAll(): Promise<LegacyIndexedDbRecord[]>
  remove(id: string): Promise<void>
}

export interface MigrationFlagStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function defaultFlagStorage(): MigrationFlagStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

export function isArchiveMigrated(flagStorage: MigrationFlagStorage | null = defaultFlagStorage()): boolean {
  try {
    return flagStorage?.getItem(ARCHIVE_MIGRATED_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function markArchiveMigrated(flagStorage: MigrationFlagStorage | null = defaultFlagStorage()): void {
  try {
    flagStorage?.setItem(ARCHIVE_MIGRATED_STORAGE_KEY, '1')
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

function openLegacyIndexedDb(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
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
      if (blocked) { request.result.close(); return }
      resolve(request.result)
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => { blocked = true; reject(new Error('audio-history-blocked')) }
  })
}

export function createBrowserLegacyIndexedDbDriver(): LegacyIndexedDbDriver {
  return {
    async readAll(): Promise<LegacyIndexedDbRecord[]> {
      if (typeof indexedDB === 'undefined') return []
      const db = await openLegacyIndexedDb()
      try {
        return await new Promise<LegacyIndexedDbRecord[]>((resolve, reject) => {
          const tx = db.transaction(LEGACY_IDB_STORE_NAME, 'readonly')
          const req = tx.objectStore(LEGACY_IDB_STORE_NAME).getAll()
          tx.oncomplete = () => resolve((req.result as LegacyIndexedDbRecord[]) ?? [])
          tx.onerror = () => reject(tx.error)
          tx.onabort = () => reject(tx.error)
        })
      } finally {
        db.close()
      }
    },
    async remove(id: string): Promise<void> {
      if (typeof indexedDB === 'undefined') return
      const db = await openLegacyIndexedDb()
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(LEGACY_IDB_STORE_NAME, 'readwrite')
          tx.objectStore(LEGACY_IDB_STORE_NAME).delete(id)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
          tx.onabort = () => reject(tx.error)
        })
      } finally {
        db.close()
      }
    },
  }
}

export interface RunArchiveMigrationOptions {
  driver?: LegacyIndexedDbDriver
  flagStorage?: MigrationFlagStorage | null
  upload: (record: LegacyIndexedDbRecord) => Promise<LegacyMigrationUploadResult>
  onPendingChange?: (remaining: readonly LegacyIndexedDbRecord[]) => void
  onEntryMigrated?: (record: LegacyIndexedDbRecord) => void
  isDisposed?: () => boolean
}

export interface RunArchiveMigrationOutcome {
  migrated: number
  failed: number
  completed: boolean
}

export async function runLegacyArchiveMigration(options: RunArchiveMigrationOptions): Promise<RunArchiveMigrationOutcome> {
  const flagStorage = options.flagStorage !== undefined ? options.flagStorage : defaultFlagStorage()
  if (isArchiveMigrated(flagStorage)) return { migrated: 0, failed: 0, completed: true }
  const driver = options.driver ?? createBrowserLegacyIndexedDbDriver()

  let legacyRecords: LegacyIndexedDbRecord[]
  try {
    legacyRecords = await driver.readAll()
  } catch {
    return { migrated: 0, failed: 0, completed: false }
  }

  const valid = legacyRecords
    .filter(item => item && typeof item.id === 'string' && item.blob instanceof Blob && item.blob.size > 0)
    .sort((a, b) => b.createdAt - a.createdAt)

  if (valid.length === 0) {
    markArchiveMigrated(flagStorage)
    options.onPendingChange?.([])
    return { migrated: 0, failed: 0, completed: true }
  }

  const remaining = new Map<string, LegacyIndexedDbRecord>(valid.map(item => [item.id, item]))
  options.onPendingChange?.([...remaining.values()])

  let migrated = 0
  let failed = 0

  for (const record of valid) {
    if (options.isDisposed?.()) {
      return { migrated, failed, completed: false }
    }
    let result: LegacyMigrationUploadResult = 'retry'
    try {
      result = await options.upload(record)
    } catch {
      result = 'retry'
    }
    if (result === 'migrated' || result === 'skipped') {
      try {
        await driver.remove(record.id)
      } catch {
        failed += 1
        continue
      }
      remaining.delete(record.id)
      if (result === 'migrated') {
        migrated += 1
        options.onEntryMigrated?.(record)
      }
      options.onPendingChange?.([...remaining.values()])
    } else {
      failed += 1
    }
    // Yield between items so migration stays strictly non-blocking.
    await new Promise<void>(resolve => setTimeout(resolve, 0))
  }

  const completed = failed === 0 && !options.isDisposed?.()
  if (completed) {
    markArchiveMigrated(flagStorage)
  }
  return { migrated, failed, completed }
}
