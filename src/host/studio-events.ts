import { once } from 'node:events'
import type { ServerResponse } from 'node:http'
import type { SpeechStudioService } from '../host-api.js'

/** Share serialized snapshots between windows, with at most one pending update per slow subscriber. */
export function studioEvents(studio: SpeechStudioService) {
  const connections = new Set<() => void>()
  const listeners = new Set<() => void>()
  type Frame = { instance: string; revision: number; data: string }
  const frames = new Map<string, Promise<Frame>>()
  const unsubscribe = studio.subscribe(() => {
    frames.clear()
    for (const schedule of listeners) schedule()
  })

  function frame(instance: string, revision: number): Promise<Frame> {
    const key = instance + '/' + revision
    const cached = frames.get(key)
    if (cached) return cached
    const result = studio.eventSnapshot(instance, revision).then(snapshot => ({
      instance: snapshot.instanceId!, revision: snapshot.revision, data: `data: ${JSON.stringify(snapshot)}\n\n`,
    }))
    if (frames.size >= 4) frames.clear()
    frames.set(key, result)
    void result.catch(() => frames.delete(key))
    return result
  }

  function connect(res: ServerResponse, query: URLSearchParams): void {
    const progress = query.get('progress') === '1'
    let instance = progress ? query.get('instance') ?? '' : ''
    let revision = progress ? Number(query.get('revision')) || 0 : 0
    const controller = new AbortController()
    const { signal } = controller
    let dirty = false, sending = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const heartbeat = setInterval(() => {
      if (!sending && !res.destroyed && !res.writableNeedDrain) res.write(': ping\n\n')
    }, 25000)
    heartbeat.unref()
    function close(): void {
      controller.abort()
      clearTimeout(timer)
      clearInterval(heartbeat)
      listeners.delete(schedule)
      connections.delete(close)
      if (!connections.size) frames.clear()
      res.off('close', close)
      if (!res.destroyed && !res.writableEnded) res.end()
    }
    function schedule(): void {
      dirty = true
      if (timer || sending) return
      timer = setTimeout(() => { timer = undefined; void push() }, 120)
    }
    async function push(): Promise<void> {
      sending = true
      dirty = false
      try {
        const next = await frame(instance, revision)
        if (signal.aborted || res.destroyed) return
        if (progress) { instance = next.instance; revision = next.revision }
        if (!res.write(next.data)) await once(res, 'drain', { signal })
      } catch {
        if (!signal.aborted) close()
      } finally {
        sending = false
        if (dirty && !signal.aborted) schedule()
      }
    }
    listeners.add(schedule)
    connections.add(close)
    res.once('close', close)
    void push()
  }
  return {
    connect,
    get size() { return connections.size },
    dispose() { unsubscribe(); for (const close of connections) close() },
  }
}
