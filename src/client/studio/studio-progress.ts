import type { StudioProgress, StudioSnapshot, StudioTaskLine } from '../../types/studio.js'

export function mergeStudioProgress(current: StudioSnapshot, update: StudioProgress): StudioSnapshot {
  const { instanceId, revision, progress, storageBytes } = update
  if (instanceId !== current.instanceId || !Number.isSafeInteger(revision)) throw new Error('studio-refresh-required')
  if (revision <= current.revision) return current
  const task = current.tasks.find(task => task.id === progress?.id)
  if (!progress || !task || task.lines.length !== progress.lines.length) throw new Error('studio-refresh-required')
  const lines = progress.lines.map((patch, index) => {
    const line = task.lines[index]!
    if (line.status === patch.status && line.errorCode === patch.errorCode && line.startMs === patch.startMs &&
      line.endMs === patch.endMs && line.durationMs === patch.durationMs) return line
    const next: StudioTaskLine = { ...line }
    delete next.errorCode
    delete next.startMs
    delete next.endMs
    delete next.durationMs
    return { ...next, ...patch }
  })
  return { ...current, revision, storageBytes, tasks: current.tasks.map(item => item === task ? { ...progress, lines } : item) }
}
