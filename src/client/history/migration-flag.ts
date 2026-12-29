export const ARCHIVE_MIGRATED_STORAGE_KEY = 'xiaomi-mimo-tts:archive-migrated'
export const LEGACY_IDB_DATABASE_NAME = 'dsh-xiaomi-tts-audio-history'
export const LEGACY_IDB_STORE_NAME = 'audio'

export interface MigrationFlagStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function defaultFlagStorage(): MigrationFlagStorage | null {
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
