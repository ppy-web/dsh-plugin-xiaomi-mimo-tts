import { hasMp3Header, hasWavHeader } from './audio-format.js'
import { enforceContentLengthLimit, readLimitedResponseBytes, readLimitedResponseText } from './http.js'
import { TtsProviderError } from './provider-error.js'
import type { CompleteAudioFormat } from './validation.js'

type Provider = 'fish' | 'breeze'
const ERROR_BODY_LIMIT = 64 * 1024
const providerName = (provider: Provider): string => provider === 'fish' ? 'Fish Audio' : 'Breeze'

async function upstreamError(response: Response, provider: Provider): Promise<never> {
  let code = `HTTP_${response.status}`
  let message = `${providerName(provider)} TTS request failed (HTTP ${response.status})`
  try {
    const raw = await readLimitedResponseText(response, ERROR_BODY_LIMIT)
    const body = raw ? JSON.parse(raw) as Record<string, unknown> : {}
    if (typeof body.code === 'string' && body.code) code = body.code
    for (const key of provider === 'fish' ? ['message', 'detail', 'error'] : ['detail', 'error']) {
      const value = body[key]
      if (typeof value === 'string' && value) { message = value; break }
    }
  } catch { /* retain status fallback */ }
  throw new TtsProviderError(`${provider}-api-error`, message, response.status, code)
}

/** Preserve provider diagnostics while enforcing the shared audio size and format rules. */
export async function readProviderAudio(response: Response, provider: Provider, format: CompleteAudioFormat, limit: number, repairWav?: (audio: Buffer) => Buffer): Promise<Buffer> {
  if (!response.ok) await upstreamError(response, provider)
  if (!response.body) throw new TtsProviderError(`invalid-${provider}-response`, `${providerName(provider)} returned an empty audio response.`)
  const limitError = () => new TtsProviderError('audio-too-large', `${provider === 'fish' ? 'Fish Audio' : 'Breeze audio'} exceeds the configured limit.`, 413)
  enforceContentLengthLimit(response, limit, limitError)
  const raw = await readLimitedResponseBytes(response, limit, limitError)
  const audio = format === 'wav' && repairWav ? repairWav(raw) : raw
  const valid = format === 'wav' ? hasWavHeader(audio) : hasMp3Header(audio)
  if (!valid) throw new TtsProviderError('invalid-audio-format', `${providerName(provider)} returned an invalid audio format.`)
  return audio
}

export async function checkedProviderStream(response: Response, provider: Provider): Promise<Response> {
  if (!response.ok) await upstreamError(response, provider)
  if (!response.body) throw new TtsProviderError(`invalid-${provider}-response`)
  return response
}
