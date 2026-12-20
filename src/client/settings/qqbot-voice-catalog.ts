import { BREEZE_TTS_MODELS, BREEZE_VOICE_PRESETS, DOUBAO_TTS_MODELS, DOUBAO_V3_MODEL, doubaoVoiceField, doubaoVoiceMatchesModel, doubaoVoicePresets, FISH_TTS_MODELS, FISH_VOICE_PRESETS, TTS_VOICE_DESIGN_PRESETS, TTS_VOICE_PRESETS, TTS_VOICES } from '../shared.js'
import type { SpeechEngineState } from '../../host-api.js'
import type { QqbotVoice, ResolvedTtsSettings, StudioRole, TtsProvider } from '../../types/index.js'
import type { VoiceIdLibrary } from './voice-reading-options.js'
import type { ApiKeyStatus } from './api-key-state.js'
export type QqVoiceCandidate = Omit<QqbotVoice, 'id'>
export function qqVoiceKey(voice: QqVoiceCandidate): string { return JSON.stringify([voice.provider, voice.model, voice.voice, voice.voiceDesignPrompt, voice.configurationId]) }
export function qqVoiceAvailable(voice: QqVoiceCandidate, settings: ResolvedTtsSettings, engine: SpeechEngineState | null, statuses: Record<TtsProvider, ApiKeyStatus>): boolean {
  engine = engine?.external ?? (engine?.provider.startsWith('external:') ? engine : null)
  if (voice.provider.startsWith('external:')) return engine?.provider === voice.provider && engine.ready && (engine.configurationId ?? '') === voice.configurationId && !!engine.selection
    && !!engine.models?.some(model => model.id === voice.model && model.voices.some(item => item.id === voice.voice))
  const provider = voice.provider as TtsProvider
  if (statuses[provider] !== 'recognized' || provider === 'doubao' && !settings.doubaoEnabled || provider === 'fish' && !settings.fishEnabled || provider === 'breeze' && !settings.breezeEnabled) return false
  if (provider === 'xiaomi') return voice.model === 'mimo-v2.5-tts'
    ? TTS_VOICES.includes(voice.voice as typeof TTS_VOICES[number])
    : voice.model === 'mimo-v2.5-tts-voicedesign' && !!voice.voiceDesignPrompt.trim()
  if (provider === 'doubao') return DOUBAO_TTS_MODELS.includes(voice.model as typeof DOUBAO_TTS_MODELS[number]) && !!voice.voice.trim() && doubaoVoiceMatchesModel(voice.model, voice.voice)
  if (provider === 'fish') return FISH_TTS_MODELS.includes(voice.model as typeof FISH_TTS_MODELS[number])
  return provider === 'breeze' && BREEZE_TTS_MODELS.includes(voice.model as typeof BREEZE_TTS_MODELS[number]) && !!voice.voice.trim()
}
export function buildQqVoiceCatalog(settings: ResolvedTtsSettings, engine: SpeechEngineState | null, library: VoiceIdLibrary, roles: readonly StudioRole[] = []): QqVoiceCandidate[] {
  engine = engine?.external ?? (engine?.provider.startsWith('external:') ? engine : null); const choices = new Map<string, QqVoiceCandidate>()
  const add = (provider: QqbotVoice['provider'], model: string, voice: string, name: string, voiceDesignPrompt = '', configurationId = ''): void => {
    const item = { provider, model, voice, name, voiceDesignPrompt, configurationId }; const key = qqVoiceKey(item); if (!choices.has(key)) choices.set(key, item)
  }
  const custom = (kind: keyof VoiceIdLibrary, values: readonly string[], provider: QqbotVoice['provider'], model: string): void => {
    for (const raw of values) { const id = raw.trim(); if (id) add(provider, model, id, library[kind]?.names[id]?.trim() || id) }
  }
  for (const item of TTS_VOICE_PRESETS) add('xiaomi', 'mimo-v2.5-tts', item.value, item.value)
  for (const item of TTS_VOICE_DESIGN_PRESETS) add('xiaomi', 'mimo-v2.5-tts-voicedesign', '', item.label, item.prompt)
  for (const prompt of [settings.voiceDesignPrompt, settings.voiceDesignCustomPrompt]) {
    if (prompt.trim() && !TTS_VOICE_DESIGN_PRESETS.some(item => item.prompt === prompt)) add('xiaomi', 'mimo-v2.5-tts-voicedesign', '', '自定义音色设计', prompt)
  }
  for (const model of DOUBAO_TTS_MODELS) {
    const kind = model === DOUBAO_V3_MODEL ? 'doubaoV3' : model === 'seed-icl-2.0' ? 'cloned' : 'standard'
    for (const item of doubaoVoicePresets(model)) add('doubao', model, item.value, library[kind]?.names[item.value]?.trim() || item.name)
    custom(kind, [settings[doubaoVoiceField(model)], ...library[kind]?.history ?? []], 'doubao', model)
  }
  for (const model of FISH_TTS_MODELS) {
    add('fish', model, '', 'Fish 默认声线'); for (const item of FISH_VOICE_PRESETS) add('fish', model, item.value, library.fish?.names[item.value]?.trim() || item.name)
    custom('fish', [settings.fishVoice, ...library.fish?.history ?? []], 'fish', model)
  }
  for (const model of BREEZE_TTS_MODELS) {
    for (const item of BREEZE_VOICE_PRESETS) add('breeze', model, item.value, library.breeze?.names[item.value]?.trim() || item.name)
    custom('breeze', [settings.breezeVoice, ...library.breeze?.history ?? []], 'breeze', model)
  }
  if (engine?.provider.startsWith('external:')) {
    for (const model of engine.models ?? []) for (const voice of model.voices) { add(engine.provider, model.id, voice.id, voice.name, '', engine.configurationId ?? '') }
  }
  for (const role of roles) {
    if (role.provider === 'moss') continue
    if (role.provider.startsWith('external:') && (role.provider !== engine?.provider || (engine.configurationId !== undefined && role.configurationId !== engine.configurationId))) continue
    if (role.provider === 'xiaomi' && role.model === 'mimo-v2.5-tts-voicedesign') { if (role.voiceDesignPrompt?.trim()) add('xiaomi', role.model, '', role.name, role.voiceDesignPrompt) } else if (role.voice.trim() || role.provider === 'fish') {
      add(role.provider, role.model, role.voice, role.name, '', role.provider.startsWith('external:') ? engine?.configurationId ?? '' : '')
    }
  }
  return [...choices.values()]
}
