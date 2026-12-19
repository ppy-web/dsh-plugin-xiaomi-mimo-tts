import { postTtsRoute, readHttpErrorPayload } from './playback-helpers.js'

export type FallbackReason = 'credentials' | 'auth' | 'quota' | 'rate' | 'timeout' | 'network' | 'service' | 'voice' | 'failed'

const noFallback = new Set([
  'tts-canceled', 'speech-engine-changed', 'speech-engine-unavailable', 'speech-service-disposed',
  'autoplay-blocked', 'play-failed', 'segment-play-failed', 'text-required', 'no-text',
  'pcm-pause-buffer-limit', 'stream-buffer-limit',
])

// Only pass a fixed reason to the UI. Provider messages can include request data.
export function fallbackReason(error: unknown): FallbackReason | null {
  if (!(error instanceof Error)) return 'failed'
  if (error.name === 'AbortError' || error.name === 'NotAllowedError') return null
  const code = 'code' in error && typeof error.code === 'string' ? error.code : error.message
  if (noFallback.has(code)) return null
  if (code === 'api-key-not-configured') return 'credentials'
  if (code === 'api-key-rejected') return 'auth'
  if (code === 'quota-exceeded') return 'quota'
  if (code === 'rate-limited') return 'rate'
  if (error.name === 'TimeoutError' || code === 'timeout' || code === 'tts-timeout' || code === 'xiaomi-timeout') return 'timeout'
  if (code === 'voice-unavailable' || code === 'voice-required' || code === 'resource-unavailable') return 'voice'
  if (error instanceof TypeError) return 'network'
  if (code === 'service-unavailable' || code === 'stream-audio-empty' || code === 'stream-incomplete' || code === 'stream-response-empty') return 'service'
  return 'failed'
}

async function responseError(response: Response): Promise<Error> {
  const { status } = response
  const { code, upstreamCode } = await readHttpErrorPayload(response)
  if (noFallback.has(code) || code === 'api-key-not-configured' || code === 'api-key-rejected') return new Error(code)
  if (status === 499) return new Error('tts-canceled')
  if (status === 402 || code === 'quota-exceeded' || /^(?:insufficient_quota|quota_exceeded|insufficient_balance)$/i.test(upstreamCode)) return new Error('quota-exceeded')
  if (status === 401 || status === 403) return new Error('api-key-rejected')
  if (status === 429 || code === 'rate-limited') return new Error('rate-limited')
  if (status === 408 || status === 504 || code === 'tts-timeout') return new Error('tts-timeout')
  if (status === 409 && !code) return new Error('speech-engine-changed')
  if ([500, 502, 503].includes(status) && (!code || code === 'tts-request-failed' || code.endsWith('-api-error'))) return new Error('service-unavailable')
  return new Error(code || 'request-failed')
}

function waitForRetry(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason) }
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve() }, 250)
    signal.addEventListener('abort', abort, { once: true })
  })
}

// Reuse the original voice and engine revision. Never restart an accepted PCM stream.
export async function requestCloudAudio<T>(
  route: string, body: Record<string, unknown>, signal: AbortSignal, read: (response: Response) => Promise<T>,
  stream?: { started: () => boolean },
): Promise<T> {
  const request = async () => {
    signal.throwIfAborted()
    const response = await postTtsRoute(route, body, signal, stream ? 'application/octet-stream, text/event-stream' : undefined)
    if (!response.ok) throw await responseError(response)
    return read(response)
  }
  try { return await request() }
  catch (error) {
    const reason = fallbackReason(error)
    if (signal.aborted || stream?.started() || String(body.provider).startsWith('external:')
      || (reason !== 'timeout' && reason !== 'network' && reason !== 'service')) throw error
    await waitForRetry(signal)
    return request()
  }
}
