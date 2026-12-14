import type { SpeechAudio, SpeechRequest, PreparedSpeechSynthesis } from '../host-api.js'
import type { ResolvedTtsSettings } from '../shared.js'
import { AudioCache, buildAudioCacheKey } from './audio-cache.js'
import { completeAudioLimit } from './validation.js'
import { TtsProviderError } from './provider-error.js'

interface Flight {
  controller: AbortController
  result: Promise<SpeechAudio>
  listeners: number
}

function canceled() { return new TtsProviderError('tts-canceled', 'Speech synthesis canceled.', 499) }

/** Each caller owns its cancellation and its returned samples. Only the last departure cancels the upstream work. */
export class AudioRequests {
  private readonly cache = new AudioCache()
  private readonly pending = new Map<string, Flight>()

  clear(): void { this.cache.clear() }

  async run(request: SpeechRequest, text: string, snapshot: PreparedSpeechSynthesis, settings: ResolvedTtsSettings,
    produce: (signal: AbortSignal) => Promise<SpeechAudio>): Promise<SpeechAudio> {
    const { signal } = request
    if (signal?.aborted) throw canceled()
    if (request.bypassCache) return produce(signal ?? new AbortController().signal)
    const { configFingerprint, format, engineRevision } = snapshot
    const limit = completeAudioLimit(settings, format === 'silk' ? 'wav' : format)
    const cacheKey = buildAudioCacheKey({ configFingerprint, text, limit })
    const hit = this.cache.get(cacheKey)
    if (hit) return hit
    const key = buildAudioCacheKey({
      cacheKey, engineRevision, timeout: settings.requestTimeoutMs, maxDurationMs: request.maxDurationMs,
      followDefault: request.provider === undefined || request.engineRevision !== undefined,
    })
    let flight = this.pending.get(key)
    if (!flight) {
      const controller = new AbortController()
      const result = produce(controller.signal).then(audio => {
        controller.signal.throwIfAborted()
        this.cache.set(cacheKey, audio)
        return audio
      }).finally(() => {
        if (this.pending.get(key)?.controller === controller) this.pending.delete(key)
      })
      flight = { controller, result, listeners: 0 }
      this.pending.set(key, flight)
    }
    const job = flight
    job.listeners++
    return new Promise<SpeechAudio>((resolve, reject) => {
      const abort = () => {
        if (--job.listeners === 0) {
          if (this.pending.get(key) === job) this.pending.delete(key)
          job.controller.abort(canceled())
        }
        reject(canceled())
      }
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) abort()
      job.result.then(audio => {
        signal?.removeEventListener('abort', abort)
        if (!signal?.aborted) resolve({ ...audio, data: Buffer.from(audio.data) })
      }, error => {
        signal?.removeEventListener('abort', abort)
        reject(error)
      })
    })
  }
}
