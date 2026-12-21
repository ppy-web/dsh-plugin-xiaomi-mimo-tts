import { archiveAudioUrl, type AudioHistoryEntry } from './audio-history.js'
import type { StudioTask } from '../../types/studio.js'

export function recentRecordings(entries: readonly AudioHistoryEntry[], tasks: readonly StudioTask[]) {
  const recordings = entries.map(entry => ({
    id: 'history:' + entry.id, time: entry.createdAt, entry, task: null,
  }))
  const finished = tasks.filter(task => task.status === 'completed').map(task => ({
    id: 'studio:' + task.id, time: task.completedAt ?? task.updatedAt, entry: null, task,
  }))
  return [...recordings, ...finished].sort((a, b) => b.time - a.time).slice(0, 3)
}

export type HistorySource = AudioHistoryEntry['source'] | 'all'

export type HistoryStatus = 'all' | 'complete' | 'incomplete'

export function filterAudioHistory(entries: readonly AudioHistoryEntry[], query: string, source: HistorySource, status: HistoryStatus = 'all'): AudioHistoryEntry[] {
  const needle = query.trim().toLocaleLowerCase()
  return entries
    .filter(entry => (source === 'all' || entry.source === source)
      && (status === 'all' || (status === 'complete') === (entry.status === 'complete'))
      && (entry.text.toLocaleLowerCase().includes(needle)
        || (entry.configLabel?.toLocaleLowerCase().includes(needle) ?? false)))
    .sort((a, b) => b.createdAt - a.createdAt)
}

export function historyFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
  return bytes < 1024 * 1024 ? `${bytes === 0 ? 0 : Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function historyTime(seconds: number): string {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  return `${Math.floor(value / 60).toString().padStart(2, '0')}:${(value % 60).toString().padStart(2, '0')}`
}

export class HistoryDownloads {
  private pending = new Map<string, ReturnType<typeof setTimeout>>()

  download(entry: AudioHistoryEntry): void {
    const filename = `mimo-${new Date(entry.createdAt).toISOString().replace(/[:.]/gu, '-')}-${entry.id.slice(0, 8)}.${entry.format}`
    if (entry.audioUrl) {
      const anchor = document.createElement('a')
      anchor.href = archiveAudioUrl(entry.id, undefined, true)
      anchor.download = filename
      try {
        document.body.appendChild(anchor)
        anchor.click()
      } finally {
        anchor.remove()
      }
      return
    }
    if (!entry.blob) throw new Error('archive-audio-unavailable')
    this.downloadBlob(entry.blob, filename)
  }

  downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    try {
      document.body.appendChild(anchor)
      anchor.click()
    } catch (error) {
      URL.revokeObjectURL(url)
      throw error
    } finally {
      anchor.remove()
    }
    this.pending.set(url, setTimeout(() => { URL.revokeObjectURL(url); this.pending.delete(url) }, 1000))
  }

  dispose(): void {
    for (const [url, timer] of this.pending) {
      clearTimeout(timer)
      URL.revokeObjectURL(url)
    }
    this.pending.clear()
  }
}
