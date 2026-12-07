import type { ResolvedTtsSettings } from '../types/settings.js'
import { BREEZE_TTS_MODEL } from '../types/providers.js'
import { cancelResponseBody } from './http.js'
import { TtsProviderError } from './provider-error.js'
import { checkedProviderStream, readProviderAudio } from './provider-response.js'
import type { CompleteAudioFormat } from './validation.js'
const BREEZE_BASE_URL = 'https://api.breeze.blue/v1'
const FIRST_PCM_CHUNK_BYTES = 2400
const STREAM_PCM_CHUNK_BYTES = 4800
function voiceEndpoint(settings: ResolvedTtsSettings, format: string, stream = false): string {
  return `${BREEZE_BASE_URL}/text-to-speech/${encodeURIComponent(settings.breezeVoice.trim())}${stream ? '/stream' : ''}?output_format=${format}`
}
function requestBody(settings: ResolvedTtsSettings, text: string): string {
  return JSON.stringify({
    text, model_id: BREEZE_TTS_MODEL, ...(settings.breezeInstruction.trim() ? { instructions: settings.breezeInstruction.trim() } : {}), voice_settings: { speed: settings.voiceRate },
  })
}
export async function synthesizeBreeze(settings: ResolvedTtsSettings, text: string, format: CompleteAudioFormat, limit: number, signal: AbortSignal): Promise<Buffer> {
  const target = voiceEndpoint(settings, format)
  const response = await fetch(target, {
    method: 'POST', redirect: 'error', signal,
    headers: { 'xi-api-key': settings.breezeApiKey.trim(), 'content-type': 'application/json', accept: format === 'wav' ? 'audio/wav' : 'audio/mpeg', 'user-agent': 'dsh-xiaomi-tts' },
    body: requestBody(settings, text),
  })
  return readProviderAudio(response, 'breeze', format, limit)
}
export async function streamBreeze(settings: ResolvedTtsSettings, text: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(voiceEndpoint(settings, 'pcm', true), {
    method: 'POST', redirect: 'error', signal,
    headers: { 'xi-api-key': settings.breezeApiKey.trim(), 'content-type': 'application/json', accept: 'audio/pcm', 'user-agent': 'dsh-xiaomi-tts' }, body: requestBody(settings, text),
  })
  const checked = await checkedProviderStream(response, 'breeze')
  const contentType = checked.headers.get('content-type')?.toLowerCase().split(';')[0]?.trim() ?? ''
  if (contentType && contentType !== 'audio/pcm' && contentType !== 'application/octet-stream') {
    if (checked.body) cancelResponseBody(checked.body)
    throw new TtsProviderError('invalid-audio-format', `Breeze returned an unsupported stream format (${contentType}).`)
  }
  return checked
}
export async function* evenPcmChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<Buffer> {
  const reader = body.getReader(); let parts: Buffer[] = []; let buffered = 0; let first = true; let completed = false
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) { completed = true; break } if (value === undefined || value.byteLength === 0) continue
      const piece = Buffer.from(value); parts.push(piece); buffered += piece.length
      const target = first ? FIRST_PCM_CHUNK_BYTES : STREAM_PCM_CHUNK_BYTES
      if (buffered < target) continue
      const merged = parts.length === 1 ? parts[0]! : Buffer.concat(parts, buffered); const aligned = merged.length - (merged.length & 1)
      parts = aligned < merged.length ? [Buffer.from(merged.subarray(aligned))] : []; buffered = parts.length ? 1 : 0; first = false
      if (aligned > 0) yield merged.subarray(0, aligned)
    }
    if (buffered > 0) {
      const merged = parts.length === 1 ? parts[0]! : Buffer.concat(parts, buffered)
      yield merged.length % 2 === 1 ? Buffer.concat([merged, Buffer.from([0])], merged.length + 1) : merged
    }
  } finally { if (!completed) cancelResponseBody(reader); reader.releaseLock() }
}
