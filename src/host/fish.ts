import { hasWavHeader } from './audio-format.js'
import type { ResolvedTtsSettings } from '../types/settings.js'
import { checkedProviderStream, readProviderAudio } from './provider-response.js'
import type { CompleteAudioFormat } from './validation.js'

const FISH_TTS_ENDPOINT = 'https://api.fish.audio/v1/tts'
const FISH_SAMPLE_RATE = 24000

/**
 * Fish streams WAV with placeholder RIFF and data lengths (for example 0xFFFFFF24 and 0xFFFFFF00).
 * Strict WAV readers, including the SILK encoder used for QQ delivery, reject those and must see real sizes.
 */
function repairStreamingWav(audio: Buffer): Buffer {
  if (!hasWavHeader(audio)) return audio
  const out = Buffer.from(audio)
  const placeholderRiff = out.readUInt32LE(4) !== out.length - 8
  out.writeUInt32LE(out.length - 8, 4)
  let position = 12
  while (position + 8 <= out.length) {
    const kind = out.toString('ascii', position, position + 4)
    const size = out.readUInt32LE(position + 4)
    if (kind === 'data') {
      const available = out.length - (position + 8)
      if (size > available || (size === 0 && placeholderRiff)) out.writeUInt32LE(available, position + 4)
      break
    }
    if (position + 8 + size > out.length) break
    position += 8 + size + (size % 2)
  }
  return out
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
  return readProviderAudio(response, 'fish', format, limit, repairStreamingWav)
}

export async function streamFish(settings: ResolvedTtsSettings, text: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(FISH_TTS_ENDPOINT, {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: requestHeaders(settings, 'application/octet-stream'),
    body: requestBody(settings, text, 'pcm'),
  })
  return checkedProviderStream(response, 'fish')
}
