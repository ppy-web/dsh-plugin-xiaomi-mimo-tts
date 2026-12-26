import { randomUUID } from 'node:crypto'
import WebSocket from 'ws'
import {
  BREEZE_BIDI_MAX_CHUNK_UTF8_BYTES,
  BREEZE_BIDI_MAX_INSTRUCTIONS_LENGTH,
} from '../constants.js'
import { BREEZE_TTS_2_6_MODEL, duplexMaxTextLength } from '../types/providers.js'
import type { ResolvedTtsSettings } from '../types/settings.js'
import { normalizeVoiceRate } from '../utils/encoding.js'
import { TtsProviderError } from './provider-error.js'

const BREEZE_BIDI_BASE_URL = 'wss://api.breeze.blue/v1/text-to-speech'
const BREEZE_BIDI_PING_INTERVAL_MS = 15_000
const BREEZE_ERROR_BODY_LIMIT = 8 * 1024

type State = 'connecting' | 'session' | 'starting' | 'ready' | 'finishing' | 'done' | 'failed'

export interface BreezeBidiSessionOptions {
  settings: ResolvedTtsSettings
  signal: AbortSignal
  onAudio: (bytes: Buffer) => void
  connect?: (headers: Record<string, string>, endpoint: string) => WebSocket
}

export function breezeBidiEndpoint(settings: ResolvedTtsSettings): string {
  const voice = settings.breezeVoice.trim()
  if (!voice || voice === '.' || voice === '..') {
    throw new TtsProviderError('voice-unavailable', 'Invalid Breeze voice ID.', 400)
  }
  const params = new URLSearchParams({
    model_id: BREEZE_TTS_2_6_MODEL,
    speed: String(normalizeVoiceRate(settings.voiceRate)),
    inactivity_timeout_seconds: String(Math.max(30, Math.min(180, Math.ceil(settings.requestTimeoutMs / 1000)))),
  })
  const instructions = settings.breezeInstruction.trim()
  if (instructions) {
    params.set('instructions', Array.from(instructions).slice(0, BREEZE_BIDI_MAX_INSTRUCTIONS_LENGTH).join(''))
  }
  return `${BREEZE_BIDI_BASE_URL}/${encodeURIComponent(voice)}/stream-input-bidi?${params.toString()}`
}

export function splitUtf8Chunks(text: string, maxBytes = BREEZE_BIDI_MAX_CHUNK_UTF8_BYTES): string[] {
  if (!text) return []
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return [text]
  const chunks: string[] = []
  let current = ''
  let bytes = 0
  for (const char of text) {
    const size = Buffer.byteLength(char, 'utf8')
    if (bytes + size > maxBytes && current) {
      chunks.push(current)
      current = char
      bytes = size
    } else {
      current += char
      bytes += size
    }
  }
  if (current) chunks.push(current)
  return chunks
}

function mapBreezeError(code: string, message: string, fallbackStatus = 502): TtsProviderError {
  switch (code) {
    case 'AUTH_REQUIRED':
    case 'AUTH_INVALID_SESSION':
    case 'AUTH_SESSION_EXPIRED':
    case 'AUTH_USER_UNAVAILABLE':
      return new TtsProviderError('api-key-rejected', message, 401, code)
    case 'FORBIDDEN':
      return new TtsProviderError('api-key-rejected', message, 403, code)
    case 'BILLING_INSUFFICIENT_CREDITS':
    case 'API_KEY_CREDIT_LIMIT_EXCEEDED':
      return new TtsProviderError('quota-exceeded', message, 402, code)
    case 'RESOURCE_NOT_FOUND':
      return new TtsProviderError('voice-unavailable', message, 404, code)
    case 'MODEL_NOT_SUPPORTED':
      return new TtsProviderError('resource-unavailable', message, 400, code)
    case 'RATE_LIMITED':
    case 'GENERATION_CONCURRENCY_EXCEEDED':
    case 'GENERATION_CAPACITY_EXCEEDED':
    case 'CAPACITY_EXCEEDED':
      return new TtsProviderError('rate-limited', message, 429, code)
    case 'IDLE_TIMEOUT':
    case 'SESSION_EXPIRED':
    case 'GENERATION_TIMEOUT':
    case 'UPSTREAM_TIMEOUT':
      return new TtsProviderError('tts-timeout', message, 504, code)
    case 'VALIDATION_ERROR':
    case 'BAD_REQUEST':
      return new TtsProviderError('breeze-api-error', message, 400, code)
    default:
      return new TtsProviderError('breeze-api-error', message, fallbackStatus, code || undefined)
  }
}

function mapHandshakeStatus(status: number, bodyCode?: string, bodyMessage?: string): TtsProviderError {
  const detail = bodyMessage || `Breeze handshake failed (HTTP ${status}).`
  if (bodyCode) {
    const mapped = mapBreezeError(bodyCode, detail, status)
    if (mapped.code !== 'breeze-api-error') return mapped
  }
  const code = status === 401 || status === 403 ? 'api-key-rejected'
    : status === 402 ? 'quota-exceeded'
      : status === 404 ? 'voice-unavailable'
        : status === 429 ? 'rate-limited'
          : 'breeze-handshake-failed'
  return new TtsProviderError(code, detail, status, bodyCode || String(status))
}

const IGNORED_TURN_EVENTS = new Set([
  'response.word_timestamps', 'usage.committed', 'session.updated', 'turn.flushed', 'audio.done',
])

export class BreezeBidiSession {
  readonly ready: Promise<void>
  readonly done: Promise<void>
  private resolveReady!: () => void
  private rejectReady!: (error: Error) => void
  private resolveDone!: () => void
  private rejectDone!: (error: Error) => void
  private state: State = 'connecting'
  private readonly socket: WebSocket
  private readonly turnId = randomUUID()
  private timer: ReturnType<typeof setTimeout> | undefined
  private pingTimer: ReturnType<typeof setInterval> | undefined
  private closeTimer: ReturnType<typeof setTimeout> | undefined
  private textLength = 0
  private audioBytes = 0
  private pcmTail: Buffer | null = null

  constructor(private readonly options: BreezeBidiSessionOptions) {
    this.options = { ...options, settings: { ...options.settings } }
    const { settings } = this.options
    this.ready = new Promise((resolve, reject) => { this.resolveReady = resolve; this.rejectReady = reject })
    this.done = new Promise((resolve, reject) => { this.resolveDone = resolve; this.rejectDone = reject })
    void this.ready.catch(() => {})
    void this.done.catch(() => {})

    const endpoint = breezeBidiEndpoint(settings)
    const headers: Record<string, string> = {
      'xi-api-key': settings.breezeApiKey.trim(),
      'user-agent': 'dsh-xiaomi-tts',
    }
    const socket = options.connect?.(headers, endpoint) ?? new WebSocket(endpoint, {
      headers,
      maxPayload: 16 * 1024 * 1024,
      handshakeTimeout: Math.min(10_000, settings.requestTimeoutMs),
      followRedirects: false,
    })
    socket.on('open', this.onOpen)
    socket.on('message', this.onMessage)
    socket.on('error', this.onError)
    socket.on('unexpected-response', (_request, response) => {
      const status = response.statusCode ?? 502
      if (status === 400 && typeof response.on === 'function') {
        const chunks: Buffer[] = []
        let size = 0
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          clearTimeout(fallbackTimer)
          let code: string | undefined
          let detail: string | undefined
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
            if (typeof parsed.code === 'string' && parsed.code) code = parsed.code
            if (typeof parsed.detail === 'string' && parsed.detail) detail = parsed.detail
            else if (typeof parsed.error === 'string' && parsed.error) detail = parsed.error
          } catch { /* retain status fallback */ }
          this.fail(mapHandshakeStatus(status, code, detail))
        }
        const fallbackTimer = setTimeout(() => { response.resume(); finish() }, 1000)
        response.on('data', (chunk: Buffer | string) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          if (size < BREEZE_ERROR_BODY_LIMIT) {
            chunks.push(buf.subarray(0, BREEZE_ERROR_BODY_LIMIT - size))
            size += buf.length
          }
        })
        response.once('end', finish)
        response.once('error', finish)
        return
      }
      response.resume?.()
      this.fail(mapHandshakeStatus(status))
    })
    socket.on('close', this.onClose)
    this.socket = socket
    options.signal.addEventListener('abort', this.onAbort, { once: true })
    this.arm(Math.min(10_000, settings.requestTimeoutMs))
    if (options.signal.aborted) this.onAbort()
  }

  append(text: string): void {
    if (this.state !== 'ready') throw new TtsProviderError('invalid-session-state', 'Session is not accepting text.', 400)
    if (!text.trim()) return
    const limit = duplexMaxTextLength('breeze', this.options.settings.maxTextLength)
    this.textLength += text.length
    if (this.textLength > limit) {
      const error = new TtsProviderError('text-too-long', 'Text exceeds the configured message limit.', 413)
      this.fail(error)
      throw error
    }
    for (const chunk of splitUtf8Chunks(text)) {
      this.sendJson({ type: 'text.append', turn_id: this.turnId, text: chunk })
    }
    this.arm()
  }

  finish(): Promise<void> {
    if (this.state !== 'ready' || this.textLength === 0) {
      this.fail(new TtsProviderError(this.textLength === 0 ? 'text-required' : 'invalid-session-state', 'No pending synthesis session.', 400))
      return this.done
    }
    this.state = 'finishing'
    this.sendJson({ type: 'turn.end', turn_id: this.turnId })
    this.arm()
    return this.done
  }

  cancel(): void {
    this.fail(new TtsProviderError('tts-canceled', 'Synthesis canceled.', 499))
  }

  private onOpen = (): void => {
    if (this.state !== 'connecting') return
    this.state = 'session'
    this.startPing()
    this.arm(Math.min(10_000, this.options.settings.requestTimeoutMs))
  }

  private startPing(): void {
    clearInterval(this.pingTimer)
    this.pingTimer = setInterval(() => {
      if (this.state === 'done' || this.state === 'failed' || this.socket.readyState !== WebSocket.OPEN) return
      this.sendJson({ type: 'ping' })
    }, BREEZE_BIDI_PING_INTERVAL_MS)
    this.pingTimer.unref?.()
  }

  private acceptAudio(payload: Buffer): void {
    if (!payload.length) return
    this.audioBytes += payload.length
    let audio = payload
    if (this.pcmTail !== null) {
      audio = Buffer.concat([this.pcmTail, audio])
      this.pcmTail = null
    }
    if (audio.length % 2) {
      this.pcmTail = Buffer.from([audio[audio.length - 1]!])
      audio = audio.subarray(0, audio.length - 1)
    }
    if (audio.length) this.options.onAudio(audio)
    this.arm()
  }

  private checkAudio(): void {
    if (this.pcmTail !== null) throw new TtsProviderError('invalid-pcm-sample')
    if (this.audioBytes === 0) throw new TtsProviderError('stream-audio-empty')
  }

  private complete(): void {
    this.state = 'done'
    this.cleanup()
    this.resolveDone()
    this.closeSocket()
  }

  private onMessage = (data: WebSocket.RawData, isBinary: boolean): void => {
    if (this.state === 'failed' || this.state === 'done') return
    try {
      const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data)
      if (isBinary) {
        if ((this.state !== 'ready' && this.state !== 'finishing') || this.textLength === 0) {
          throw new TtsProviderError('breeze-invalid-frame')
        }
        this.acceptAudio(bytes)
        return
      }
      const event = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>
      if (!event || typeof event !== 'object' || Array.isArray(event) || typeof event.type !== 'string') {
        throw new TtsProviderError('breeze-invalid-frame')
      }
      if (event.type === 'error') {
        const code = typeof event.code === 'string' ? event.code : ''
        const message = typeof event.message === 'string' && event.message
          ? event.message
          : typeof event.detail === 'string' && event.detail
            ? event.detail
            : 'Breeze rejected the synthesis request.'
        throw mapBreezeError(code, message)
      }
      if (event.type === 'pong') return
      if (event.type === 'session.ready') {
        if (this.state !== 'session') throw new TtsProviderError('breeze-unexpected-event')
        this.state = 'starting'
        this.sendJson({ type: 'turn.start', turn_id: this.turnId })
        this.arm(Math.min(10_000, this.options.settings.requestTimeoutMs))
        return
      }
      if (event.turn_id !== undefined && event.turn_id !== this.turnId) return
      if (event.type === 'turn.started') {
        if (this.state !== 'starting') throw new TtsProviderError('breeze-unexpected-event')
        this.state = 'ready'
        this.arm()
        this.resolveReady()
        return
      }
      if (this.state === 'ready' || this.state === 'finishing') {
        if (event.type === 'audio.started') {
          this.arm()
          return
        }
        if (IGNORED_TURN_EVENTS.has(event.type)) return
        if (event.type === 'turn.done' && this.state === 'finishing') {
          this.checkAudio()
          if (this.socket.readyState === WebSocket.OPEN) this.sendJson({ type: 'session.close' })
          this.complete()
          return
        }
        if (event.type === 'turn.cancelled') {
          throw new TtsProviderError('breeze-api-error', 'Breeze turn was cancelled.', 502, 'TURN_CANCELLED')
        }
      }
      throw new TtsProviderError('breeze-unexpected-event', `Unexpected Breeze event ${event.type}.`)
    } catch (error) {
      this.fail(error instanceof TtsProviderError ? error : new TtsProviderError('breeze-invalid-frame'))
    }
  }

  private sendJson(payload: unknown): void {
    this.socket.send(JSON.stringify(payload), error => { if (error) this.onError() })
  }

  private arm(ms = this.options.settings.requestTimeoutMs): void {
    if (this.state === 'failed' || this.state === 'done') return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.fail(new TtsProviderError('tts-timeout', 'Breeze synthesis timed out.', 504)), ms)
  }

  private onAbort = (): void => { this.cancel() }

  private onError = (): void => {
    this.fail(new TtsProviderError('breeze-request-failed', 'Breeze connection failed.', 502))
  }

  private onClose = (): void => {
    clearTimeout(this.closeTimer)
    if (this.state !== 'done' && this.state !== 'failed') {
      this.fail(new TtsProviderError('breeze-connection-closed', 'Breeze closed before synthesis completed.', 502))
    }
    this.cleanup()
  }

  private cleanup(): void {
    clearTimeout(this.timer)
    clearInterval(this.pingTimer)
    this.options.signal.removeEventListener('abort', this.onAbort)
  }

  private closeSocket(): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.close()
    if (this.socket.readyState !== WebSocket.CLOSED) this.closeTimer = setTimeout(() => this.socket.terminate(), 1000)
  }

  private fail(error: Error): void {
    if (this.state === 'done' || this.state === 'failed') return
    const open = this.socket.readyState === WebSocket.OPEN
    const hadTurn = open && (this.state === 'starting' || this.state === 'ready' || this.state === 'finishing')
    const canClose = open && (this.state === 'session' || hadTurn)
    this.state = 'failed'
    this.cleanup()
    if (hadTurn) this.sendJson({ type: 'turn.cancel', turn_id: this.turnId })
    if (canClose) this.sendJson({ type: 'session.close' })
    this.rejectReady(error)
    this.rejectDone(error)
    if (this.socket.readyState === WebSocket.CONNECTING) this.socket.terminate()
    else this.closeSocket()
  }
}
