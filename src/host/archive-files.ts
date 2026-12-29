import { randomUUID } from 'node:crypto'
import { mkdir, open, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { ArchiveFormat } from '../types/archive.js'
import type { ArchiveQuota } from './archive-quota.js'
import { TtsProviderError } from './provider-error.js'
import { prepareSpeechData } from './speech-data.js'

const WAV_HEADER_PROBE_BYTES = 4096

export function notFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
}

export class ArchiveFiles {
  constructor(readonly root: string, readonly quota: ArchiveQuota) {}

  get entriesDir(): string { return join(this.root, 'entries') }
  get partsDir(): string { return join(this.root, 'parts') }
  get tmpDir(): string { return join(this.root, 'tmp') }

  sidecarPath(hash: string): string { return join(this.entriesDir, `${hash}.json`) }
  audioPath(hash: string, format: ArchiveFormat): string { return join(this.entriesDir, `${hash}.${format}`) }
  entryPartsDir(hash: string): string { return join(this.partsDir, hash) }

  async ensureDirectories(): Promise<void> {
    await prepareSpeechData(this.root)
    await Promise.all([
      mkdir(this.entriesDir, { recursive: true }),
      mkdir(this.tmpDir, { recursive: true }),
    ])
  }

  async statAudio(hash: string, format: ArchiveFormat): Promise<number | null> {
    try {
      const info = await stat(this.audioPath(hash, format))
      return info.isFile() && info.size > 0 ? info.size : null
    } catch (error) {
      if (notFound(error)) return null
      throw error
    }
  }

  async statAnyAudio(hash: string): Promise<{ format: ArchiveFormat; bytes: number } | null> {
    for (const format of ['wav', 'mp3'] as const) {
      const bytes = await this.statAudio(hash, format)
      if (bytes !== null) return { format, bytes }
    }
    return null
  }

  async remove(hash: string, includeSidecar = true): Promise<void> {
    await Promise.all([
      ...(includeSidecar ? [rm(this.sidecarPath(hash), { force: true })] : []),
      rm(this.audioPath(hash, 'wav'), { force: true }),
      rm(this.audioPath(hash, 'mp3'), { force: true }),
      rm(this.entryPartsDir(hash), { recursive: true, force: true }),
    ])
  }

  async clear(): Promise<void> {
    await prepareSpeechData(this.root)
    await Promise.all([
      rm(this.entriesDir, { recursive: true, force: true }),
      rm(this.partsDir, { recursive: true, force: true }),
      rm(this.tmpDir, { recursive: true, force: true }),
    ])
  }

  async cleanupStaleTmp(cutoff: number): Promise<void> {
    const entries = await readdir(this.tmpDir, { withFileTypes: true }).catch(error => {
      if (notFound(error)) return []
      throw error
    })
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

  async streamToTemp(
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
    await this.quota.assertDiskSpace(declaredLength ?? 0)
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
}
