import { doubaoVoiceMatchesModel, doubaoVoicePresets } from '../../doubao-voices.js'
import { BREEZE_TTS_MODELS, BREEZE_VOICE_PRESETS, DOUBAO_TTS_MODELS, DOUBAO_V3_MODEL, doubaoVoiceField, FISH_TTS_MODELS, FISH_VOICE_PRESETS, TTS_VOICE_DESIGN_PRESETS, TTS_VOICE_PRESETS, TTS_VOICES } from '../shared.js'
import type { SpeechEngineState } from '../../host-api.js'
import type { QqbotVoice, ResolvedTtsSettings, StudioRole, TtsProvider } from '../../types/index.js'
import type { VoiceIdLibrary } from './voice-reading-options.js'
import type { ApiKeyStatus } from './api-key-state.js'

export type QqVoiceCandidate = Omit<QqbotVoice, 'id'>

export function qqVoiceKey(voice: QqVoiceCandidate): string {
  return JSON.stringify([voice.provider, voice.model, voice.voice, voice.voiceDesignPrompt, voice.configurationId])
}

export function selectedQqProviderModel(
  provider: QqbotVoice['provider'],
  settings: ResolvedTtsSettings,
  engine: SpeechEngineState | null,
): string {
  const external = engine?.external ?? (engine?.provider.startsWith('external:') ? engine : null)
  if (provider.startsWith('external:')) return external?.provider === provider ? (external.selection?.model ?? '') : ''
  if (provider === 'xiaomi') return settings.model === 'browser-local-fallback' ? 'mimo-v2.5-tts' : settings.model
  if (provider === 'doubao') return settings.doubaoModel
  if (provider === 'fish') return settings.fishModel
  return settings.breezeModel
}

export function qqVoiceAvailable(voice: QqVoiceCandidate, settings: ResolvedTtsSettings, engine: SpeechEngineState | null, statuses: Record<TtsProvider, ApiKeyStatus>): boolean {
  const external = engine?.external ?? (engine?.provider.startsWith('external:') ? engine : null)
  if (voice.provider.startsWith('external:')) {
    return external?.provider === voice.provider
      && external.ready
      && (external.configurationId ?? '') === voice.configurationId
      && !!external.selection
      && voice.model === external.selection.model
      && !!external.models?.some(model => model.id === voice.model && model.voices.some(item => item.id === voice.voice))
  }
  const provider = voice.provider as TtsProvider
  if (statuses[provider] !== 'recognized' || provider === 'doubao' && !settings.doubaoEnabled || provider === 'fish' && !settings.fishEnabled || provider === 'breeze' && !settings.breezeEnabled) return false
  if (voice.model !== selectedQqProviderModel(provider, settings, engine)) return false
  if (provider === 'xiaomi') {
    return voice.model === 'mimo-v2.5-tts'
      ? TTS_VOICES.includes(voice.voice as typeof TTS_VOICES[number])
      : voice.model === 'mimo-v2.5-tts-voicedesign' && !!voice.voiceDesignPrompt.trim()
  }
  if (provider === 'doubao') return DOUBAO_TTS_MODELS.includes(voice.model as typeof DOUBAO_TTS_MODELS[number]) && !!voice.voice.trim() && doubaoVoiceMatchesModel(voice.model, voice.voice)
  if (provider === 'fish') return FISH_TTS_MODELS.includes(voice.model as typeof FISH_TTS_MODELS[number])
  return provider === 'breeze' && BREEZE_TTS_MODELS.includes(voice.model as typeof BREEZE_TTS_MODELS[number]) && !!voice.voice.trim()
}

export function buildQqVoiceCatalog(settings: ResolvedTtsSettings, engine: SpeechEngineState | null, library: VoiceIdLibrary, roles: readonly StudioRole[] = []): QqVoiceCandidate[] {
  const external = engine?.external ?? (engine?.provider.startsWith('external:') ? engine : null)
  const choices = new Map<string, QqVoiceCandidate>()
  const add = (provider: QqbotVoice['provider'], model: string, voice: string, name: string, voiceDesignPrompt = '', configurationId = ''): void => {
    const item = { provider, model, voice, name, voiceDesignPrompt, configurationId }
    const key = qqVoiceKey(item)
    if (!choices.has(key)) choices.set(key, item)
  }
  const custom = (kind: keyof VoiceIdLibrary, values: readonly string[], provider: QqbotVoice['provider'], model: string): void => {
    for (const raw of values) {
      const id = raw.trim()
      if (id) add(provider, model, id, library[kind]?.names[id]?.trim() || id)
    }
  }

  const xiaomiModel = selectedQqProviderModel('xiaomi', settings, engine)
  if (xiaomiModel === 'mimo-v2.5-tts') {
    for (const item of TTS_VOICE_PRESETS) add('xiaomi', 'mimo-v2.5-tts', item.value, item.value)
  } else if (xiaomiModel === 'mimo-v2.5-tts-voicedesign') {
    for (const item of TTS_VOICE_DESIGN_PRESETS) add('xiaomi', 'mimo-v2.5-tts-voicedesign', '', item.label, item.prompt)
    for (const prompt of [settings.voiceDesignPrompt, settings.voiceDesignCustomPrompt]) {
      if (prompt.trim() && !TTS_VOICE_DESIGN_PRESETS.some(item => item.prompt === prompt)) add('xiaomi', 'mimo-v2.5-tts-voicedesign', '', '自定义音色设计', prompt)
    }
  }

  const doubaoModel = settings.doubaoModel
  const doubaoKind = doubaoModel === DOUBAO_V3_MODEL ? 'doubaoV3' : doubaoModel === 'seed-icl-2.0' ? 'cloned' : 'standard'
  for (const item of doubaoVoicePresets(doubaoModel)) add('doubao', doubaoModel, item.value, library[doubaoKind]?.names[item.value]?.trim() || item.name)
  custom(doubaoKind, [settings[doubaoVoiceField(doubaoModel)], ...library[doubaoKind]?.history ?? []], 'doubao', doubaoModel)

  const fishModel = settings.fishModel
  add('fish', fishModel, '', 'Fish 默认声线')
  for (const item of FISH_VOICE_PRESETS) add('fish', fishModel, item.value, library.fish?.names[item.value]?.trim() || item.name)
  custom('fish', [settings.fishVoice, ...library.fish?.history ?? []], 'fish', fishModel)

  const breezeModel = settings.breezeModel
  for (const item of BREEZE_VOICE_PRESETS) add('breeze', breezeModel, item.value, library.breeze?.names[item.value]?.trim() || item.name)
  custom('breeze', [settings.breezeVoice, ...library.breeze?.history ?? []], 'breeze', breezeModel)

  if (external?.provider.startsWith('external:') && external.ready && external.selection?.model) {
    const selectedModel = external.models?.find(model => model.id === external.selection?.model)
    if (selectedModel) {
      for (const voice of selectedModel.voices) {
        add(external.provider, selectedModel.id, voice.id, voice.name, '', external.configurationId ?? '')
      }
    }
  }

  for (const role of roles) {
    if (role.enabled === false || role.provider === 'moss') continue
    if (role.provider.startsWith('external:') && (role.provider !== external?.provider || (external.configurationId !== undefined && role.configurationId !== external.configurationId))) continue
    if (role.model !== selectedQqProviderModel(role.provider, settings, engine)) continue
    if (role.provider === 'xiaomi' && role.model === 'mimo-v2.5-tts-voicedesign') {
      if (role.voiceDesignPrompt?.trim()) add('xiaomi', role.model, '', role.name, role.voiceDesignPrompt)
    } else if (role.voice.trim() || role.provider === 'fish') {
      add(role.provider, role.model, role.voice, role.name, '', role.provider.startsWith('external:') ? external?.configurationId ?? '' : '')
    }
  }

  return [...choices.values()]
}
