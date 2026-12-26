import type { ResolvedTtsSettings } from '../types/settings.js'
import { normalizeVoiceRate } from '../utils/encoding.js'
import { cancelResponseBody } from './http.js'
import { TtsProviderError } from './provider-error.js'
import { checkedProviderStream, readProviderAudio } from './provider-response.js'
import type { CompleteAudioFormat } from './validation.js'
const BREEZE_BASE_URL = 'https://api.breeze.blue/v1'
function voiceEndpoint(settings: ResolvedTtsSettings, format: string, stream = false): string {
  const voice = settings.breezeVoice.trim()
  if (!voice || voice === '.' || voice === '..') throw new TtsProviderError('voice-unavailable', 'Invalid Breeze voice ID.', 400)
  return `${BREEZE_BASE_URL}/text-to-speech/${encodeURIComponent(voice)}${stream ? '/stream' : ''}?output_format=${format}`
}
function requestBody(settings: ResolvedTtsSettings, text: string): string {
  return JSON.stringify({
    text, model_id: settings.breezeModel, ...(settings.breezeInstruction.trim() ? { instructions: settings.breezeInstruction.trim() } : {}), voice_settings: { speed: normalizeVoiceRate(settings.voiceRate) },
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
  const reader = body.getReader()
  let carry: Buffer | null = null
  let completed = false
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) { completed = true; break }
      if (!value?.byteLength) continue
      const bytes: Buffer = carry === null ? Buffer.from(value) : Buffer.concat([carry, value])
      const aligned = bytes.length - (bytes.length & 1)
      carry = aligned < bytes.length ? Buffer.from(bytes.subarray(aligned)) : null
      if (aligned > 0) yield bytes.subarray(0, aligned)
    }
  } finally { if (!completed) cancelResponseBody(reader); reader.releaseLock() }
}
