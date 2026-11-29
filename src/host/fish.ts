import { hasMp3Header, hasWavHeader } from './audio-format.js'
import type { ResolvedTtsSettings } from '../types/settings.js'
import { readLimitedResponseBytes, readLimitedResponseText } from './http.js'
import { TtsProviderError } from './provider-error.js'
import type { CompleteAudioFormat } from './validation.js'

const ERROR_BODY_LIMIT = 64 * 1024
const FISH_TTS_ENDPOINT = 'https://api.fish.audio/v1/tts'
const FISH_SAMPLE_RATE = 24000

/**
 * Fish streams WAV with placeholder RIFF and data lengths (for example 0xFFFFFF24 and 0xFFFFFF00).
 * Strict WAV readers, including the SILK encoder used for QQ delivery, reject those and must see real sizes.
 */
function repairStreamingWav(audio: Buffer): Buffer {
  if (!hasWavHeader(audio)) return audio
  const out = Buffer.from(audio)
  out.writeUInt32LE(out.length - 8, 4)
  let position = 12
  while (position + 8 <= out.length) {
    const kind = out.toString('ascii', position, position + 4)
    const size = out.readUInt32LE(position + 4)
    if (kind === 'data') { out.writeUInt32LE(out.length - (position + 8), position + 4); break }
    if (size === 0 || position + 8 + size > out.length) break
    position += 8 + size + (size % 2)
  }
  return out
}

async function upstreamError(response: Response): Promise<never> {
  let code = `HTTP_${response.status}`
  let message = `Fish Audio TTS request failed (HTTP ${response.status})`
  try {
    const raw = await readLimitedResponseText(response, ERROR_BODY_LIMIT)
    const body = raw ? JSON.parse(raw) as { code?: unknown; message?: unknown; detail?: unknown; error?: unknown } : {}
    if (typeof body.code === 'string' && body.code) code = body.code
    if (typeof body.message === 'string' && body.message) message = body.message
    else if (typeof body.detail === 'string' && body.detail) message = body.detail
    else if (typeof body.error === 'string' && body.error) message = body.error
  } catch { /* retain status fallback */ }
  throw new TtsProviderError('fish-api-error', message, response.status, code)
}

function requestBody(settings: ResolvedTtsSettings, text: string, format: 'pcm' | CompleteAudioFormat): string {
  const referenceId = settings.fishVoice.trim()
  return JSON.stringify({
    text,
    format,
    ...(format === 'pcm' || format === 'wav' ? { sample_rate: FISH_SAMPLE_RATE } : {}),
    ...(referenceId ? { reference_id: referenceId } : {}),
    prosody: { speed: settings.voiceRate },
  })
}

function requestHeaders(settings: ResolvedTtsSettings, accept: string): Record<string, string> {
  return {
    authorization: `Bearer ${settings.fishApiKey.trim()}`,
    'content-type': 'application/json',
    model: settings.fishModel,
    accept,
    'user-agent': 'dsh-xiaomi-tts',
  }
}

export async function synthesizeFish(
  settings: ResolvedTtsSettings,
  text: string,
  format: CompleteAudioFormat,
  limit: number,
  signal: AbortSignal,
): Promise<Buffer> {
  const response = await fetch(FISH_TTS_ENDPOINT, {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: requestHeaders(settings, format === 'wav' ? 'audio/wav' : 'audio/mpeg'),
    body: requestBody(settings, text, format),
  })
  if (!response.ok) await upstreamError(response)
  if (!response.body) throw new TtsProviderError('invalid-fish-response', 'Fish Audio returned an empty audio response.')
  const length = response.headers.get('content-length')
  if (length && /^\d+$/u.test(length) && Number(length) > limit) {
    await response.body.cancel().catch(() => {})
    throw new TtsProviderError('audio-too-large', 'Fish Audio exceeds the configured limit.', 413)
  }
  const raw = await readLimitedResponseBytes(
    response,
    limit,
    () => new TtsProviderError('audio-too-large', 'Fish Audio exceeds the configured limit.', 413),
  )
  const audio = format === 'wav' ? repairStreamingWav(raw) : raw
  const valid = format === 'wav' ? hasWavHeader(audio) : hasMp3Header(audio)
  if (!valid) throw new TtsProviderError('invalid-audio-format', 'Fish Audio returned an invalid audio format.')
  return audio
}

export async function streamFish(settings: ResolvedTtsSettings, text: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(FISH_TTS_ENDPOINT, {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: requestHeaders(settings, 'application/octet-stream'),
    body: requestBody(settings, text, 'pcm'),
  })
  if (!response.ok) await upstreamError(response)
  if (!response.body) throw new TtsProviderError('invalid-fish-response')
  return response
}
