import type { Context } from '@deepseek-ai/cordis'
import type { ServerResponse } from 'node:http'
import WebSocket, { WebSocketServer } from 'ws'
import { TTS_ROUTE, TTS_STREAM_ROUTE, TTS_DUPLEX_ROUTE } from '../constants.js'
import { prepareTtsText, resolveTtsSettings } from '../shared.js'
import type { ResolvedTtsSettings } from '../shared.js'
import { json, readJsonBody, sameOriginRequest, isJsonContentType } from './http.js'
import type { SynthesizeBody } from './synthesis.js'
import type { SpeechProviderId, SpeechRequest, SpeechSynthesisService } from '../host-api.js'
import { synthesisOptions, validateSynthesisSettings, completeAudioFormat, CompleteAudioResponseError } from './validation.js'
import { TtsProviderError, safeProviderError } from './provider-error.js'
import { DoubaoSession, synthesizeDoubao } from './doubao.js'
import { streamXiaomi } from './xiaomi.js'
import { streamFish } from './fish.js'
import { streamBreeze, evenPcmChunks } from './breeze.js'
import { supportsDuplexTts, ttsApiKey, ttsSelectionKey, TTS_PROVIDERS } from '../types/providers.js'
import type { TtsProvider } from '../types/providers.js'
import type { SynthesisRuntime } from './complete-synthesis.js'
import { prepareSpeechRequest, synthesizeCompleteAudio } from './complete-synthesis.js'

function responseError(res: ServerResponse, error: unknown, settings: ResolvedTtsSettings, provider: SpeechProviderId = settings.provider): void {
  if (res.destroyed || res.writableEnded) return
  const detail = error instanceof CompleteAudioResponseError ? { error: error.code, message: error.code } : safeProviderError(error, [settings.apiKey, settings.doubaoApiKey, settings.fishApiKey, settings.breezeApiKey])
  if (res.headersSent) {
    res.end(`data: ${JSON.stringify({ error: detail.message })}\n\n`)
  } else json(res, error instanceof TtsProviderError ? error.status : 502, { ...detail, provider })
}

/** Unrelated adapter updates must not interrupt a built-in synthesis in progress. */
function watchRequestEngine(service: SpeechSynthesisService, current: () => ResolvedTtsSettings, provider: SpeechProviderId, followDefault: boolean, stop: () => void): () => void {
  const key = (): string => {
    const active = followDefault ? service.currentProvider?.() ?? service.engineState().provider : undefined
    if (provider.startsWith('external:')) {
      const state = service.engineState()
      const external = state.external ?? (state.provider.startsWith('external:') ? state : undefined)
      return JSON.stringify({ active, external: external && { ...external, revision: undefined } })
    }
    const settings = { ...current(), provider: provider as TtsProvider }
    return JSON.stringify({ active, selection: ttsSelectionKey(settings), key: ttsApiKey(settings), baseURL: settings.provider === 'xiaomi' ? settings.baseURL : undefined, maxTextLength: settings.maxTextLength })
  }
  let previous = key()
  return service.subscribeEngine(() => { const next = key(); if (next !== previous) stop(); previous = next })
}

export function registerSynthesisRoutes(ctx: Context, current: () => ResolvedTtsSettings, runtime: SynthesisRuntime = {}): void {
  const connection = runtime.connectDoubao ? { connect: runtime.connectDoubao } : {}
  for (const stream of [false, true]) ctx.effect(() => {
    const controllers = new Set<AbortController>()
    const remove = ctx.webServer.register({
      kind: 'exact', path: stream ? TTS_STREAM_ROUTE : TTS_ROUTE,
      async handler(req, res) {
        if (req.method !== 'POST') { res.setHeader('allow', 'POST'); json(res, 405, { error: 'method-not-allowed' }); return }
        if (!sameOriginRequest(req, true)) { json(res, 403, { error: 'cross-origin-denied' }); return }
        if (!isJsonContentType(req)) { json(res, 415, { error: 'unsupported-media-type' }); return }
        let settings = resolveTtsSettings(current())
        let effectiveProvider: SpeechProviderId = settings.provider
        const controller = new AbortController()
        controllers.add(controller)
        let timeout: ReturnType<typeof setTimeout> | undefined
        let disconnected = false
        let offEngine = () => {}
        const abort = () => { disconnected = true; controller.abort() }
        req.once('aborted', abort)
        res.once('close', abort)
        try {
          let body: SynthesizeBody
          try { body = await readJsonBody(req) as SynthesizeBody } catch (error) {
            throw new TtsProviderError(error instanceof Error && error.message === 'request-body-too-large' ? 'request-body-too-large' : 'invalid-json', 'Invalid synthesis request.', error instanceof Error && error.message === 'request-body-too-large' ? 413 : 400)
          }
          if (!body || typeof body !== 'object' || Array.isArray(body)) throw new TtsProviderError('invalid-request', undefined, 400)
          const service = (typeof ctx.get === 'function' ? ctx.get('speechSynthesis') : undefined) as SpeechSynthesisService | undefined
          const request = { ...body, signal: controller.signal } as SpeechRequest
          const selected = service?.resolveProvider(request)
          effectiveProvider = selected ?? TTS_PROVIDERS.find(provider => provider === body.provider) ?? settings.provider
          if (service && selected) offEngine = watchRequestEngine(service, current, selected, body.provider === undefined || body.engineRevision !== undefined && selected === service.currentProvider?.(), () => controller.abort(new TtsProviderError('speech-engine-changed', undefined, 409)))
          if (service && !stream) {
            if (body.format !== undefined && body.format !== 'mp3' && body.format !== 'wav') throw new TtsProviderError('invalid-audio-format', 'Select MP3 or WAV.', 400)
            const audio = await service.synthesize(request)
            res.setHeader('content-type', audio.contentType); res.setHeader('content-length', audio.data.length); res.setHeader('cache-control', 'no-store')
            res.end(audio.data)
            return
          }
          if (service && selected?.startsWith('external:')) {
            await service.streamPcm(request, bytes => {
              if (res.destroyed) throw new TtsProviderError('tts-canceled', undefined, 499)
              if (res.writableLength + bytes.byteLength * 2 > settings.maxPausedPcmBytes) throw new TtsProviderError('stream-buffer-limit')
              if (!res.headersSent) {
                res.setHeader('content-type', 'text/event-stream; charset=utf-8')
                res.setHeader('cache-control', 'no-store'); res.setHeader('x-accel-buffering', 'no')
              }
              res.write(`data: ${JSON.stringify({ choices: [{ delta: { audio: { data: Buffer.from(bytes).toString('base64') } } }] })}\n\n`)
            })
            res.end('data: [DONE]\n\n')
            return
          }
        settings = resolveTtsSettings(current())
        const prepared = prepareSpeechRequest(settings, { ...body, ...(selected ? { provider: selected } : {}) })
        settings = prepared.settings
        const text = prepared.text
        if (!stream && body.format !== undefined && body.format !== 'mp3' && body.format !== 'wav') throw new TtsProviderError('invalid-audio-format', 'Select MP3 or WAV.', 400)
        if (!supportsDuplexTts(settings.provider)) timeout = setTimeout(() => controller.abort(), settings.requestTimeoutMs)
        if (stream) {
          const begin = () => {
            res.statusCode = 200
            res.setHeader('content-type', 'text/event-stream; charset=utf-8')
            res.setHeader('cache-control', 'no-store')
            res.setHeader('x-accel-buffering', 'no')
          }
          const forward = (data: Uint8Array | string) => {
            if (res.destroyed) throw new TtsProviderError('tts-canceled')
            if (res.writableLength + Buffer.byteLength(data) > settings.maxPausedPcmBytes) throw new TtsProviderError('stream-buffer-limit')
            res.write(data)
          }
          if (settings.provider === 'doubao') {
            await synthesizeDoubao(text, { ...connection, settings, signal: controller.signal, onAudio: bytes => {
              if (!res.headersSent) begin()
              forward(`data: ${JSON.stringify({ choices: [{ delta: { audio: { data: bytes.toString('base64') } } }] })}\n\n`)
            } })
            forward('data: [DONE]\n\n')
          } else {
            if (settings.provider === 'fish') {
              const upstream = await streamFish(settings, text, controller.signal)
              begin()
              for await (const chunk of evenPcmChunks(upstream.body!)) {
                forward(`data: ${JSON.stringify({ choices: [{ delta: { audio: { data: chunk.toString('base64') } } }] })}\n\n`)
              }
            } else if (settings.provider === 'breeze') {
              const upstream = await streamBreeze(settings, text, controller.signal)
              begin()
              for await (const chunk of evenPcmChunks(upstream.body!)) {
                forward(`data: ${JSON.stringify({ choices: [{ delta: { audio: { data: chunk.toString('base64') } } }] })}\n\n`)
              }
            } else {
              const upstream = await streamXiaomi(settings, text, controller.signal)
              begin()
              const reader = upstream.body!.getReader()
              try {
                while (!controller.signal.aborted) {
                  const chunk = await reader.read()
                  if (chunk.done) break
                  forward(chunk.value)
                }
              } finally { if (!controller.signal.aborted) controller.abort(); reader.releaseLock() }
            }
          }
          if (!res.destroyed) res.end()
        } else {
          const format = body.format === 'mp3' || body.format === 'wav' ? body.format : completeAudioFormat(settings)
          const audio = service ? (await service.synthesize({ ...request, format })).data : await synthesizeCompleteAudio(settings, text, format, controller, runtime)
          res.setHeader('content-type', format === 'wav' ? 'audio/wav' : 'audio/mpeg')
          res.setHeader('content-length', audio.length)
          res.setHeader('cache-control', 'no-store')
          res.end(audio)
        }
      } catch (error) {
        if (!disconnected) responseError(res, controller.signal.reason instanceof TtsProviderError ? controller.signal.reason : controller.signal.aborted && !(error instanceof CompleteAudioResponseError) ? new TtsProviderError('tts-timeout', 'Synthesis timed out.', 504) : error, settings, effectiveProvider)
      } finally {
        clearTimeout(timeout)
        offEngine()
        controllers.delete(controller)
        controller.abort()
        req.off('aborted', abort)
        res.off('close', abort)
      }
    },
    })
    return () => { remove(); for (const controller of controllers) controller.abort(); controllers.clear() }
  }, `xiaomi-mimo-tts: ${stream ? 'streaming ' : ''}synthesis route`)

  ctx.effect(() => {
    // Older DSH versions can keep using the HTTP Xiaomi routes.
    if (typeof ctx.webServer.registerUpgrade !== 'function') return () => {}
    const server = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024, perMessageDeflate: false })
    const controllers = new Set<AbortController>()
    const remove = ctx.webServer.registerUpgrade({ path: TTS_DUPLEX_ROUTE, handler(req, socket, head) {
      let sameOrigin = false
      try { const origin = new URL(req.headers.origin ?? ''); sameOrigin = ['http:', 'https:'].includes(origin.protocol) && origin.host === req.headers.host } catch { /* reject missing/malformed Origin */ }
      if (!sameOrigin) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return }
      server.handleUpgrade(req, socket, head, ws => {
        const controller = new AbortController()
        controllers.add(controller)
        let settings = resolveTtsSettings(current())
        let session: DoubaoSession | null = null
        let state: 'initial' | 'starting' | 'ready' | 'finishing' | 'ended' = 'initial'
        let offEngine = () => {}
        let closeTimer: ReturnType<typeof setTimeout> | undefined
        const initialTimer = setTimeout(() => fail(new TtsProviderError('tts-timeout', 'Start the synthesis session.', 504)), Math.min(10000, settings.requestTimeoutMs))
        const send = (value: unknown) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(value)) }
        const close = () => {
          clearTimeout(initialTimer)
          offEngine()
          controller.abort()
          ws.close()
          closeTimer = setTimeout(() => ws.terminate(), 1000)
        }
        const fail = (error: unknown) => {
          if (state === 'ended') return
          state = 'ended'
          send({ type: 'error', provider: settings.provider, ...safeProviderError(error, [settings.apiKey, settings.doubaoApiKey, settings.fishApiKey, settings.breezeApiKey]) })
          close()
        }
        ws.on('error', () => { controller.abort() })
        ws.on('close', () => { clearTimeout(initialTimer); clearTimeout(closeTimer); offEngine(); controller.abort(); controllers.delete(controller) })
        ws.on('message', (data, binary) => {
          if (state === 'ended') return
          try {
            if (binary) throw new TtsProviderError('invalid-request', 'Expected a JSON control message.', 400)
            const command = JSON.parse(data.toString()) as Record<string, unknown>
            if (command === null || typeof command !== 'object' || Array.isArray(command)) throw new TtsProviderError('invalid-request', 'Expected an object.', 400)
            if (command.type === 'cancel') { state = 'ended'; close(); return }
            if (command.type === 'start' && state === 'initial') {
              clearTimeout(initialTimer)
              settings = synthesisOptions(resolveTtsSettings(current()), command.selection as SynthesizeBody)
              if (!supportsDuplexTts(settings.provider)) throw new TtsProviderError('streaming-model-unsupported', undefined, 409)
              const service = (typeof ctx.get === 'function' ? ctx.get('speechSynthesis') : undefined) as SpeechSynthesisService | undefined
              service?.resolveProvider({ provider: settings.provider, ...(command.engineRevision === undefined ? {} : { engineRevision: command.engineRevision as number }) })
              if (service) offEngine = watchRequestEngine(service, current, settings.provider, settings.provider === service.currentProvider?.(), () => fail(new TtsProviderError('speech-engine-changed', undefined, 409)))
              validateSynthesisSettings(settings)
              state = 'starting'
              const options = { settings, signal: controller.signal, onAudio: (bytes: Buffer) => {
                if (ws.readyState !== WebSocket.OPEN) throw new TtsProviderError('tts-canceled')
                if (ws.bufferedAmount + bytes.length > settings.maxPausedPcmBytes) throw new TtsProviderError('stream-buffer-limit')
                ws.send(bytes)
              } }
              session = new DoubaoSession({ ...options, ...connection })
              void session.ready.then(() => {
                if (state !== 'starting') return
                state = 'ready'
                send({ type: 'ready', format: 'pcm', sampleFormat: 's16le', sampleRate: 24000, channels: 1 })
              }).catch(fail)
              void session.done.then(() => { if (state !== 'ended') { state = 'ended'; send({ type: 'done' }); close() } }).catch(fail)
            } else if (command.type === 'text' && state === 'ready' && typeof command.text === 'string') {
              // Preserve word boundaries between adjacent duplex text commands.
              const text = prepareTtsText(command.text)
              if (text) session!.append((/^\s/u.test(command.text) ? ' ' : '') + text + (/\s$/u.test(command.text) ? ' ' : ''))
            } else if (command.type === 'finish' && state === 'ready') {
              state = 'finishing'
              void session!.finish().catch(fail)
            } else throw new TtsProviderError('invalid-session-state', 'Invalid synthesis message order.', 400)
          } catch (error) { fail(error instanceof TtsProviderError ? error : new TtsProviderError('invalid-request', 'Invalid synthesis command.', 400)) }
        })
      })
    } })
    return () => {
      remove()
      for (const controller of controllers) controller.abort()
      for (const client of server.clients) client.terminate()
      server.close()
    }
  }, 'xiaomi-mimo-tts: duplex synthesis route')
}
