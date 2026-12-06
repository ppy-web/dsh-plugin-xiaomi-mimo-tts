import { open } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { MAX_STUDIO_REQUEST_BODY_BYTES, TTS_STUDIO_AUDIO_ROUTE, TTS_STUDIO_EVENTS_ROUTE, TTS_STUDIO_PREVIEW_ROUTE, TTS_STUDIO_ROLES_ROUTE, TTS_STUDIO_SCRIPTS_ROUTE, TTS_STUDIO_STATE_ROUTE, TTS_STUDIO_TASKS_ROUTE } from '../constants.js'
import type { StudioLineInput, StudioRoleInput } from '../host-api.js'
import { isJsonContentType, json, methodAllowed, sameOriginRequest } from './http.js'
import { TtsProviderError } from './provider-error.js'
import { readJsonObject, registerSameOriginRoute, sendRouteError } from './route-kit.js'
const readStudioBody = (req: IncomingMessage) => readJsonObject(req, { limit: MAX_STUDIO_REQUEST_BODY_BYTES })
const queryId = (req: IncomingMessage, key = 'id'): string => new URL(req.url ?? '/', 'http://localhost').searchParams.get(key)?.trim() ?? ''
function safeDownloadFilename(title: string, taskId: string): string {
  const cleaned = title.replace(/[\r\n"\\/:*?<>|]+/gu, '-').trim().slice(0, 48) || `studio-${taskId.slice(0, 8)}`
  return `attachment; filename="studio-${taskId.slice(0, 8)}.wav"; filename*=UTF-8''${encodeURIComponent(`${cleaned}.wav`)}`
}
function parseByteRange(header: string | undefined, size: number): { start: number; end: number } | 'invalid' | null {
  if (!header) return null; const match = header.match(/^bytes=(\d*)-(\d*)$/u); if (!match || (!match[1] && !match[2])) return 'invalid'
  const start = !match[1] ? (Number.isSafeInteger(Number(match[2])) && Number(match[2]) > 0 ? Math.max(0, size - Number(match[2])) : -1) : Number(match[1])
  const end = match[1] && match[2] ? Number(match[2]) : size - 1
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) return 'invalid'; return { start, end: Math.min(size - 1, end) }
}
export function registerStudioRoutes(ctx: Context): void {
  const studio = ctx.speechStudio
  registerSameOriginRoute(ctx, {
    path: TTS_STUDIO_STATE_ROUTE, methods: ['GET'], description: 'xiaomi-mimo-tts: studio state route', fallbackError: 'studio-operation-failed',
    async handler(_req, res) { json(res, 200, await studio.snapshot()) },
  })
  ctx.effect(() => {
    const connections = new Set<() => void>()
    const unregister = ctx.webServer.register({
      kind: 'exact', path: TTS_STUDIO_EVENTS_ROUTE,
      async handler(req, res) {
        if (!sameOriginRequest(req)) { json(res, 403, { error: 'cross-origin-denied' }); return } if (!methodAllowed(req, res, ['GET'])) return; res.statusCode = 200
        res.setHeader('content-type', 'text/event-stream; charset=utf-8'); res.setHeader('cache-control', 'no-cache, no-store'); res.setHeader('connection', 'keep-alive')
        res.flushHeaders?.(); let closed = false; let timer: ReturnType<typeof setTimeout> | null = null
        const push = async () => {
          if (closed || res.destroyed || res.writableEnded) return
          try { const snap = await studio.snapshot(); if (!closed && !res.destroyed && !res.writableEnded) res.write(`data: ${JSON.stringify(snap)}\n\n`) } catch { /* ignore transient snapshot errors */ }
        }
        const schedulePush = () => { if (closed || timer !== null) return; timer = setTimeout(() => { timer = null; void push() }, 40) }; const unsubscribe = studio.subscribe(schedulePush)
        const heartbeat = setInterval(() => { if (!closed && !res.destroyed && !res.writableEnded) res.write(': ping\n\n') }, 25000); heartbeat.unref()
        const cleanup = () => {
          if (closed) return; closed = true; if (timer !== null) clearTimeout(timer); clearInterval(heartbeat); unsubscribe(); connections.delete(close); res.off('close', cleanup)
        }
        const close = () => { cleanup(); res.end() }; connections.add(close); res.once('close', cleanup); await push()
      },
    })
    return () => { unregister(); for (const close of connections) close() }
  }, 'xiaomi-mimo-tts: studio events route')
  registerSameOriginRoute(ctx, {
    path: TTS_STUDIO_ROLES_ROUTE, methods: ['POST', 'PATCH', 'DELETE'], write: true, description: 'xiaomi-mimo-tts: studio roles route', fallbackError: 'studio-operation-failed',
    async handler(req, res) {
      if (req.method === 'DELETE') {
        const id = queryId(req); if (!id) throw new TtsProviderError('invalid-studio-id', undefined, 400); await studio.deleteRole(id)
        json(res, 200, { deleted: id, state: await studio.snapshot() }); return
      }
      if (!isJsonContentType(req)) { json(res, 415, { error: 'json-required' }); return } const body = await readStudioBody(req)
      const role = req.method === 'PATCH'
        ? (typeof body.id === 'string' && typeof body.enabled === 'boolean'
          ? await studio.setRoleEnabled(body.id, body.enabled)
          : (() => { throw new TtsProviderError('invalid-request', 'Expected a role ID and enabled status.', 400) })())
        : await studio.saveRole(body as unknown as StudioRoleInput)
      json(res, 200, { role, state: await studio.snapshot() })
    },
  })
  registerSameOriginRoute(ctx, {
    path: TTS_STUDIO_SCRIPTS_ROUTE, methods: ['POST', 'DELETE'], write: true, description: 'xiaomi-mimo-tts: studio scripts route', fallbackError: 'studio-operation-failed',
    async handler(req, res) {
      if (req.method === 'DELETE') {
        const id = queryId(req); if (!id) throw new TtsProviderError('invalid-studio-id', undefined, 400); await studio.deleteScript(id)
        json(res, 200, { deleted: id, state: await studio.snapshot() }); return
      }
      if (!isJsonContentType(req)) { json(res, 415, { error: 'json-required' }); return } const body = await readStudioBody(req)
      const base = {
        ...(typeof body.id === 'string' ? { id: body.id } : {}), title: typeof body.title === 'string' ? body.title : '',
        ...(typeof body.description === 'string' ? { description: body.description } : {}),
      }
      if (body.kind === 'import') {
        const imported = await studio.importScript({
          ...base, text: typeof body.text === 'string' ? body.text : '', ...(typeof body.defaultNarratorName === 'string' ? { defaultNarratorName: body.defaultNarratorName } : {}),
        })
        json(res, 200, { ...imported, state: await studio.snapshot() }); return
      }
      const script = await studio.saveScript({ ...base, lines: Array.isArray(body.lines) ? body.lines as StudioLineInput[] : [] }); json(res, 200, { script, state: await studio.snapshot() })
    },
  })
  registerSameOriginRoute(ctx, {
    path: TTS_STUDIO_TASKS_ROUTE, methods: ['POST', 'DELETE'], write: true, description: 'xiaomi-mimo-tts: studio tasks route', fallbackError: 'studio-operation-failed',
    async handler(req, res) {
      if (req.method === 'DELETE') {
        const id = queryId(req); if (!id) throw new TtsProviderError('invalid-studio-id', undefined, 400); await studio.deleteTask(id)
        json(res, 200, { deleted: id, state: await studio.snapshot() }); return
      }
      if (!isJsonContentType(req)) { json(res, 415, { error: 'json-required' }); return } const body = await readStudioBody(req)
      const action = typeof body.action === 'string' ? body.action : 'start'; const taskId = typeof body.taskId === 'string' ? body.taskId.trim() : ''
      const requireTaskId = () => { if (!taskId) throw new TtsProviderError('invalid-studio-id', undefined, 400); return taskId }
      const task = action === 'start'
        ? await studio.startTask({
          ...(typeof body.scriptId === 'string' ? { scriptId: body.scriptId } : {}), ...(typeof body.title === 'string' ? { title: body.title } : {}),
          ...(Array.isArray(body.lines) ? { lines: body.lines as StudioLineInput[] } : {}), ...(typeof body.autoStart === 'boolean' ? { autoStart: body.autoStart } : {}),
        })
        : action === 'pause' ? await studio.pauseTask(requireTaskId())
        : action === 'resume' ? await studio.resumeTask(requireTaskId())
        : action === 'cancel' ? await studio.cancelTask(requireTaskId())
        : action === 'retry-line' ? await studio.retryTaskLine(requireTaskId(), Number(body.lineIndex)) : (() => { throw new TtsProviderError('invalid-request', undefined, 400) })()
      json(res, action === 'start' ? 201 : 200, { task, state: await studio.snapshot() })
    },
  })
  registerSameOriginRoute(ctx, {
    path: TTS_STUDIO_PREVIEW_ROUTE, methods: ['POST'], write: true, requireJson: true, abortable: true, description: 'xiaomi-mimo-tts: studio preview route', fallbackError: 'speech-synthesis-failed',
    async handler(req, res, controller) {
      const body = await readStudioBody(req)
      const audio = await studio.previewLine({
        roleId: typeof body.roleId === 'string' ? body.roleId : '', text: typeof body.text === 'string' ? body.text : '',
        ...(typeof body.speechInstruction === 'string' ? { speechInstruction: body.speechInstruction } : {}),
      }, controller.signal)
      controller.signal.throwIfAborted(); res.setHeader('content-type', 'audio/wav'); res.setHeader('content-length', audio.length); res.setHeader('cache-control', 'no-store')
      res.end(audio)
    },
  })
  registerSameOriginRoute(ctx, {
    path: TTS_STUDIO_AUDIO_ROUTE, methods: ['GET', 'HEAD'], description: 'xiaomi-mimo-tts: studio audio route', fallbackError: 'studio-audio-unavailable',
    async handler(req, res) {
      const params = new URL(req.url ?? '/', 'http://localhost').searchParams; const taskId = params.get('taskId')?.trim() ?? ''
      if (!taskId) { json(res, 400, { error: 'invalid-studio-id' }); return }
      try {
        const audio = await studio.getTaskAudioFile(taskId); const file = await open(audio.path, 'r')
        try {
          const info = await file.stat(); const range = parseByteRange(req.headers.range, info.size); res.setHeader('accept-ranges', 'bytes'); res.setHeader('content-type', 'audio/wav')
          res.setHeader('cache-control', 'no-store'); res.setHeader('x-content-type-options', 'nosniff')
          if (params.get('download') === '1') res.setHeader('content-disposition', safeDownloadFilename(audio.task.title, taskId))
          if (range === 'invalid') { res.statusCode = 416; res.setHeader('content-range', `bytes */${info.size}`); res.end(); return } res.statusCode = range ? 206 : 200
          if (range) res.setHeader('content-range', `bytes ${range.start}-${range.end}/${info.size}`); res.setHeader('content-length', range ? range.end - range.start + 1 : info.size)
          if (req.method === 'HEAD') res.end(); else await pipeline(file.createReadStream(range ? { start: range.start, end: range.end, autoClose: false } : { autoClose: false }), res)
        } finally { await file.close() }
      } catch (error) { if (res.destroyed || res.writableEnded) return; if (res.headersSent) { res.destroy(); return } sendRouteError(res, error, 'studio-audio-unavailable') }
    },
  })
}
