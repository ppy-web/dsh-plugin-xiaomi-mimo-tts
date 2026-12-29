import { randomUUID } from 'node:crypto'
import type { FileHandle } from 'node:fs/promises'
import { open, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ArchiveRecord, ArchiveStatus } from '../types/archive.js'
import { readWavLayout } from '../utils/wav-file.js'
import { inspectWav } from '../utils/wav-mono.js'
import { type ArchiveFiles, notFound } from './archive-files.js'
import { type ArchiveFinalizeOptions, type ArchiveFinalizeResult, normalizeText } from './archive-record.js'
import { renameWithRetry } from './atomic-json.js'
import { hasWavHeader } from './audio-format.js'
import { TtsProviderError } from './provider-error.js'
import { stitchWavSegments, wavHeader } from './wav-stitcher.js'

const PART_FILE_RE = /^(\d+)\.wav$/u

async function inspectWavFileLayout(filePath: string) {
  await using handle = await open(filePath, 'r')
  return await readWavLayout(handle)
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

export function estimateWavDurationMsFromHead(head: Buffer): number | undefined {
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

export async function finalizeAudio(
  files: ArchiveFiles,
  hash: string,
  existing: ArchiveRecord,
  options: ArchiveFinalizeOptions,
  now: () => number,
): Promise<ArchiveFinalizeResult> {
  await files.ensureDirectories()

  const desiredStatus: 'complete' | 'partial' | 'failed' = options.status ?? 'complete'
  const textPatch = typeof options.text === 'string' ? normalizeText(options.text) : null
  const partDir = files.entryPartsDir(hash)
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
    const existingBytes = await files.statAudio(hash, existing.format)
    const status: ArchiveStatus = existingBytes !== null ? desiredStatus : desiredStatus === 'failed' ? 'failed' : 'partial'
    const updated: ArchiveRecord = {
      ...existing,
      ...(textPatch ?? {}),
      status,
      bytes: existingBytes ?? 0,
      updatedAt: now(),
    }
    await rm(partDir, { recursive: true, force: true })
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
    if (totalWavBytes > files.quota.maxEntryBytes) {
      skipped = true
    } else {
      await files.quota.assertDiskSpace(totalWavBytes)
      const tempPath = join(files.tmpDir, `${hash}.${randomUUID()}.wav.tmp`)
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
        await renameWithRetry(tempPath, files.audioPath(hash, 'wav'))
      } catch (error) {
        await rm(tempPath, { force: true })
        throw error
      }
      bytes = totalWavBytes
      durationMs = Math.round((totalDataBytes / 2 / first.sampleRate) * 1000)
    }
  } else {
    const totalRawBytes = layouts.reduce((sum, layout) => sum + layout.totalDataBytes, 0)
    if (totalRawBytes > files.quota.maxEntryBytes * 2) {
      skipped = true
    } else {
      const buffers = await Promise.all(orderedParts.map(part => readFile(part.path)))
      for (const wav of buffers) inspectWav(wav)
      const stitched = stitchWavSegments(buffers.map(wav => ({ wav, pauseAfterMs: 0 })))
      if (stitched.wav.length > files.quota.maxEntryBytes) {
        skipped = true
      } else {
        await files.quota.assertDiskSpace(stitched.wav.length)
        const tempPath = join(files.tmpDir, `${hash}.${randomUUID()}.wav.tmp`)
        const dest = await open(tempPath, 'wx', 0o600)
        try {
          await dest.writeFile(stitched.wav)
        } finally {
          await dest.close()
        }
        try {
          await renameWithRetry(tempPath, files.audioPath(hash, 'wav'))
        } finally {
          await rm(tempPath, { force: true })
        }
        bytes = stitched.wav.length
        durationMs = stitched.durationMs
      }
    }
  }

  await rm(partDir, { recursive: true, force: true })
  const previous = skipped ? await files.statAnyAudio(hash) : null
  if (skipped && previous === null) {
    await Promise.all([
      rm(files.audioPath(hash, 'wav'), { force: true }),
      rm(files.audioPath(hash, 'mp3'), { force: true }),
    ])
  } else if (!skipped) {
    await rm(files.audioPath(hash, 'mp3'), { force: true })
  }

  const updated: ArchiveRecord = {
    ...existing,
    ...(textPatch ?? {}),
    status: skipped ? (previous === null ? 'partial' : 'complete') : desiredStatus,
    format: skipped ? (previous?.format ?? existing.format) : 'wav',
    bytes: skipped ? (previous?.bytes ?? 0) : bytes,
    ...(skipped || previous !== null ? {} : { durationMs }),
    partCount: orderedParts.length,
    updatedAt: now(),
  }
  return { entry: updated, skipped }
}
