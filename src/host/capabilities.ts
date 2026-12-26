import type { SpeechCapabilities, SpeechModelCapabilities, SpeechVoiceCapabilities } from '../host-api.js'
import { BREEZE_MAX_TEXT_LENGTH } from '../constants.js'
import { TTS_VOICES, XIAOMI_VOICE_CATALOG } from '../types/models.js'
import type { BuiltinVoice } from '../types/voice-catalog.js'
import { BREEZE_TTS_2_6_MODEL, BREEZE_TTS_MODELS, DOUBAO_V3_MODEL, BREEZE_VOICE_PRESETS, DOUBAO_TTS_MODELS, FISH_TTS_MODELS, FISH_VOICE_PRESETS, TTS_PROVIDERS, ttsApiKey, ttsSelection } from '../types/providers.js'
import type { TtsProvider } from '../types/providers.js'
import type { ResolvedTtsSettings } from '../types/settings.js'
import { doubaoVoicePresets } from '../doubao-voices.js'
import { TtsProviderError } from './provider-error.js'
import { validateSynthesisSettings } from './validation.js'

export function isBuiltinProviderEnabled(settings: ResolvedTtsSettings, provider: TtsProvider): boolean {
  if (provider === 'xiaomi') return true
  if (provider === 'doubao') return settings.doubaoEnabled === true
  if (provider === 'fish') return settings.fishEnabled === true
  return settings.breezeEnabled === true
}

export function filterSelectedModels<T extends { id: string }>(models: readonly T[], selectedModel: string): T[] {
  if (selectedModel) return models.filter(model => model.id === selectedModel)
  return models.length === 1 ? [...models] : []
}

export function filterExposedCapabilities(capabilities: SpeechCapabilities, settings: ResolvedTtsSettings): SpeechCapabilities {
  const providers = capabilities.providers.flatMap(provider => {
    if (provider.id.startsWith('external:')) {
      if (provider.ready !== true) return []
      return [{ ...provider, models: filterSelectedModels(provider.models, provider.selectedModel) }]
    }
    if (!TTS_PROVIDERS.includes(provider.id as TtsProvider)) return []
    if (!isBuiltinProviderEnabled(settings, provider.id as TtsProvider)) return []
    if (!provider.configured || provider.unavailableReason === 'api-key-not-configured' || provider.unavailableReason === 'api-key-rejected') return []
    return [{ ...provider, models: filterSelectedModels(provider.models, provider.selectedModel) }]
  })
  return { ...capabilities, providers }
}

function catalogVoice(voice: BuiltinVoice): SpeechVoiceCapabilities {
  return {
    id: voice.value,
    name: voice.name,
    language: voice.language,
    ...(voice.gender === undefined ? {} : { gender: voice.gender }),
    ...(voice.ageGroup === undefined ? {} : { ageGroup: voice.ageGroup }),
  }
}

export function speechCapabilities(settings: ResolvedTtsSettings): SpeechCapabilities {
  return {
    provider: settings.provider, formats: ['mp3', 'wav', 'silk'],
    providers: TTS_PROVIDERS.map(id => {
      const selected = { ...settings, provider: id }; const selection = ttsSelection(selected); let unavailableReason: string | undefined
      try { validateSynthesisSettings(selected) } catch (error) { unavailableReason = error instanceof TtsProviderError ? error.code : 'invalid-configuration' }
      let models: SpeechModelCapabilities[]
      if (id === 'xiaomi') {
        const voices = TTS_VOICES.map(id => {
          const voice = XIAOMI_VOICE_CATALOG.findByValue(id)
          return voice === undefined ? { id, name: id } : catalogVoice(voice)
        })
        models = ['mimo-v2.5-tts', 'mimo-v2.5-tts-voicedesign'].map(model => ({
          id: model, voices: model === 'mimo-v2.5-tts' ? voices : [], customVoice: false, voiceDesign: model.endsWith('-voicedesign'), speechInstruction: true, audioTags: model === 'mimo-v2.5-tts', voiceRate: false, streaming: model === 'mimo-v2.5-tts', duplex: false,
        }))
      } else if (id === 'doubao') {
        models = DOUBAO_TTS_MODELS.map(model => ({
          id: model, voices: doubaoVoicePresets(model).map(catalogVoice), customVoice: true, voiceDesign: false, speechInstruction: model !== 'seed-icl-2.0', audioTags: model === DOUBAO_V3_MODEL, voiceRate: true, streaming: true, duplex: true,
        }))
      } else if (id === 'fish') {
        models = FISH_TTS_MODELS.map(model => ({
          id: model, voices: FISH_VOICE_PRESETS.map(catalogVoice), customVoice: true, voiceDesign: false, speechInstruction: false, audioTags: model !== 'drama-3', voiceRate: true, streaming: true, duplex: false,
        }))
      } else {
        models = BREEZE_TTS_MODELS.map(model => ({
          id: model, voices: BREEZE_VOICE_PRESETS.map(catalogVoice), customVoice: true, voiceDesign: false, speechInstruction: true, audioTags: true, voiceRate: true, streaming: true, duplex: model === BREEZE_TTS_2_6_MODEL,
        }))
      }
      return {
        id, configured: ttsApiKey(selected).length > 0, ready: unavailableReason === undefined, ...(unavailableReason === undefined ? {} : { unavailableReason }),
        selectedModel: selection.model, selectedVoice: selection.voice, maxTextLength: id === 'breeze' ? Math.min(settings.maxTextLength, BREEZE_MAX_TEXT_LENGTH) : settings.maxTextLength,
        models,
      }
    }),
  }
}
