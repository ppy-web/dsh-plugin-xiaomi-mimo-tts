import { DOUBAO_V3_MODEL } from '../types/providers.js'
import { normalizeVoiceRate, strictBase64DecodedLength } from '../utils/encoding.js'
import { TtsProviderError } from './provider-error.js'

// Seed TTS 3.0 uses a text-only WebSocket and a voice-specific path, unlike the V2 binary protocol.
export function doubaoV3Endpoint(voice: string): string {
  const id = voice.trim()
  if (!id || id === '.' || id === '..') throw new TtsProviderError('voice-unavailable', 'Invalid Doubao 3.0 voice ID.', 400)
  return `wss://voice.cn-beijing.volces.com/api/v3/text-to-speech/${encodeURIComponent(id)}/streaming-input`
}

export function doubaoV3Init(format: 'pcm' | 'mp3', rate: number, instruction: string) {
  return {
    event: 'init', model_id: DOUBAO_V3_MODEL, language_code: 'auto',
    output_format: { format, sample_rate: 24000 },
    voice_settings: { speed: normalizeVoiceRate(rate), ...(instruction.trim() ? { instructions: [instruction.trim()] } : {}) },
    enable_inline_tag: true,
  }
}

type V3Event = { event: 'ready' | 'alignment' | 'flushed' | 'closed' } | { event: 'audio'; audio: Buffer }

function apiError(detail: Record<string, unknown>, requestId: string): TtsProviderError {
  const code = typeof detail.code === 'string' ? detail.code : ''
  const message = typeof detail.message === 'string' ? detail.message : 'Doubao 3.0 rejected the synthesis request.'
  const id = typeof detail.request_id === 'string' ? detail.request_id : requestId
  if (code === 'voice_not_found' || code === 'voice_access_denied' || code === 'invalid_voice_id') return new TtsProviderError('voice-unavailable', message, 400, code, id)
  switch (detail.type) {
    case 'authentication_error': return new TtsProviderError('api-key-rejected', message, 401, code, id)
    case 'authorization_error':
    case 'not_found': return new TtsProviderError('resource-unavailable', message, 403, code, id)
    case 'rate_limit_error': return new TtsProviderError('rate-limited', message, 429, code, id)
    default: return new TtsProviderError('doubao-api-error', message, detail.type === 'validation_error' ? 400 : 502, code, id)
  }
}

export function decodeDoubaoV3Frame(bytes: Buffer, requestId: string): V3Event {
  const frame = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>
  switch (frame.event) {
    case 'ready':
    case 'alignment': return { event: frame.event }
    case 'audio':
      if (typeof frame.audio !== 'string' || strictBase64DecodedLength(frame.audio) === null) throw new TtsProviderError('invalid-audio-base64')
      return { event: 'audio', audio: Buffer.from(frame.audio, 'base64') }
    case 'final':
      if (frame.is_final !== true) break
      if (frame.reason === 'TTS_STREAM_FINAL_REASON_CLOSED') return { event: 'closed' }
      if (frame.reason === 'TTS_STREAM_FINAL_REASON_FLUSHED') return { event: 'flushed' }
      break
    case 'error':
      if (frame.error && typeof frame.error === 'object') throw apiError(frame.error as Record<string, unknown>, requestId)
      break
  }
  throw new TtsProviderError('doubao-invalid-frame')
}
