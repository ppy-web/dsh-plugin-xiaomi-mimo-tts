import { timingSafeEqual } from 'node:crypto'
import { open, readFile } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { SpeechRequest, SpeechStudioService, SpeechSynthesisService, StudioLineInput, StudioRoleInput } from '../host-api.js'
import { MAX_STUDIO_REQUEST_BODY_BYTES, TTS_CAPABILITIES_ROUTE, TTS_DOWNLOAD_ROUTE, TTS_EXPORT_ROUTE, TTS_OPEN_STUDIO_ROUTE, TTS_OPEN_SYNTHESIZE_ROUTE } from '../constants.js'
import { AudioDownloads } from './audio-downloads.js'
import { isJsonContentType, json, methodAllowed as method } from './http.js'
import { TtsProviderError } from './provider-error.js'
import { readJsonObject, sendRouteError } from './route-kit.js'
import { SPEECH_FILE_TTL_MS, writeSpeechArtifact } from './speech-files.js'
const ALLOWED_SPEECH_FIELDS = new Set([ 'text', 'provider', 'engineRevision', 'model', 'voice', 'voiceDesignPrompt', 'speechInstruction', 'voiceRate', 'format', 'maxDurationMs'])
const ALLOWED_STUDIO_FIELDS = new Set([
  'action', 'id', 'roleId', 'scriptId', 'taskId', 'lineIndex', 'name', 'color', 'provider', 'configurationId', 'model', 'voice', 'voiceDesignPrompt', 'speechInstruction', 'voiceRate', 'title', 'description', 'text', 'defaultNarratorName', 'lines', 'autoStart',
])
const str = (input: Record<string, unknown>, key: string): string => (typeof input[key] === 'string' ? input[key] : '')
const optStr = (input: Record<string, unknown>, key: string): Record<string, string> => (typeof input[key] === 'string' ? { [key]: input[key] } : {})
function authorize(req: IncomingMessage, res: ServerResponse, token: string): boolean {
  const origin = req.headers.origin
  if (origin !== undefined) {
    let ok = false; try { const parsed = new URL(origin); ok = ['http:', 'https:'].includes(parsed.protocol) && parsed.host === req.headers.host } catch {}
    if (!ok) { json(res, 403, { error: 'cross-origin-denied' }); return false }
  }
  const fetchSite = req.headers['sec-fetch-site']; if (fetchSite === 'cross-site' || fetchSite === 'same-site') { json(res, 403, { error: 'cross-origin-denied' }); return false }
  const expected = Buffer.from(token.trim()); if (expected.length === 0) { json(res, 503, { error: 'open-api-disabled' }); return false }
  const actual = Buffer.from(req.headers.authorization?.match(/^Bearer (.+)$/iu)?.[1] ?? ''); if (actual.length === expected.length && timingSafeEqual(actual, expected)) return true
  res.setHeader('www-authenticate', 'Bearer'); json(res, 401, { error: 'open-api-unauthorized' }); return false
}
async function readSpeechRequestBody(req: IncomingMessage): Promise<SpeechRequest> {
  const input = await readJsonObject(req); if (Object.keys(input).some(key => !ALLOWED_SPEECH_FIELDS.has(key))) throw new TtsProviderError('unknown-request-field', undefined, 400)
  if (input.format !== undefined && !['mp3', 'wav', 'silk'].includes(input.format as string)) throw new TtsProviderError('invalid-audio-format', undefined, 400)
  return input as unknown as SpeechRequest
}
async function runWithAbort(
  req: IncomingMessage, res: ServerResponse, controllers: Set<AbortController>,
  fallbackCode: 'speech-export-failed' | 'speech-synthesis-failed', work: (signal: AbortSignal) => Promise<void>,
): Promise<void> {
  if (!isJsonContentType(req)) { json(res, 415, { error: 'json-required' }); return } const controller = new AbortController(); controllers.add(controller)
  const abort = () => controller.abort(); req.once('aborted', abort); res.once('close', abort)
  try { await work(controller.signal) } catch (error) {
    if (!res.destroyed && !res.writableEnded) {
      if (controller.signal.aborted) json(res, 503, { error: 'speech-service-disposed' })
      else json(res, error instanceof TtsProviderError ? error.status : 502, { error: error instanceof TtsProviderError ? error.code : fallbackCode })
    }
  } finally { controllers.delete(controller); req.off('aborted', abort); res.off('close', abort) }
}
export async function synthesizeToHttpResponse(
  req: IncomingMessage, res: ServerResponse, controllers: Set<AbortController>, synthesis: Pick<SpeechSynthesisService, 'synthesize'>,
): Promise<void> {
  await runWithAbort(req, res, controllers, 'speech-synthesis-failed', async (signal) => {
    const audio = await synthesis.synthesize({ ...(await readSpeechRequestBody(req)), signal }); if (signal.aborted) throw new TtsProviderError('speech-service-disposed', undefined, 503)
    res.statusCode = 200; res.setHeader('content-type', audio.contentType); res.setHeader('content-length', audio.data.length); res.setHeader('cache-control', 'no-store')
    res.setHeader('x-content-type-options', 'nosniff'); res.end(audio.data)
  })
}
export function registerOpenApiRoutes(ctx: Context, currentToken: () => string, downloads = new AudioDownloads()): void {
  const controllers = new Set<AbortController>()
  ctx.effect(() => {
    const timer = setInterval(() => { void downloads.sweep().catch(() => ctx.logger.warn('Speech download cleanup failed.')) }, 60 * 60 * 1000); timer.unref()
    return async () => { clearInterval(timer); for (const c of controllers) c.abort(); await downloads.dispose() }
  })
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: TTS_CAPABILITIES_ROUTE, auth: 'anonymous',
    handler(req, res) {
      if (!method(req, res, ['GET']) || !authorize(req, res, currentToken())) return; const capabilities = ctx.speechSynthesis.capabilities()
      json(res, 200, { ...capabilities, http: { formats: capabilities.formats.filter(f => f !== 'silk'), exportFormats: capabilities.formats, downloadTtlMs: SPEECH_FILE_TTL_MS } })
    },
  }))
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: TTS_EXPORT_ROUTE, auth: 'anonymous',
    async handler(req, res) {
      if (!method(req, res, ['POST']) || !authorize(req, res, currentToken())) return
      await runWithAbort(req, res, controllers, 'speech-export-failed', async (signal) => {
        const artifact = await ctx.speechSynthesis.exportAudio({ ...(await readSpeechRequestBody(req)), signal })
        if (signal.aborted) { await artifact.remove(); throw new TtsProviderError('speech-service-disposed', undefined, 503) } const download = await downloads.publish(artifact)
        if (signal.aborted) { await downloads.revoke(download.audioId); throw new TtsProviderError('speech-service-disposed', undefined, 503) } json(res, 201, download)
      })
    },
  }))
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: TTS_OPEN_SYNTHESIZE_ROUTE, auth: 'anonymous',
    async handler(req, res) { if (!method(req, res, ['POST']) || !authorize(req, res, currentToken())) return; await synthesizeToHttpResponse(req, res, controllers, ctx.speechSynthesis) },
  }))
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix', path: TTS_DOWNLOAD_ROUTE, auth: 'anonymous',
    async handler(req, res) {
      if (!method(req, res, ['GET', 'HEAD'])) return; const pathname = new URL(req.url ?? '/', 'http://localhost').pathname; const prefix = `${TTS_DOWNLOAD_ROUTE}/`
      const idx = pathname.lastIndexOf(prefix); const audioId = idx === -1 ? '' : pathname.slice(idx + prefix.length)
      if (!/^[a-f0-9]{64}$/u.test(audioId)) { json(res, 404, { error: 'audio-not-found' }); return }
      try {
        const artifact = await downloads.get(audioId); if (!artifact) { json(res, 404, { error: 'audio-not-found' }); return } const file = await open(artifact.path, 'r')
        try {
          const info = await file.stat(); res.setHeader('content-type', artifact.contentType); res.setHeader('content-length', info.size)
          res.setHeader('content-disposition', `attachment; filename="speech-${audioId}.${artifact.format}"`); res.setHeader('cache-control', 'no-store')
          res.setHeader('referrer-policy', 'no-referrer'); res.setHeader('x-content-type-options', 'nosniff')
          if (req.method === 'HEAD') res.end(); else await pipeline(file.createReadStream({ autoClose: false }), res)
        } finally { await file.close() }
      } catch (error) {
        if (res.destroyed || res.writableEnded) return; if (res.headersSent) { res.destroy(); return } const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
        json(res, missing ? 404 : 500, { error: missing ? 'audio-not-found' : 'audio-download-failed' })
      }
    },
  }))
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: TTS_OPEN_STUDIO_ROUTE, auth: 'anonymous',
    async handler(req, res) {
      if (!method(req, res, ['GET', 'POST']) || !authorize(req, res, currentToken())) return
      const studio = (typeof ctx.get === 'function' ? ctx.get('speechStudio') : undefined) as SpeechStudioService | undefined
      if (!studio) { json(res, 503, { error: 'studio-unavailable' }); return }
      try {
        if (req.method === 'GET') {
          const params = new URL(req.url ?? '/', 'http://localhost').searchParams; const requestId = params.get('requestId')
          if (requestId !== null) {
            if (params.has('taskId')) throw new TtsProviderError('invalid-request', undefined, 400); json(res, 200, { request: await studio.getDirectorRequest(requestId) }); return
          }
          const taskId = params.get('taskId')?.trim(); const snap = await studio.snapshot()
          if (taskId) { const task = snap.tasks.find(item => item.id === taskId); if (!task) { json(res, 404, { error: 'studio-task-not-found' }); return } json(res, 200, { task }); return }
          const { storageRoot: _storageRoot, ...publicSnap } = snap; json(res, 200, publicSnap); return
        }
        if (!isJsonContentType(req)) { json(res, 415, { error: 'json-required' }); return } const input = await readJsonObject(req, { limit: MAX_STUDIO_REQUEST_BODY_BYTES })
        if (Object.keys(input).some(key => !ALLOWED_STUDIO_FIELDS.has(key))) throw new TtsProviderError('unknown-request-field', undefined, 400); const action = str(input, 'action')
        if (action === 'save-role') {
          json(res, 200, { role: await studio.saveRole({
            ...optStr(input, 'id'), name: str(input, 'name'), ...optStr(input, 'color'), provider: input.provider as StudioRoleInput['provider'], ...optStr(input, 'configurationId'), ...optStr(input, 'model'), ...optStr(input, 'voice'), ...optStr(input, 'voiceDesignPrompt'), ...optStr(input, 'speechInstruction'), ...(typeof input.voiceRate === 'number' ? { voiceRate: input.voiceRate } : {}),
          }) })
        } else if (action === 'delete-role') { const roleId = str(input, 'roleId'); await studio.deleteRole(roleId); json(res, 200, { deleted: roleId }) } else if (action === 'save-script') {
          json(res, 200, { script: await studio.saveScript({ ...optStr(input, 'id'), title: str(input, 'title'), ...optStr(input, 'description'), lines: Array.isArray(input.lines) ? input.lines as StudioLineInput[] : [] }) })
        } else if (action === 'import-script') {
          json(res, 200, await studio.importScript({ ...optStr(input, 'id'), title: str(input, 'title'), ...optStr(input, 'description'), text: str(input, 'text'), ...optStr(input, 'defaultNarratorName') }))
        } else if (action === 'delete-script') { const scriptId = str(input, 'scriptId'); await studio.deleteScript(scriptId); json(res, 200, { deleted: scriptId }) } else if (action === 'start-task') {
          json(res, 201, { task: await studio.startTask({
            ...optStr(input, 'scriptId'), ...optStr(input, 'title'), ...(Array.isArray(input.lines) ? { lines: input.lines as StudioLineInput[] } : {}),
            ...(typeof input.autoStart === 'boolean' ? { autoStart: input.autoStart } : {}),
          }) })
        } else if (action === 'pause-task') { json(res, 200, { task: await studio.pauseTask(str(input, 'taskId')) }) }
        else if (action === 'resume-task') { json(res, 200, { task: await studio.resumeTask(str(input, 'taskId')) }) }
        else if (action === 'cancel-task') { json(res, 200, { task: await studio.cancelTask(str(input, 'taskId')) }) }
        else if (action === 'delete-task') { const taskId = str(input, 'taskId'); await studio.deleteTask(taskId); json(res, 200, { deleted: taskId }) } else if (action === 'export-task-audio') {
          const audio = await studio.getTaskAudioFile(str(input, 'taskId'))
          const artifact = await writeSpeechArtifact({
            data: await readFile(audio.path), text: audio.task.title, provider: 'xiaomi', format: 'wav', contentType: 'audio/wav',
            ...(audio.task.durationMs === undefined ? {} : { durationMs: audio.task.durationMs }),
          })
          json(res, 201, await downloads.publish(artifact))
        } else { throw new TtsProviderError('invalid-request', undefined, 400) }
      } catch (error) { sendRouteError(res, error, 'studio-operation-failed') }
    },
  }))
}
