import type { Context } from '@deepseek-ai/cordis'
import { createStaticAssetHandler } from './assets.js'
import { CALL_ASR_ROUTE, CALL_MAX_SECONDS, CALL_WHALE_ROUTE } from '../constants.js'
import { hostRecognizer } from '../passport/recognition.js'
import { json, methodAllowed, sameOriginRequest } from './http.js'

const MAX_BYTES = CALL_MAX_SECONDS * 32000
export function registerCallRoutes(ctx: Context, enabled: () => boolean, subscribe: (update: () => void) => () => void, whale: URL): void {
  ctx.effect(() => {
    let remove: (() => void) | undefined
    const update = () => {
      if (!enabled()) { remove?.(); remove = undefined; return }
      if (remove) return
      const asset = { path: CALL_WHALE_ROUTE, fileUrl: whale, contentType: 'image/webp', description: 'WhaleTalk call expressions' }
      const offAsset = ctx.webServer.register({ kind: 'exact', path: asset.path, handler: createStaticAssetHandler(asset) })
      try {
        const offRecognition = registerCallRecognition(ctx)
        remove = () => { offRecognition(); offAsset() }
      } catch (error) { offAsset(); throw error }
    }
    update()
    const unsubscribe = subscribe(update)
    return () => { unsubscribe(); remove?.() }
  }, 'xiaomi-mimo-tts: voice call routes')
}

function registerCallRecognition(ctx: Context): () => void {
  const pending = new Set<AbortController>()
  const unregister = ctx.webServer.register({
    kind: 'exact', path: CALL_ASR_ROUTE, async handler(req, res) {
      if (!methodAllowed(req, res, ['GET', 'POST'])) return
      if (!sameOriginRequest(req, req.method === 'POST')) return json(res, 403, { error: 'cross-origin-denied' })
      const recognizer = hostRecognizer(ctx.get('speechToText'))
      try { recognizer.check() } catch { return json(res, 503, { error: 'unavailable' }) }
      if (req.method === 'GET') return json(res, 200, { ready: true })
      if (req.headers['content-type'] !== 'application/octet-stream') return json(res, 415, { error: 'invalid-format' })
      if (pending.size >= 4) return json(res, 429, { error: 'busy' })
      const controller = new AbortController()
      const cancel = () => controller.abort()
      controller.signal.addEventListener('abort', () => { if (!req.complete) req.destroy() }, { once: true })
      pending.add(controller)
      const timeout = setTimeout(cancel, 45000)
      res.once('close', cancel)
      const input = recognizer.create(controller.signal, MAX_BYTES)
      try {
        let bytes = 0
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          bytes += chunk.length
          if (bytes > MAX_BYTES) { req.resume(); return json(res, 413, { error: 'too-long' }) }
          input.append(chunk)
        }
        if (!bytes || bytes % 2) return json(res, 400, { error: 'invalid-audio' })
        const text = await input.finish()
        if (!res.destroyed) json(res, 200, { text })
      } catch {
        if (!res.destroyed) json(res, controller.signal.aborted ? 504 : 502, { error: 'recognition-failed' })
      } finally {
        clearTimeout(timeout)
        res.off('close', cancel)
        pending.delete(controller)
        input.cancel()
      }
    },
  })
  return () => {
    unregister()
    for (const controller of pending) controller.abort()
  }
}
