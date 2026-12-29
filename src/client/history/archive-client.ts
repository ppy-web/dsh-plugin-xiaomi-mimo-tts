import {
  TTS_ARCHIVE_ALL_ROUTE,
  TTS_ARCHIVE_AUDIO_ROUTE,
  TTS_ARCHIVE_ENTRY_AUDIO_ROUTE,
  TTS_ARCHIVE_ENTRY_FINALIZE_ROUTE,
  TTS_ARCHIVE_ENTRY_PARTS_ROUTE,
  TTS_ARCHIVE_ENTRY_ROUTE,
  TTS_ARCHIVE_LIST_ROUTE,
  TTS_ARCHIVE_STATS_ROUTE,
  TTS_DESKTOP_WRITE_HEADER,
} from '../../constants.js'
import type { ArchiveFormat, ArchiveListResponse, ArchiveRecord, ArchiveStats } from '../../types/archive.js'
import { hostRoute } from '../host-route.js'
import type { AudioHistoryEntry, AudioHistoryInput, HistoryDraft } from './history-entry.js'

export function archiveAudioUrl(id: string, version?: number, download = false): string {
  const params = new URLSearchParams({ id })
  if (download) params.set('download', '1')
  else if (version !== undefined) params.set('v', String(version))
  return `${hostRoute(TTS_ARCHIVE_AUDIO_ROUTE)}?${params.toString()}`
}

export function recordToEntry(record: ArchiveRecord): AudioHistoryEntry {
  const audioUrl = record.bytes > 0 ? archiveAudioUrl(record.id, record.updatedAt) : undefined
  return {
    id: record.id,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    text: record.text,
    textLength: record.textLength,
    source: record.source,
    status: record.status,
    format: record.format,
    bytes: record.bytes,
    ...(record.durationMs !== undefined ? { durationMs: record.durationMs } : {}),
    ...(record.replyId !== undefined ? { replyId: record.replyId } : {}),
    ...(record.sessionId !== undefined ? { sessionId: record.sessionId } : {}),
    ...(record.messageId !== undefined ? { messageId: record.messageId } : {}),
    voiceRateApplied: record.voiceRateApplied,
    ...(record.configFingerprint !== undefined ? { configFingerprint: record.configFingerprint } : {}),
    ...(record.configLabel !== undefined ? { configLabel: record.configLabel } : {}),
    ...(record.partCount !== undefined ? { partCount: record.partCount } : {}),
    ...(record.engine !== undefined ? { engine: record.engine } : {}),
    ...(audioUrl !== undefined ? { audioUrl } : {}),
    getBlob: async () => {
      if (!audioUrl) throw new Error('archive-audio-unavailable')
      const response = await fetch(audioUrl)
      if (!response.ok) throw new Error(`archive-audio-${response.status}`)
      return response.blob()
    },
  }
}

export class RemoteArchiveUnavailableError extends Error {
  constructor(message = 'archive-remote-unavailable') { super(message) }
}

export class RemoteArchiveClient {
  private readonly writeHeaders = { [TTS_DESKTOP_WRITE_HEADER]: '1' }

  async list(): Promise<ArchiveRecord[]> {
    let response: Response
    try {
      response = await fetch(hostRoute(TTS_ARCHIVE_LIST_ROUTE))
    } catch {
      throw new RemoteArchiveUnavailableError()
    }
    if (response.status === 404 || response.status === 502 || response.status === 503) {
      throw new RemoteArchiveUnavailableError(`archive-list-${response.status}`)
    }
    if (!response.ok) throw new Error(`archive-list-${response.status}`)
    const data = await response.json() as ArchiveListResponse
    return Array.isArray(data.entries) ? data.entries : []
  }

  async lookupReply(replyId: string, signal?: AbortSignal): Promise<ArchiveRecord | null> {
    const url = `${hostRoute(TTS_ARCHIVE_ENTRY_ROUTE)}?replyId=${encodeURIComponent(replyId)}`
    let response: Response
    try {
      response = await fetch(url, signal ? { signal } : undefined)
    } catch (error) {
      if (signal?.aborted) throw error
      throw new RemoteArchiveUnavailableError()
    }
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`archive-entry-${response.status}`)
    return await response.json() as ArchiveRecord
  }

  async upsertEntry(body: Record<string, unknown>): Promise<ArchiveRecord> {
    let response: Response
    try {
      response = await fetch(hostRoute(TTS_ARCHIVE_ENTRY_ROUTE), {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...this.writeHeaders },
        body: JSON.stringify(body),
      })
    } catch {
      throw new RemoteArchiveUnavailableError()
    }
    if (response.status === 404) throw new RemoteArchiveUnavailableError('archive-entry-404')
    if (!response.ok) throw new Error(`archive-upsert-${response.status}`)
    const payload = await response.json() as { entry: ArchiveRecord }
    return payload.entry
  }

  async putAudio(id: string, format: ArchiveFormat, blob: Blob, status: 'complete' | 'partial' = 'complete'): Promise<{ entry: ArchiveRecord | null; skipped: boolean }> {
    const params = new URLSearchParams({ id, status })
    const contentType = format === 'mp3' ? 'audio/mpeg' : 'audio/wav'
    let response: Response
    try {
      response = await fetch(`${hostRoute(TTS_ARCHIVE_ENTRY_AUDIO_ROUTE)}?${params.toString()}`, {
        method: 'PUT',
        headers: { 'content-type': contentType, ...this.writeHeaders },
        body: blob,
      })
    } catch {
      throw new RemoteArchiveUnavailableError()
    }
    if (response.status === 404) throw new RemoteArchiveUnavailableError('archive-audio-404')
    if (response.status === 413) {
      const payload = await response.json().catch(() => ({})) as { entry?: ArchiveRecord }
      return { entry: payload.entry ?? null, skipped: true }
    }
    if (!response.ok) throw new Error(`archive-put-audio-${response.status}`)
    const payload = await response.json() as { entry: ArchiveRecord }
    return { entry: payload.entry, skipped: false }
  }

  async uploadPart(id: string, seq: number, blob: Blob): Promise<boolean> {
    const params = new URLSearchParams({ id, seq: String(seq) })
    const response = await fetch(`${hostRoute(TTS_ARCHIVE_ENTRY_PARTS_ROUTE)}?${params.toString()}`, {
      method: 'POST',
      headers: { 'content-type': 'audio/wav', ...this.writeHeaders },
      body: blob,
    })
    return response.ok
  }

  async finalize(id: string, status: 'complete' | 'partial' | 'failed', text?: string): Promise<{ entry: ArchiveRecord; skipped: boolean }> {
    const params = new URLSearchParams({ id })
    const response = await fetch(`${hostRoute(TTS_ARCHIVE_ENTRY_FINALIZE_ROUTE)}?${params.toString()}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...this.writeHeaders },
      body: JSON.stringify({ status, ...(text !== undefined ? { text } : {}) }),
    })
    if (!response.ok) throw new Error(`archive-finalize-${response.status}`)
    const payload = await response.json() as { entry: ArchiveRecord; skipped?: boolean }
    return { entry: payload.entry, skipped: payload.skipped === true }
  }

  async remove(id: string): Promise<void> {
    const response = await fetch(`${hostRoute(TTS_ARCHIVE_ENTRY_ROUTE)}?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: this.writeHeaders,
    })
    if (!response.ok && response.status !== 404) throw new Error(`archive-delete-${response.status}`)
  }

  async clear(): Promise<void> {
    const response = await fetch(hostRoute(TTS_ARCHIVE_ALL_ROUTE), {
      method: 'DELETE',
      headers: this.writeHeaders,
    })
    if (!response.ok) throw new Error(`archive-clear-${response.status}`)
  }

  async stats(): Promise<ArchiveStats | null> {
    try {
      const response = await fetch(hostRoute(TTS_ARCHIVE_STATS_ROUTE))
      if (!response.ok) return null
      return await response.json() as ArchiveStats
    } catch {
      return null
    }
  }
}

export async function saveRemoteAudio(remote: RemoteArchiveClient, draft: HistoryDraft, input: AudioHistoryInput, oversized: boolean) {
  const status = input.status ?? 'complete'
  const hasAudio = input.blob && input.blob.size > 0
  const entry = await remote.upsertEntry({
    ...draft,
    status: oversized ? 'partial' : hasAudio ? 'recording' : status,
    ...(!oversized && input.createdAt !== undefined ? { createdAt: input.createdAt } : {}),
    format: input.format,
    voiceRateApplied: draft.voiceRateApplied === true,
  })
  if (oversized || !hasAudio || !input.blob) return { entry: recordToEntry(entry), skipped: oversized }
  const uploaded = await remote.putAudio(entry.id, input.format, input.blob, status === 'partial' ? 'partial' : 'complete')
  return { entry: recordToEntry(uploaded.entry ?? entry), skipped: uploaded.skipped }
}
