import type { ServerResponse } from 'node:http'

/** Coalesce superseded state while the socket drains. A large first frame is valid. */
export function stateWriter(res: ServerResponse) {
  const pending = new Map<string, () => string>()
  let blocked = false
  function flush(): void {
    blocked = false
    for (const [key, frame] of pending) {
      if (res.destroyed || res.writableEnded) return
      pending.delete(key)
      if (!res.write(frame())) {
        blocked = true
        res.once('drain', flush)
        return
      }
    }
  }
  return {
    send(key: string, frame: () => string) {
      if (res.destroyed || res.writableEnded) return
      pending.set(key, frame)
      if (!blocked) flush()
    },
    dispose() {
      res.off('drain', flush)
      pending.clear()
    },
  }
}
