import { randomUUID } from 'node:crypto'
import type { PreparedSpeechSynthesis, SpeechSynthesisOptions } from '../host-api.js'
import { ttsApiKey, ttsSelection, type TtsProvider } from '../types/providers.js'
import type { ResolvedTtsSettings } from '../types/settings.js'
import { buildAudioCacheKey } from './audio-cache.js'
import type { PreparedExternalSpeech } from './external-providers.js'
import { TtsProviderError } from './provider-error.js'
import { upstreamModel, xiaomiSpeechContext } from './synthesis.js'
import { chatCompletionsEndpoint, completeAudioFormat, synthesisOptions } from './validation.js'

export class BuiltinSynthesisConfig {
  private readonly credentials = new Map<TtsProvider, { key: string; id: string }>()

  prepare(current: ResolvedTtsSettings, options: SpeechSynthesisOptions, engineRevision: number) {
    const settings = synthesisOptions(current, options)
    const selection = ttsSelection(settings)
    const { provider } = selection
    const model = provider === 'xiaomi' ? upstreamModel(settings) : selection.model
    const voice = model === 'mimo-v2.5-tts-voicedesign' ? undefined : selection.voice
    const format = options.format ?? completeAudioFormat(settings)
    if (!['mp3', 'wav', 'silk'].includes(format)) throw new TtsProviderError('invalid-audio-format', 'Select MP3, WAV or SILK.', 400)
    const key = ttsApiKey(settings)
    const endpoint = provider === 'xiaomi' ? chatCompletionsEndpoint(key, settings.baseURL) : undefined
    let credential = this.credentials.get(provider)
    if (credential?.key !== key) {
      credential = { key, id: randomUUID() }
      this.credentials.set(provider, credential)
    }
    const configFingerprint = buildAudioCacheKey({
      kind: 'builtin',
      provider, model, voice, format, endpoint,
      credential: credential.id,
      instruction: provider === 'xiaomi' ? xiaomiSpeechContext(settings) : 'speechInstruction' in selection ? selection.speechInstruction || undefined : undefined,
      rate: 'voiceRate' in selection ? selection.voiceRate : undefined,
    })
    const snapshot: PreparedSpeechSynthesis = { provider, model, ...(voice === undefined ? {} : { voice }), format, engineRevision, configFingerprint }
    return { settings, snapshot }
  }

  clear(): void { this.credentials.clear() }
}

export function describeExternalSynthesis(prepared: PreparedExternalSpeech, requestedFormat?: PreparedSpeechSynthesis['format']): PreparedSpeechSynthesis {
  const { state, options } = prepared
  const { provider, revision: engineRevision, configurationId } = state
  const format = requestedFormat ?? (state.formats.includes('mp3') ? 'mp3' : 'wav')
  if (!state.formats.includes(format === 'silk' ? 'wav' : format)) throw new TtsProviderError('audio-format-unsupported', undefined, 400)
  const model = options.model ?? state.selection?.model
  const voice = options.voice ?? state.selection?.voice
  const configFingerprint = buildAudioCacheKey({
    kind: 'external',
    provider, engineRevision, configurationId, model, voice, format,
    instruction: options.speechInstruction ?? state.selection?.speechInstruction ?? '',
  })
  return { provider, ...(model === undefined ? {} : { model }), ...(voice === undefined ? {} : { voice }), format, engineRevision, configFingerprint }
}
