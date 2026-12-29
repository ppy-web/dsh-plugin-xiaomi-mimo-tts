import { mkdir, statfs } from 'node:fs/promises'
import { ARCHIVE_MAX_BYTES, ARCHIVE_MAX_ENTRIES, ARCHIVE_MAX_ENTRY_BYTES, ARCHIVE_MIN_FREE_DISK_BYTES } from '../constants.js'
import type { ArchiveRecord } from '../types/archive.js'
import type { ArchiveDiskStoreOptions } from './archive-record.js'
import { TtsProviderError } from './provider-error.js'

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

export class ArchiveQuota {
  readonly maxEntries: number
  readonly maxBytes: number
  readonly maxEntryBytes: number
  readonly minFreeDiskBytes: number
  private readonly getFreeDiskBytes: (directory: string) => Promise<number>

  constructor(private readonly root: string, options: ArchiveDiskStoreOptions) {
    this.maxEntries = options.maxEntries ?? ARCHIVE_MAX_ENTRIES
    this.maxBytes = options.maxBytes ?? ARCHIVE_MAX_BYTES
    this.maxEntryBytes = options.maxEntryBytes ?? ARCHIVE_MAX_ENTRY_BYTES
    this.minFreeDiskBytes = options.minFreeDiskBytes ?? ARCHIVE_MIN_FREE_DISK_BYTES
    this.getFreeDiskBytes = options.freeDiskBytes ?? defaultFreeDiskBytes
  }

  async assertDiskSpace(extraBytes = 0): Promise<void> {
    if (this.minFreeDiskBytes <= 0) return
    await mkdir(this.root, { recursive: true })
    const available = await this.getFreeDiskBytes(this.root)
    if (Number.isFinite(available) && available - extraBytes < this.minFreeDiskBytes) {
      throw new TtsProviderError('archive-disk-low', 'Insufficient free disk space for archive storage.', 507)
    }
  }

  evictions(all: readonly ArchiveRecord[]): string[] {
    let count = all.length
    let totalBytes = all.reduce((sum, item) => sum + item.bytes, 0)
    if (count <= this.maxEntries && totalBytes <= this.maxBytes) return []

    const evictable = all
      .filter(entry => entry.status !== 'recording')
      .sort((a, b) => a.createdAt - b.createdAt || a.updatedAt - b.updatedAt || a.id.localeCompare(b.id))

    const evictedIds: string[] = []
    for (const entry of evictable) {
      if (count <= this.maxEntries && totalBytes <= this.maxBytes) break
      count -= 1
      totalBytes -= entry.bytes
      evictedIds.push(entry.id)
    }
    return evictedIds
  }
}
