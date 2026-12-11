import type { IncomingMessage, ServerResponse } from 'node:http'
import { TTS_QQ_MEME_PACKS_ROUTE } from '../constants.js'
import { isJsonContentType, json, readJsonBody, sameOriginRequest } from './http.js'
import { TtsProviderError } from './provider-error.js'
import type { QqbotMemeStore } from './qqbot-meme-store.js'

interface WebServerHost {
  webServer: {
    register(route: {
      kind: 'exact'
      path: string
      handler(req: IncomingMessage, res: ServerResponse): Promise<void> | void
    }): () => void
  }
  effect(callback: () => () => void, label?: string): void
}

export async function handleMemePacksRequest(req: IncomingMessage, res: ServerResponse, store: QqbotMemeStore): Promise<void> {
  if (!sameOriginRequest(req, req.method === 'POST')) {
    json(res, 403, { error: 'cross-origin-denied' })
    return
  }
  if (req.method === 'GET') {
    json(res, 200, store.snapshot())
    return
  }
  if (req.method !== 'POST') {
    res.setHeader('allow', 'GET, POST')
    json(res, 405, { error: 'method-not-allowed' })
    return
  }
  if (!isJsonContentType(req)) {
    json(res, 415, { error: 'unsupported-media-type' })
    return
  }

  try {
    const body = await readJsonBody(req, 16 * 1024) as { action?: unknown; packId?: unknown }
    const action = typeof body?.action === 'string' ? body.action : ''
    const packId = typeof body?.packId === 'string' ? body.packId : undefined

    if (action === 'check') {
      json(res, 200, await store.checkCatalog())
      return
    }
    if (action === 'install') {
      json(res, 202, store.startInstall(packId))
      return
    }
    if (action === 'cancel') {
      json(res, 200, store.cancelInstall())
      return
    }
    if (action === 'remove') {
      json(res, 200, await store.remove())
      return
    }
    json(res, 400, { error: 'invalid-pack-action' })
  } catch (error) {
    if (error instanceof TtsProviderError) {
      json(res, error.status, { error: error.code, snapshot: store.snapshot() })
      return
    }
    const large = error instanceof Error && error.message === 'request-body-too-large'
    json(res, large ? 413 : 400, { error: large ? 'request-body-too-large' : 'pack-request-failed' })
  }
}

export function registerQqbotMemeRoutes(host: WebServerHost, store: QqbotMemeStore): void {
  host.effect(() => host.webServer.register({
    kind: 'exact',
    path: TTS_QQ_MEME_PACKS_ROUTE,
    handler: (req, res) => handleMemePacksRequest(req, res, store),
  }), 'dsh-xiaomi-tts: QQ meme packs route')
}
