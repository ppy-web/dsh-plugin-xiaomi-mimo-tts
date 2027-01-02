import { hash as digest } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ArchiveFormat, ArchiveListResponse, ArchiveRecord, ArchiveStats } from '../types/archive.js'
import { ArchiveFiles } from './archive-files.js'
import { ArchiveIndex } from './archive-index.js'
import { ArchiveQuota } from './archive-quota.js'
import {
  ARCHIVE_FORMATS, assertArchiveId, assertPartSeq, createArchiveRecord, hashArchiveId,
  type ArchiveAudioFile, type ArchiveDiskStoreOptions, type ArchiveFinalizeOptions, type ArchiveFinalizeResult, type ArchiveUpsertInput,
} from './archive-record.js'
import { estimateWavDurationMsFromHead, finalizeAudio } from './archive-wav.js'
import { renameWithRetry } from './atomic-json.js'
import { hasMp3Header, hasWavHeader } from './audio-format.js'
import { inspectWav } from '../utils/wav-mono.js'
import { TtsProviderError } from './provider-error.js'
import { prepareSpeechData, SPEECH_DATA_ROOT } from './speech-data.js'

export { assertArchiveId, hashArchiveId } from './archive-record.js'
export type {
  ArchiveAudioFile, ArchiveDiskStoreOptions, ArchiveFinalizeOptions, ArchiveFinalizeResult, ArchiveStoreLogger, ArchiveUpsertInput,
} from './archive-record.js'

export const ARCHIVE_DATA_ROOT = join(SPEECH_DATA_ROOT, 'archive')

type StagedAudio = Awaited<ReturnType<ArchiveFiles['streamToTemp']>>

export class ArchiveDiskStore {
  readonly root: string
  private readonly now: () => number
  private readonly files: ArchiveFiles
  private readonly quota: ArchiveQuota
  private readonly index: ArchiveIndex

  constructor(options: ArchiveDiskStoreOptions = {}) {
    this.root = options.root ?? ARCHIVE_DATA_ROOT
    this.now = options.now ?? Date.now
    this.quota = new ArchiveQuota(this.root, options)
    this.files = new ArchiveFiles(this.root, this.quota)
    this.index = new ArchiveIndex(this.files, this.now, options)
  }

  get maxEntries(): number { return this.quota.maxEntries }
  get maxBytes(): number { return this.quota.maxBytes }
  get maxEntryBytes(): number { return this.quota.maxEntryBytes }
  get minFreeDiskBytes(): number { return this.quota.minFreeDiskBytes }
  get entriesDir(): string { return this.files.entriesDir }
  get partsDir(): string { return this.files.partsDir }
  get tmpDir(): string { return this.files.tmpDir }

  async upsertEntry(input: ArchiveUpsertInput): Promise<ArchiveRecord> {
    return this.index.run(async () => {
      const record = createArchiveRecord(input, this.now())
      const hash = hashArchiveId(record.id)
      await this.files.ensureDirectories()
      await this.quota.assertDiskSpace()
      if (record.status === 'recording') {
        await rm(this.files.entryPartsDir(hash), { recursive: true, force: true })
      }
      await this.index.save(record)
      if (record.status === 'partial' || record.status === 'failed') {
        await this.files.remove(hash, false)
        await this.applyQuota()
      }
      return record
    })
  }

  private async restoreAfterOversize(hash: string): Promise<void> {
    const existing = await this.index.readSidecarByHash(hash)
    if (!existing) return
    const previous = await this.files.statAnyAudio(hash)
    if (!previous) await this.files.remove(hash, false)
    await this.index.save({
      ...existing,
      status: previous ? 'complete' : 'partial',
      format: previous?.format ?? existing.format,
      bytes: previous?.bytes ?? 0,
      updatedAt: this.now(),
    })
    await this.applyQuota()
  }

  // A host-generated clip is already complete. Stage and validate its bytes
  // before publishing any metadata, so a failed save cannot leave a recording.
  async saveCompleteAudio(input: ArchiveUpsertInput & { format: ArchiveFormat; durationMs?: number }, data: Uint8Array): Promise<ArchiveRecord> {
    const record = createArchiveRecord({ ...input, status: 'complete' }, this.now())
    if (input.durationMs !== undefined && Number.isFinite(input.durationMs) && input.durationMs >= 0) {
      record.durationMs = Math.round(input.durationMs)
    }
    const hash = hashArchiveId(record.id)
    // Queue the bounded buffer immediately, so a later re-read or deletion
    // cannot overtake this save while the file is being staged.
    return this.index.run(async () => {
      const staged = await this.files.streamToTemp(hash, record.format, data, this.maxEntryBytes, data.byteLength)
      record.audioSha256 = digest('sha256', data)
      return this.commitAudio(hash, record.format, staged, 'complete', record)
    })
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
    await this.index.require(hash)

    let staged: StagedAudio
    try {
      staged = await this.files.streamToTemp(hash, format, source, this.maxEntryBytes, options.declaredLength)
    } catch (error) {
      if (error instanceof TtsProviderError && error.code === 'archive-entry-too-large') {
        await this.index.run(() => this.restoreAfterOversize(hash))
      }
      throw error
    }
    return this.index.run(() => this.commitAudio(hash, format, staged, options.status ?? 'complete'))
  }

  private async commitAudio(
    hash: string,
    format: ArchiveFormat,
    staged: StagedAudio,
    status: 'complete' | 'partial',
    record?: ArchiveRecord,
  ): Promise<ArchiveRecord> {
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
      const existing = record ?? await this.index.require(hash)
      await this.quota.assertDiskSpace()
      const target = this.files.audioPath(hash, format)
      await renameWithRetry(staged.tempPath, target)
      const otherFormat: ArchiveFormat = format === 'wav' ? 'mp3' : 'wav'
      await Promise.all([
        rm(this.files.audioPath(hash, otherFormat), { force: true }),
        rm(this.files.entryPartsDir(hash), { recursive: true, force: true }),
      ])
      const durationMs = format === 'wav' ? estimateWavDurationMsFromHead(staged.head) : existing.durationMs
      const updated: ArchiveRecord = {
        ...existing,
        status,
        format,
        bytes: staged.bytes,
        ...(durationMs !== undefined ? { durationMs } : {}),
        updatedAt: this.now(),
      }
      if (!record) delete updated.audioSha256
      await this.index.save(updated)
      await this.applyQuota()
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
    await this.index.require(hash)

    const staged = await this.files.streamToTemp(hash, `part-${seq}.wav`, source, this.maxEntryBytes, declaredLength)
    try {
      if (staged.bytes === 0) {
        throw new TtsProviderError('archive-empty-audio', 'Archive part is empty.', 400)
      }
      if (!hasWavHeader(staged.head)) {
        throw new TtsProviderError('invalid-audio-format', 'Archive part must be a WAV audio segment.', 400)
      }
      return await this.index.run(async () => {
        const existing = await this.index.require(hash)
        const partDir = this.files.entryPartsDir(hash)
        await mkdir(partDir, { recursive: true })
        await renameWithRetry(staged.tempPath, join(partDir, `${seq}.wav`))
        const touched: ArchiveRecord = { ...existing, updatedAt: this.now() }
        await this.index.save(touched)
        return { id, seq, bytes: staged.bytes }
      })
    } catch (error) {
      await rm(staged.tempPath, { force: true })
      throw error
    }
  }

  async finalizeEntry(rawId: string, options: ArchiveFinalizeOptions = {}): Promise<ArchiveFinalizeResult> {
    const id = assertArchiveId(rawId)
    const hash = hashArchiveId(id)
    return this.index.run(async () => {
      const existing = await this.index.require(hash)
      const result = await finalizeAudio(this.files, hash, existing, options, this.now)
      await this.index.save(result.entry)
      await this.applyQuota()
      return result
    })
  }

  async list(options: { limit?: number; offset?: number } = {}): Promise<ArchiveListResponse> {
    const all = await this.index.run(() => this.index.entries())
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
    return this.index.run(async () => {
      const record = await this.index.readSidecarByHash(hash)
      if (!record) return null
      return this.index.healAndVerify(hash, record)
    })
  }

  async lookupCompleteReply(rawReplyId: string): Promise<ArchiveRecord | null> {
    const replyId = assertArchiveId(rawReplyId)
    const verified = await this.getEntry(replyId)
    if (!verified || verified.id !== replyId || verified.status !== 'complete' || verified.bytes <= 0) return null
    return verified
  }

  async readCompleteAudio(rawId: string, maxBytes: number, signal: AbortSignal) {
    const id = assertArchiveId(rawId)
    const hash = hashArchiveId(id)
    return this.index.run(async () => {
      signal.throwIfAborted()
      // Check the original byte count before any repair, and keep the read
      // ordered with saves, replacements and deletes of the same clip.
      const record = await this.index.readSidecarByHash(hash)
      if (!record || record.id !== id || record.status !== 'complete' || record.bytes <= 0 || record.bytes > maxBytes) return null
      if (await this.files.statAudio(hash, record.format) !== record.bytes) return null
      const data = await readFile(this.files.audioPath(hash, record.format), { signal })
      if (data.length !== record.bytes) return null
      if (record.audioSha256 && digest('sha256', data) !== record.audioSha256) return null
      if (record.format === 'wav') inspectWav(data)
      else if (!hasMp3Header(data)) return null
      return { record, data }
    })
  }

  async getAudioFile(rawId: string): Promise<ArchiveAudioFile> {
    const id = assertArchiveId(rawId)
    const hash = hashArchiveId(id)
    return this.index.run(async () => {
      const record = await this.index.readSidecarByHash(hash)
      if (!record) throw new TtsProviderError('archive-audio-not-found', 'Archive entry not found.', 404)
      const actualBytes = await this.files.statAudio(hash, record.format)
      if (actualBytes === null) {
        throw new TtsProviderError('archive-audio-not-found', 'Archive audio file is missing.', 404)
      }
      return {
        path: this.files.audioPath(hash, record.format),
        record: { ...record, bytes: actualBytes },
        contentType: record.format === 'mp3' ? 'audio/mpeg' : 'audio/wav',
      }
    })
  }

  async deleteEntry(rawId: string): Promise<boolean> {
    const id = assertArchiveId(rawId)
    const hash = hashArchiveId(id)
    return this.index.run(async () => {
      await prepareSpeechData(this.root)
      const existed = (await this.index.readSidecarByHash(hash)) !== null
      await this.files.remove(hash)
      await this.index.forget([id])
      return existed
    })
  }

  async clearAll(): Promise<void> {
    return this.index.run(async () => {
      await this.files.clear()
      this.index.reset()
    })
  }

  async getStats(): Promise<ArchiveStats> {
    const all = await this.index.run(() => this.index.entries())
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
    return this.index.run(() => this.applyQuota())
  }

  private async applyQuota(): Promise<number> {
    const ids = this.quota.evictions(await this.index.entries())
    for (const id of ids) await this.files.remove(hashArchiveId(id))
    if (ids.length) await this.index.forget(ids)
    return ids.length
  }
}
