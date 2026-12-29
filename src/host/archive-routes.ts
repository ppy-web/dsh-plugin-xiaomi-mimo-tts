import { open } from 'node:fs/promises'
import { sendWavWaveform } from './wav-waveform.js'
import type { IncomingMessage } from 'node:http'
import { pipeline } from 'node:stream/promises'
import type { Context } from '@deepseek-ai/cordis'
import {
  TTS_ARCHIVE_ALL_ROUTE,
  TTS_ARCHIVE_AUDIO_ROUTE,
  TTS_ARCHIVE_ENTRY_AUDIO_ROUTE,
  TTS_ARCHIVE_ENTRY_FINALIZE_ROUTE,
  TTS_ARCHIVE_ENTRY_PARTS_ROUTE,
  TTS_ARCHIVE_ENTRY_ROUTE,
  TTS_ARCHIVE_LIST_ROUTE,
  TTS_ARCHIVE_STATS_ROUTE,
} from '../constants.js'
import type { ArchiveFormat, ArchiveSource, ArchiveStatus } from '../types/archive.js'
import { ArchiveDiskStore } from './archive-store.js'
import { isJsonContentType, json, safeRequestBodyIterable, sameOriginRequest } from './http.js'
import { TtsProviderError } from './provider-error.js'
import { readJsonObject, registerSameOriginRoute, sendRouteError } from './route-kit.js'

const MAX_ARCHIVE_METADATA_BODY_BYTES = 128 * 1024

function queryParams(req: IncomingMessage): URLSearchParams {
  return new URL(req.url ?? '/', 'http://localhost').searchParams
}

function parseDeclaredContentLength(req: IncomingMessage): number | undefined {
  const header = req.headers?.['content-length']
  if (typeof header !== 'string' || !/^\d+$/u.test(header)) return undefined
  const value = Number(header)
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function parseAudioFormatHeader(req: IncomingMessage): ArchiveFormat | null {
  const raw = req.headers?.['content-type']
  if (typeof raw !== 'string') return null
  const media = raw.split(';')[0]!.trim().toLowerCase()
  if (media === 'audio/wav' || media === 'audio/x-wav' || media === 'audio/wave') return 'wav'
  if (media === 'audio/mpeg' || media === 'audio/mp3') return 'mp3'
  return null
}

function parseByteRange(header: string | undefined, size: number): { start: number; end: number } | 'invalid' | null {
  if (!header) return null
  const match = header.match(/^bytes=(\d*)-(\d*)$/u)
  if (!match || (!match[1] && !match[2])) return 'invalid'
  const start = !match[1]
    ? (Number.isSafeInteger(Number(match[2])) && Number(match[2]) > 0 ? Math.max(0, size - Number(match[2])) : -1)
    : Number(match[1])
  const end = match[1] && match[2] ? Number(match[2]) : size - 1
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) return 'invalid'
  return { start, end: Math.min(size - 1, end) }
}

function safeArchiveDownloadFilename(createdAt: number, id: string, format: ArchiveFormat): string {
  const stamp = new Date(createdAt).toISOString().replace(/[:.]/gu, '-')
  const safeId = id.replace(/[^a-zA-Z0-9_-]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 16) || 'audio'
  const ascii = `mimo-${stamp}-${safeId}.${format}`
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(ascii)}`
}

function parseOptionalNonNegativeInt(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === '') return undefined
  if (!/^\d+$/u.test(raw.trim())) throw new TtsProviderError('invalid-request', 'Expected a non-negative integer.', 400)
  const value = Number(raw.trim())
  if (!Number.isSafeInteger(value)) throw new TtsProviderError('invalid-request', 'Integer out of range.', 400)
  return value
}

export function registerArchiveRoutes(ctx: Context, store = new ArchiveDiskStore({ logger: ctx.logger })): void {
  registerSameOriginRoute(ctx, {
    path: TTS_ARCHIVE_LIST_ROUTE,
    methods: ['GET'],
    description: 'xiaomi-mimo-tts: archive list route',
    fallbackError: 'archive-list-failed',
    async handler(req, res) {
      const params = queryParams(req)
      const limit = parseOptionalNonNegativeInt(params.get('limit'))
      const offset = parseOptionalNonNegativeInt(params.get('offset'))
      const result = await store.list({
        ...(limit !== undefined ? { limit } : {}),
        ...(offset !== undefined ? { offset } : {}),
      })
      json(res, 200, result)
    },
  })

  registerSameOriginRoute(ctx, {
    path: TTS_ARCHIVE_ENTRY_ROUTE,
    methods: ['GET', 'POST', 'DELETE'],
    description: 'xiaomi-mimo-tts: archive entry route',
    fallbackError: 'archive-entry-failed',
    async handler(req, res) {
      const params = queryParams(req)
      if (req.method === 'GET') {
        const replyId = params.get('replyId')?.trim()
        const id = params.get('id')?.trim()
        if (replyId) {
          const entry = await store.lookupCompleteReply(replyId)
          if (!entry) { json(res, 404, { error: 'archive-entry-not-found' }); return }
          json(res, 200, entry)
          return
        }
        if (id) {
          const entry = await store.getEntry(id)
          if (!entry) { json(res, 404, { error: 'archive-entry-not-found' }); return }
          json(res, 200, entry)
          return
        }
        throw new TtsProviderError('invalid-archive-id', 'Provide an id or replyId query parameter.', 400)
      }

      if (!sameOriginRequest(req, true)) throw new TtsProviderError('cross-origin-denied', undefined, 403)

      if (req.method === 'DELETE') {
        const id = params.get('id')?.trim() || params.get('replyId')?.trim() || ''
        if (!id) throw new TtsProviderError('invalid-archive-id', 'Archive id is required.', 400)
        const deleted = await store.deleteEntry(id)
        json(res, 200, { deleted: id, existed: deleted })
        return
      }

      if (!isJsonContentType(req)) throw new TtsProviderError('json-required', undefined, 415)
      const body = await readJsonObject(req, { limit: MAX_ARCHIVE_METADATA_BODY_BYTES })
      const entry = await store.upsertEntry({
        ...(typeof body.id === 'string' ? { id: body.id } : {}),
        ...(typeof body.replyId === 'string' ? { replyId: body.replyId } : {}),
        ...(typeof body.sessionId === 'string' ? { sessionId: body.sessionId } : {}),
        ...(typeof body.messageId === 'string' ? { messageId: body.messageId } : {}),
        source: body.source as ArchiveSource,
        ...(typeof body.status === 'string' ? { status: body.status as ArchiveStatus } : {}),
        ...(typeof body.createdAt === 'number' ? { createdAt: body.createdAt } : {}),
        text: typeof body.text === 'string' ? body.text : '',
        ...(typeof body.format === 'string' ? { format: body.format as ArchiveFormat } : {}),
        voiceRateApplied: body.voiceRateApplied === true,
        ...(typeof body.configFingerprint === 'string' ? { configFingerprint: body.configFingerprint } : {}),
        ...(typeof body.configLabel === 'string' ? { configLabel: body.configLabel } : {}),
        ...(typeof body.partCount === 'number' ? { partCount: body.partCount } : {}),
        ...(typeof body.engine === 'string' ? { engine: body.engine } : {}),
      })
      json(res, 201, { entry })
    },
  })

  registerSameOriginRoute(ctx, {
    path: TTS_ARCHIVE_ENTRY_AUDIO_ROUTE,
    methods: ['PUT'],
    write: true,
    description: 'xiaomi-mimo-tts: archive entry audio upload route',
    fallbackError: 'archive-upload-failed',
    async handler(req, res) {
      const params = queryParams(req)
      const id = params.get('id')?.trim() ?? ''
      if (!id) { req.resume(); throw new TtsProviderError('invalid-archive-id', 'Archive id is required.', 400) }
      const format = parseAudioFormatHeader(req)
      if (!format) { req.resume(); throw new TtsProviderError('invalid-archive-format', 'Content-Type must be audio/wav or audio/mpeg.', 415) }
      const rawStatus = params.get('status')?.trim()
      if (rawStatus && rawStatus !== 'complete' && rawStatus !== 'partial') {
        req.resume()
        throw new TtsProviderError('invalid-archive-status', 'Status must be complete or partial.', 400)
      }
      const declaredLength = parseDeclaredContentLength(req)
      try {
        const entry = await store.putAudio(id, format, safeRequestBodyIterable(req), {
          ...(rawStatus ? { status: rawStatus as 'complete' | 'partial' } : {}),
          ...(declaredLength !== undefined ? { declaredLength } : {}),
        })
        json(res, 200, { entry })
      } catch (error) {
        req.resume()
        if (error instanceof TtsProviderError && error.code === 'archive-entry-too-large') {
          const entry = await store.getEntry(id).catch(() => null)
          json(res, 413, { error: error.code, ...(entry ? { entry } : {}) })
          return
        }
        throw error
      }
    },
  })

  registerSameOriginRoute(ctx, {
    path: TTS_ARCHIVE_ENTRY_PARTS_ROUTE,
    methods: ['POST'],
    write: true,
    description: 'xiaomi-mimo-tts: archive entry parts upload route',
    fallbackError: 'archive-part-failed',
    async handler(req, res) {
      const params = queryParams(req)
      const id = params.get('id')?.trim() ?? ''
      if (!id) { req.resume(); throw new TtsProviderError('invalid-archive-id', 'Archive id is required.', 400) }
      const rawSeq = params.get('seq')
      const seq = rawSeq !== null && /^\d+$/u.test(rawSeq.trim()) ? Number(rawSeq.trim()) : -1
      const rawType = req.headers?.['content-type']?.split(';')[0]?.trim().toLowerCase() ?? ''
      if (rawType !== 'audio/wav' && rawType !== 'audio/x-wav' && rawType !== 'audio/wave' && rawType !== 'application/octet-stream') {
        req.resume()
        throw new TtsProviderError('invalid-archive-format', 'Part Content-Type must be audio/wav.', 415)
      }
      const declaredLength = parseDeclaredContentLength(req)
      try {
        const result = await store.putPart(id, seq, safeRequestBodyIterable(req), declaredLength)
        json(res, 200, result)
      } catch (error) {
        req.resume()
        throw error
      }
    },
  })

  registerSameOriginRoute(ctx, {
    path: TTS_ARCHIVE_ENTRY_FINALIZE_ROUTE,
    methods: ['POST'],
    write: true,
    description: 'xiaomi-mimo-tts: archive entry finalize route',
    fallbackError: 'archive-finalize-failed',
    async handler(req, res) {
      const params = queryParams(req)
      const id = params.get('id')?.trim() ?? ''
      if (!id) throw new TtsProviderError('invalid-archive-id', 'Archive id is required.', 400)
      let status: 'complete' | 'partial' | 'failed' | undefined
      let text: string | undefined
      if (isJsonContentType(req)) {
        const body = await readJsonObject(req, { limit: MAX_ARCHIVE_METADATA_BODY_BYTES })
        if (body.status === 'complete' || body.status === 'partial' || body.status === 'failed') status = body.status
        else if (body.status !== undefined) throw new TtsProviderError('invalid-archive-status', 'Invalid finalize status.', 400)
        if (typeof body.text === 'string') text = body.text
      } else {
        req.resume()
      }
      const result = await store.finalizeEntry(id, {
        ...(status !== undefined ? { status } : {}),
        ...(text !== undefined ? { text } : {}),
      })
      json(res, 200, result)
    },
  })

  registerSameOriginRoute(ctx, {
    path: TTS_ARCHIVE_AUDIO_ROUTE,
    methods: ['GET', 'HEAD'],
    description: 'xiaomi-mimo-tts: archive audio route',
    fallbackError: 'archive-audio-unavailable',
    async handler(req, res) {
      const params = queryParams(req)
      const id = params.get('id')?.trim() ?? ''
      if (!id) { json(res, 400, { error: 'invalid-archive-id' }); return }
      try {
        const audio = await store.getAudioFile(id)
        const file = await open(audio.path, 'r')
        try {
          if (params.get('waveform') === '1') {
            if (audio.record.format !== 'wav') { json(res, 415, { error: 'invalid-audio-format' }); return }
            await sendWavWaveform(file, res, req.method === 'HEAD')
            return
          }
          const info = await file.stat()
          const range = parseByteRange(req.headers.range, info.size)
          res.setHeader('accept-ranges', 'bytes')
          res.setHeader('content-type', audio.contentType)
          res.setHeader('cache-control', 'no-store')
          res.setHeader('x-content-type-options', 'nosniff')
          if (params.get('download') === '1') {
            res.setHeader('content-disposition', safeArchiveDownloadFilename(audio.record.createdAt, audio.record.id, audio.record.format))
          }
          if (range === 'invalid') {
            res.statusCode = 416
            res.setHeader('content-range', `bytes */${info.size}`)
            res.end()
            return
          }
          res.statusCode = range ? 206 : 200
          if (range) res.setHeader('content-range', `bytes ${range.start}-${range.end}/${info.size}`)
          res.setHeader('content-length', range ? range.end - range.start + 1 : info.size)
          if (req.method === 'HEAD') res.end()
          else await pipeline(file.createReadStream(range ? { start: range.start, end: range.end, autoClose: false } : { autoClose: false }), res)
        } finally {
          await file.close()
        }
      } catch (error) {
        if (res.destroyed || res.writableEnded) return
        if (res.headersSent) { res.destroy(); return }
        sendRouteError(res, error, 'archive-audio-unavailable')
      }
    },
  })

  registerSameOriginRoute(ctx, {
    path: TTS_ARCHIVE_ALL_ROUTE,
    methods: ['DELETE'],
    write: true,
    description: 'xiaomi-mimo-tts: archive clear all route',
    fallbackError: 'archive-clear-failed',
    async handler(_req, res) {
      await store.clearAll()
      json(res, 200, { cleared: true })
    },
  })

  registerSameOriginRoute(ctx, {
    path: TTS_ARCHIVE_STATS_ROUTE,
    methods: ['GET'],
    description: 'xiaomi-mimo-tts: archive stats route',
    fallbackError: 'archive-stats-failed',
    async handler(_req, res) {
      json(res, 200, await store.getStats())
    },
  })
}
