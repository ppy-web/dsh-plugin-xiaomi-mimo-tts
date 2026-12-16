import type { Context } from '@deepseek-ai/cordis'
import { openNativePath } from '@deepseek-ai/dsh-native-command'
import { lstat, mkdir, open, readdir } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createStaticAssetHandler } from './assets.js'
import { CALL_ASR_ROUTE, CALL_LIVE2D_DIRECTORY_ROUTE, CALL_LIVE2D_MODEL_ROUTE, CALL_LIVE2D_MODELS_ROUTE, CALL_MAX_SECONDS, CALL_WHALE_ROUTE } from '../constants.js'
import { hostRecognizer } from '../passport/recognition.js'
import { json, methodAllowed, sameOriginRequest } from './http.js'
import { prepareSpeechData, SPEECH_DATA_ROOT } from './speech-data.js'

const MAX_BYTES = CALL_MAX_SECONDS * 32000
const MODEL_MAX_BYTES = 256 * 1024 * 1024
export const CALL_LIVE2D_DIRECTORY = join(SPEECH_DATA_ROOT, 'livliv')
export function registerCallRoutes(
  ctx: Context,
  enabled: () => boolean,
  subscribe: (update: () => void) => () => void,
  whale: URL,
  live2d: URL = pathToFileURL(join(CALL_LIVE2D_DIRECTORY, 'kujira.livliv')),
): void {
  ctx.effect(() => {
    let remove: (() => void) | undefined
    const update = () => {
      if (!enabled()) { remove?.(); remove = undefined; return }
      if (remove) return
      const whaleAsset = { path: CALL_WHALE_ROUTE, fileUrl: whale, contentType: 'image/webp', description: 'WhaleTalk call expressions' }
      const offWhale = ctx.webServer.register({ kind: 'exact', path: whaleAsset.path, handler: createStaticAssetHandler(whaleAsset) })
      let offLive2d: (() => void) | undefined
      let offModels: (() => void) | undefined
      let offDirectory: (() => void) | undefined
      try {
        offLive2d = ctx.webServer.register({ kind: 'exact', path: CALL_LIVE2D_MODEL_ROUTE, handler: createCallModelHandler(live2d) })
        offModels = ctx.webServer.register({ kind: 'exact', path: CALL_LIVE2D_MODELS_ROUTE, handler: createCallModelsHandler(dirname(fileURLToPath(live2d))) })
        offDirectory = ctx.webServer.register({ kind: 'exact', path: CALL_LIVE2D_DIRECTORY_ROUTE, auth: 'required', handler: createCallModelDirectoryHandler({ directory: dirname(fileURLToPath(live2d)) }) })
        const offRecognition = registerCallRecognition(ctx)
        remove = () => { offRecognition(); offDirectory?.(); offModels?.(); offLive2d?.(); offWhale() }
      } catch (error) { offDirectory?.(); offModels?.(); offLive2d?.(); offWhale(); throw error }
    }
    update()
    const unsubscribe = subscribe(update)
    return () => { unsubscribe(); remove?.() }
  }, 'xiaomi-mimo-tts: voice call routes')
}

function isModelName(name: string): boolean {
  return name.length > 7 && name.length <= 255 && /\.livliv$/iu.test(name) && !/[\\/\u0000-\u001f]/u.test(name)
}

async function listCallModels(directory: string): Promise<string[]> {
  let entries
  try { entries = await readdir(directory, { withFileTypes: true }) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  return entries.filter(entry => entry.isFile() && isModelName(entry.name)).map(entry => entry.name)
    .sort((a, b) => a === b ? 0 : a === 'kujira.livliv' ? -1 : b === 'kujira.livliv' ? 1 : a < b ? -1 : 1)
}

export function createCallModelsHandler(directory: string = CALL_LIVE2D_DIRECTORY) {
  return async (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse): Promise<void> => {
    if (!methodAllowed(req, res, ['GET'])) return
    if (!sameOriginRequest(req)) return json(res, 403, { error: 'cross-origin-denied' })
    try { json(res, 200, { directory, models: await listCallModels(directory) }) }
    catch { json(res, 500, { error: 'model-list-failed' }) }
  }
}

export function createCallModelDirectoryHandler(options: {
  directory?: string
  prepare?: (directory: string) => Promise<void>
  launch?: (directory: string) => Promise<void>
} = {}) {
  const directory = options.directory ?? CALL_LIVE2D_DIRECTORY
  const prepare = options.prepare ?? prepareSpeechData
  const launch = options.launch ?? (path => openNativePath(path, AbortSignal.timeout(10000)))
  return async (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, peer?: { principal: { kind: string } }): Promise<void> => {
    if (!methodAllowed(req, res, ['POST'])) return
    if (peer?.principal.kind !== 'owner' || !sameOriginRequest(req, true)) return json(res, 403, { error: 'forbidden' })
    try {
      await prepare(directory)
      await mkdir(directory, { recursive: true })
      await launch(directory)
      json(res, 200, { ok: true })
    } catch { json(res, 500, { error: 'open-directory-failed' }) }
  }
}

export function createCallModelHandler(file: URL) {
  const directory = dirname(fileURLToPath(file))
  return async (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse): Promise<void> => {
    if (!methodAllowed(req, res, ['GET', 'HEAD'])) return
    if (!sameOriginRequest(req)) return json(res, 403, { error: 'cross-origin-denied' })
    res.setHeader('cache-control', 'no-store')
    res.setHeader('x-dsh-model-directory', encodeURIComponent(directory))
    try {
      const params = new URL(req.url ?? '/', 'http://localhost').searchParams
      const names = params.getAll('name')
      if (names.length > 1 || (names.length && !isModelName(names[0]!))) { res.statusCode = 400; res.end(); return }
      const models = await listCallModels(directory)
      const name = names[0] ?? models[0]
      if (!name || !models.includes(name)) { res.statusCode = 404; res.end(); return }
      const modelPath = join(directory, name)
      if (!(await lstat(modelPath)).isFile()) { res.statusCode = 404; res.end(); return }
      const handle = await open(modelPath, 'r')
      try {
        const info = await handle.stat()
        if (!info.isFile() || info.size > MODEL_MAX_BYTES || !await hasZipEnvelope(handle, info.size)) { res.statusCode = 422; res.end(); return }
        res.statusCode = 200
        res.setHeader('content-type', 'application/octet-stream')
        res.setHeader('x-content-type-options', 'nosniff')
        res.setHeader('content-length', String(info.size))
        if (req.method === 'HEAD') res.end()
        else await pipeline(handle.createReadStream({ start: 0, end: info.size - 1, autoClose: false }), res)
      } finally { await handle.close() }
    } catch (error) {
      if (!res.headersSent) { res.statusCode = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 500; res.end() }
      else if (!res.destroyed) res.destroy()
    }
  }
}

// LivLiv packages are ZIP files; the player validates the manifest and contents.
async function hasZipEnvelope(file: FileHandle, size: number): Promise<boolean> {
  if (size < 26) return false
  const header = Buffer.alloc(4)
  if ((await file.read(header, 0, 4, 0)).bytesRead !== 4 || header.readUInt32LE(0) !== 0x04034b50) return false
  const tailSize = Math.min(size, 65557)
  const tail = Buffer.alloc(tailSize)
  if ((await file.read(tail, 0, tailSize, size - tailSize)).bytesRead !== tailSize) return false
  let offset = tail.length - 22
  while (offset >= 0 && tail.readUInt32LE(offset) !== 0x06054b50) offset -= 1
  if (offset < 0) return false
  const entries = tail.readUInt16LE(offset + 10)
  const directorySize = tail.readUInt32LE(offset + 12)
  const directoryOffset = tail.readUInt32LE(offset + 16)
  return entries > 0 && entries <= 2048 && directorySize >= 46 && directoryOffset + directorySize <= size - tailSize + offset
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
