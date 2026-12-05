import { hasMp3Header, hasWavHeader } from './audio-format.js'
import type { Response } from 'undici'
import type { XiaomiAudioResponse } from './synthesis.js'
import type { CompleteAudioFormat } from './validation.js'
import { CompleteAudioResponseError } from './validation.js'
import { strictBase64DecodedLength } from '../utils/index.js'
import { enforceContentLengthLimit, readLimitedResponseBytes } from './http.js'

export async function readLimitedXiaomiResponse(response: Response, limit: number, controller: AbortController): Promise<XiaomiAudioResponse | undefined> {
  const limitError = () => {
    controller.abort()
    return new CompleteAudioResponseError('xiaomi-response-too-large')
  }
  enforceContentLengthLimit(response, limit, limitError)
  if (response.body === null) return undefined
  const bytes = await readLimitedResponseBytes(response, limit, limitError)
  if (bytes.length === 0) return undefined
  try {
    return JSON.parse(bytes.toString('utf8')) as XiaomiAudioResponse
  } catch {
    return undefined
  }
}

export function decodeCompleteAudio(value: string, format: CompleteAudioFormat, limit: number): Buffer {
  const expectedLength = strictBase64DecodedLength(value)
  if (expectedLength === null) throw new CompleteAudioResponseError('invalid-audio-base64')
  if (expectedLength > limit) throw new CompleteAudioResponseError('audio-too-large')

  const audio = Buffer.from(value, 'base64')
  if (audio.byteLength !== expectedLength) throw new CompleteAudioResponseError('invalid-audio-base64')
  const validFormat = format === 'wav' ? hasWavHeader(audio) : hasMp3Header(audio)
  if (!validFormat) throw new CompleteAudioResponseError('invalid-audio-format')
  return audio
}
