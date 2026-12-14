import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
interface StaticAssetBase { path: string; contentType: string; description: string }
type StaticAssetOptions = StaticAssetBase & ({ data: Buffer; fileUrl?: undefined } | { fileUrl: URL; data?: undefined })
interface LoadedAsset { data: Buffer; etag: string }
function withEtag(data: Buffer): LoadedAsset { return { data, etag: `"${createHash('sha256').update(data).digest('hex').slice(0, 16)}"` } }
export function createStaticAssetHandler(options: StaticAssetOptions) {
  let loaded: LoadedAsset | null = options.data ? withEtag(options.data) : null; let pending: Promise<LoadedAsset> | null = null
  const resolveAsset = (): Promise<LoadedAsset> => {
    if (loaded !== null) return Promise.resolve(loaded)
    if (pending === null) { pending = readFile(options.fileUrl!).then( data => (loaded = withEtag(data)), error => { pending = null; throw error }) } return pending
  }
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; res.setHeader('allow', 'GET, HEAD'); res.end(); return } let asset: LoadedAsset
    try { asset = await resolveAsset() } catch { if (!res.destroyed && !res.writableEnded) { res.statusCode = 404; res.end() } return } if (res.destroyed || res.writableEnded) return
    const versioned = new URL(req.url ?? '/', 'http://localhost').searchParams.has('v'); res.setHeader('etag', asset.etag)
    res.setHeader('cache-control', versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=3600, must-revalidate'); res.setHeader('x-content-type-options', 'nosniff')
    if (req.headers?.['if-none-match'] === asset.etag) { res.statusCode = 304; res.end(); return } res.statusCode = 200; res.setHeader('content-type', options.contentType)
    res.setHeader('content-length', String(asset.data.byteLength)); res.end(req.method === 'HEAD' ? undefined : asset.data)
  }
}
export function registerStaticAsset(ctx: Context, options: StaticAssetOptions): void {
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: options.path, handler: createStaticAssetHandler(options) }), `xiaomi-mimo-tts: ${options.description}`)
}
