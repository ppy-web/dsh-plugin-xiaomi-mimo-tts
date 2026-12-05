import type { ResolvedTtsSettings } from '../types/settings.js'
import { BREEZE_TTS_MODEL } from '../types/providers.js'
import { cancelResponseBody } from './http.js'
import { checkedProviderStream, readProviderAudio } from './provider-response.js'
import type { CompleteAudioFormat } from './validation.js'

const BREEZE_BASE_URL = 'https://api.breeze.blue/v1'

function voiceEndpoint(settings: ResolvedTtsSettings, format: string, stream = false): string {
  return `${BREEZE_BASE_URL}/text-to-speech/${encodeURIComponent(settings.breezeVoice.trim())}${stream ? '/stream' : ''}?output_format=${format}`
}

function requestBody(settings: ResolvedTtsSettings, text: string): string {
  return JSON.stringify({
    text,
    model_id: BREEZE_TTS_MODEL,
    ...(settings.breezeInstruction.trim() ? { instructions: settings.breezeInstruction.trim() } : {}),
    voice_settings: { speed: settings.voiceRate },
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
    headers: { 'xi-api-key': settings.breezeApiKey.trim(), 'content-type': 'application/json', accept: 'audio/pcm', 'user-agent': 'dsh-xiaomi-tts' },
    body: requestBody(settings, text),
  })
  return checkedProviderStream(response, 'breeze')
}

/**
 * Upstream chunks are not guaranteed to end on a 16-bit sample boundary. The
 * player decodes every SSE event independently, so carry the odd byte into
 * the next frame and emit even-sized PCM only.
 */
export async function* evenPcmChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<Buffer> {
  const reader = body.getReader()
  let pending: Buffer | null = null
  let completed = false
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) { completed = true; break }
      if (value === undefined || value.byteLength === 0) continue
      let chunk: Buffer = pending === null ? Buffer.from(value) : Buffer.concat([pending, Buffer.from(value)])
      pending = null
      if (chunk.length % 2 === 1) {
        pending = Buffer.from(chunk.subarray(chunk.length - 1))
        chunk = chunk.subarray(0, chunk.length - 1)
      }
      if (chunk.length > 0) yield chunk
    }
    if (pending !== null) yield Buffer.from([pending[0]!, 0])
  } finally {
    if (!completed) cancelResponseBody(reader)
    reader.releaseLock()
  }
}
