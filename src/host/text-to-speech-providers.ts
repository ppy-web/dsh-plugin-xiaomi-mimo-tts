import type { Context } from '@deepseek-ai/cordis'
import type { SpeechSynthesisError } from '@deepseek-ai/dsh-text-to-speech'
import type { SynthesisFailureCode, SynthesisProvider, SynthesisProviderId } from '@deepseek-ai/dsh-text-to-speech/types'
import { BREEZE_MAX_TEXT_LENGTH } from '../constants.js'
import { DOUBAO_VOICE_PRESETS } from '../doubao-voices.js'
import { playbackPcm } from '../passport/audio.js'
import { TTS_VOICES } from '../types/models.js'
import { BREEZE_VOICE_PRESETS, FISH_VOICE_PRESETS, ttsSelection } from '../types/providers.js'
import type { ResolvedTtsSettings } from '../types/settings.js'
import { prepareSpeechRequest, synthesizeCompleteAudio } from './complete-synthesis.js'
import type { SynthesisRuntime } from './complete-synthesis.js'
import { PcmQueue } from './pcm-queue.js'
import { TtsProviderError } from './provider-error.js'
import { streamSynthesis } from './stream-synthesis.js'
import { validateSynthesisSettings } from './validation.js'

type Source = 'xiaomi' | 'doubao' | 'fish' | 'breeze'
type Subscribe = (listener: () => void) => () => void
const SOURCES = [
  { source: 'xiaomi', id: 'xiaomi-mimo-tts', name: 'Xiaomi MiMo' },
  { source: 'doubao', id: 'xiaomi-mimo-tts-doubao', name: 'Doubao' },
  { source: 'fish', id: 'xiaomi-mimo-tts-fish', name: 'Fish Audio' },
  { source: 'breeze', id: 'xiaomi-mimo-tts-breeze', name: 'Breeze' },
] as const
const FAILURE_CODES: Readonly<Record<string, SynthesisFailureCode>> = {
  'api-key-not-configured': 'service-unavailable',
  'api-key-rejected': 'api-key-invalid',
  'rate-limited': 'rate-limited',
  'resource-unavailable': 'quota-exceeded',
  'content-filtered': 'text-rejected',
  'tts-timeout': 'timeout',
}

async function synthesisFailure(error: unknown): Promise<SpeechSynthesisError> {
  const { SpeechSynthesisError } = await import('@deepseek-ai/dsh-text-to-speech')
  if (error instanceof SpeechSynthesisError) return error
  const known = error instanceof TtsProviderError ? error : undefined
  const code = known && Object.hasOwn(FAILURE_CODES, known.code) ? FAILURE_CODES[known.code]!
    : known?.status === 401 || known?.status === 403 ? 'api-key-invalid'
      : known?.status === 402 ? 'quota-exceeded' : known?.status === 429 ? 'rate-limited'
        : known && known.status >= 500 ? 'service-unavailable' : 'service-error'
  // Upstream errors may echo credentials; only the classified failure leaves this adapter.
  return new SpeechSynthesisError(code, 'Voice Studio speech synthesis failed.')
}

function voices(settings: ResolvedTtsSettings): string[] {
  if (settings.provider === 'xiaomi' && settings.model === 'mimo-v2.5-tts-voicedesign') return ['Voice Design']
  const saved = ttsSelection(settings).voice.trim()
  const presets = settings.provider === 'xiaomi' ? [...TTS_VOICES]
    : settings.provider === 'doubao' ? settings.doubaoModel === 'seed-icl-2.0' ? [] : DOUBAO_VOICE_PRESETS.map(voice => voice.value)
      : settings.provider === 'fish' ? ['default', ...FISH_VOICE_PRESETS.map(voice => voice.value)]
        : BREEZE_VOICE_PRESETS.map(voice => voice.value)
  const offered = [...new Set([saved, ...presets].filter(Boolean))]
  // The registry requires a non-empty roster even while a cloned voice is unconfigured.
  return offered.length ? offered : ['default']
}

/** Each provider reads its own saved configuration, independently of the plugin's selected engine. */
export function textToSpeechProvider(source: Source, current: () => ResolvedTtsSettings, subscribe: Subscribe,
  runtime: Pick<SynthesisRuntime, 'connectDoubao'> = {}): SynthesisProvider {
  const identity = SOURCES.find(item => item.source === source)!
  const read = (): ResolvedTtsSettings => ({ ...current(), provider: source })
  return {
    get info() {
      const settings = read()
      return {
        id: identity.id as SynthesisProviderId, name: identity.name, location: 'cloud' as const,
        audio: { encoding: 'pcm-s16le' as const, sampleRate: 24000 },
        maxCharacters: source === 'breeze' ? Math.min(settings.maxTextLength, BREEZE_MAX_TEXT_LENGTH) : settings.maxTextLength,
        voices: voices(settings),
      }
    },
    availability: {
      snapshot() {
        const settings = read()
        try {
          if (!settings.voiceSynthesisService) throw new Error('disabled')
          validateSynthesisSettings(settings)
          return { phase: 'ready' }
        } catch { return { phase: 'failed', message: 'Configure this speech provider in Voice Studio.' } }
      },
      subscribe,
    },
    async *synthesize(input, caller) {
      caller.throwIfAborted()
      const settings = read()
      if (!settings.voiceSynthesisService) throw await synthesisFailure(new TtsProviderError('service-unavailable', undefined, 503))
      const controller = new AbortController()
      const abort = (): void => controller.abort(caller.reason)
      caller.addEventListener('abort', abort, { once: true })
      const signal = AbortSignal.any([caller, controller.signal])
      const timer = setTimeout(() => controller.abort(new TtsProviderError('tts-timeout')), settings.requestTimeoutMs)
      timer.unref()
      let task: Promise<void> | undefined
      try {
        validateSynthesisSettings(settings)
        if (!voices(settings).includes(input.voice)) throw new TtsProviderError('voice-unavailable', undefined, 400)
        const design = source === 'xiaomi' && settings.model === 'mimo-v2.5-tts-voicedesign'
        const voice = source === 'fish' && input.voice === 'default' ? '' : input.voice
        const prepared = prepareSpeechRequest(settings, { text: input.text, ...design ? {} : { voice } })
        const queue = new PcmQueue(settings.maxPausedPcmBytes, signal)
        let size = 0
        const consume = async (bytes: Uint8Array): Promise<void> => {
          size += bytes.length
          if (size + 44 > settings.maxWavAudioBytes) throw new TtsProviderError('audio-too-large')
          await queue.write(bytes)
        }
        task = (async () => {
          if (design) {
            const wave = await synthesizeCompleteAudio(prepared.settings, prepared.text, 'wav', controller, runtime)
            signal.throwIfAborted()
            await consume(playbackPcm(wave, settings.maxWavAudioBytes / 48000))
          } else await streamSynthesis(prepared.settings, prepared.text, signal, consume, runtime)
          signal.throwIfAborted()
          if (!size || size % 2) throw new TtsProviderError('invalid-audio-format')
        })()
        void task.then(() => { clearTimeout(timer); queue.end() }, error => { clearTimeout(timer); queue.end(error) })
        for await (const bytes of queue) yield bytes
        await task
      } catch (error) {
        caller.throwIfAborted()
        throw await synthesisFailure(controller.signal.aborted ? controller.signal.reason : error)
      } finally {
        clearTimeout(timer)
        caller.removeEventListener('abort', abort)
        controller.abort()
        await task?.catch(() => {})
      }
    },
  }
}

/** Register without changing the Host's selection; disabling joins every withdrawn provider. */
export function registerTextToSpeechProviders(ctx: Context, current: () => ResolvedTtsSettings, subscribe: Subscribe): void {
  ctx.effect(() => {
    let disposed = false
    let pending = Promise.resolve()
    const registrations = new Map<Source, () => Promise<void>>()
    const withdraw = async (): Promise<void> => {
      const active = [...registrations.values()]
      registrations.clear()
      await Promise.allSettled(active.map(remove => remove()))
    }
    const update = (): void => {
      pending = pending.then(async () => {
        if (disposed || !current().voiceSynthesisService) { await withdraw(); return }
        try {
          for (const { source } of SOURCES) {
            if (!registrations.has(source)) registrations.set(source, ctx.textToSpeech.register(textToSpeechProvider(source, current, subscribe)))
          }
        } catch (error) { await withdraw(); throw error }
      }).catch(() => ctx.logger.error('xiaomi-mimo-tts: unable to update Host speech synthesis providers'))
    }
    const unsubscribe = subscribe(update)
    update()
    return async () => { disposed = true; unsubscribe(); update(); await pending }
  }, 'xiaomi-mimo-tts: Host speech synthesis providers')
}
