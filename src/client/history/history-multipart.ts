import { ARCHIVE_MAX_TEXT_LENGTH, ARCHIVE_STREAM_MAX_PCM_BYTES } from '../../constants.js'
import { decodeWavMono16, resamplePcm16 } from '../../utils/wav-mono.js'
import { recordToEntry, type RemoteArchiveClient } from './archive-client.js'
import type { AudioHistory } from './audio-history.js'
import type { AudioHistoryEntry, AudioHistoryMultipartSession, HistoryDraft } from './history-entry.js'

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

export async function startRemoteRecording(
  draft: HistoryDraft,
  remote: RemoteArchiveClient,
  pending: Set<Promise<unknown>>,
  disposed: () => boolean,
  onSaved: (entry: AudioHistoryEntry, skipped: boolean) => void,
): Promise<AudioHistoryMultipartSession> {
  const created = await remote.upsertEntry({
    ...draft,
    status: 'recording',
    format: 'wav',
    voiceRateApplied: draft.voiceRateApplied === true,
  })
  let finalized = false
  return {
    id: created.id,
    uploadPart: async (seq, blob) => {
      if (disposed() || finalized || blob.size === 0) return false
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
          onSaved(entry, result.skipped)
          return entry
        } catch {
          return null
        }
      })()
      pending.add(task)
      try { return await task } finally { pending.delete(task) }
    },
  }
}

export function startLocalRecording(
  draft: HistoryDraft,
  history: Pick<AudioHistory, 'add' | 'reportSkipped' | 'getSnapshot'>,
  disposed: () => boolean,
): AudioHistoryMultipartSession {
  const parts = new Map<number, Blob>()
  let finalized = false
  return {
    id: draft.id,
    uploadPart: async (seq, blob) => {
      if (disposed() || finalized || blob.size === 0) return false
      parts.set(seq, blob)
      return true
    },
    finalize: async (status = 'complete', finalText) => {
      if (finalized) return null
      finalized = true
      const merged = await mergeWavBlobsLocally(parts)
      parts.clear()
      if (!merged) {
        if (status === 'complete') await history.reportSkipped()
        return null
      }
      await history.add({ ...draft, text: finalText ?? draft.text, status, format: 'wav', blob: merged })
      return history.getSnapshot().entries.find(item => item.id === draft.id) ?? null
    },
  }
}
