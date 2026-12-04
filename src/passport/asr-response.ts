import { readLimitedResponseBytes } from '../host/http.js'
import { recognitionError } from './asr-error.js'

const MAX_RESPONSE_BYTES = 256 * 1024

/** Bound and sanitize cloud ASR responses without waiting for a stuck cancellation. */
export async function readRecognitionBody(response: Response, signal: AbortSignal, timeout: AbortSignal): Promise<string> {
  if (!response.body) throw recognitionError(response.status)
  try {
    return (await readLimitedResponseBytes(response, MAX_RESPONSE_BYTES, () => new Error('passport-asr-invalid-response'), { cancelOnFinish: true, rejectMissingChunk: true })).toString()
  } catch (error) {
    signal.throwIfAborted()
    if (timeout.aborted) throw new Error('passport-asr-timeout')
    if (error instanceof Error && error.message === 'passport-asr-invalid-response') throw error
    throw new Error('passport-asr-network-failed')
  }
}
