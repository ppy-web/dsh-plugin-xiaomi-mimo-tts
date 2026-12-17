import type { TtsSettings, ResolvedTtsSettings } from '../types/index.js'
import { AUDIO_RESPONSE_STYLES, READ_ALOUD_WAVE_STYLES, DEFAULT_TTS_SETTINGS, TTS_LOCAL_VOICE_ENGINES, TTS_READ_SCOPES, TTS_AVATAR_STYLES, TTS_VOICE_DESIGN_PRESETS, SOUND_PACKS, DOUBAO_TTS_MODELS, FISH_TTS_MODELS, ANNOUNCEMENT_SOURCES } from '../types/index.js'
import { CALL_TONES, CALL_AVATARS, CALL_PAUSES, CALL_POSITIONS, CALL_SENSITIVITIES } from '../types/voice-call.js'
import { OPTIONAL_TTS_PROVIDERS, TTS_PROVIDER_SWITCH } from '../types/providers.js'
import { DEFAULT_MOSS_BASE_URL } from '../constants.js'
import { normalizeVoiceRate } from './encoding.js'
import { normalizeQqbotVoices } from '../types/qqbot-voice.js'
export function resolveTtsSettings(value: TtsSettings | undefined): ResolvedTtsSettings {
  const resolved = { ...DEFAULT_TTS_SETTINGS, ...value }
  const soundVolume = Number.isFinite(resolved.soundVolume) ? Math.max(0, Math.min(1, resolved.soundVolume)) : DEFAULT_TTS_SETTINGS.soundVolume
  const voiceVolume = Number.isFinite(resolved.voiceVolume) ? Math.max(0, Math.min(1, resolved.voiceVolume)) : DEFAULT_TTS_SETTINGS.voiceVolume
  const voiceRate = normalizeVoiceRate(resolved.voiceRate); const savedReadScope = value?.readScope === 'first-segment' ? 'concise' : value?.readScope
  const readScope = savedReadScope !== undefined && TTS_READ_SCOPES.includes(savedReadScope)
    ? savedReadScope
    : value?.voiceDesignPlaybackMode === 'first-segment' ? 'concise' : DEFAULT_TTS_SETTINGS.readScope
  const model = resolved.model === 'browser-local-fallback' ? 'mimo-v2.5-tts' : resolved.model
  const voiceDesignCustomPrompt = typeof value?.voiceDesignCustomPrompt === 'string'
    ? value.voiceDesignCustomPrompt
    : TTS_VOICE_DESIGN_PRESETS.some((item) => item.prompt === resolved.voiceDesignPrompt) ? DEFAULT_TTS_SETTINGS.voiceDesignCustomPrompt : resolved.voiceDesignPrompt
  const mossEnabled = resolved.mossEnabled === true
  const localVoiceEngine = TTS_LOCAL_VOICE_ENGINES.includes(resolved.localVoiceEngine) && (resolved.localVoiceEngine !== 'moss' || mossEnabled) ? resolved.localVoiceEngine : 'browser'
  const mossBaseURL = typeof resolved.mossBaseURL === 'string' && resolved.mossBaseURL.trim().length > 0 ? resolved.mossBaseURL.trim().replace(/\/+$/u, '') : DEFAULT_MOSS_BASE_URL
  const optional = OPTIONAL_TTS_PROVIDERS.filter(provider => provider === 'breeze' ? resolved.breezeEnabled === true : resolved[TTS_PROVIDER_SWITCH[provider]] !== false)
  return {
    ...resolved, showInSidebar: resolved.showInSidebar === true, showInHostSettings: resolved.showInHostSettings !== false, showFeatureGuide: resolved.showFeatureGuide !== false,
    acceptExternalProviders: resolved.acceptExternalProviders !== false, useExternalProvider: resolved.acceptExternalProviders !== false && resolved.useExternalProvider !== false,
    voiceCallKeepOnSwitch: resolved.voiceCallKeepOnSwitch === true,
    voiceCallJobs: resolved.voiceCallJobs === true,
    voiceCallRingtone: CALL_TONES.includes(resolved.voiceCallRingtone) ? resolved.voiceCallRingtone : DEFAULT_TTS_SETTINGS.voiceCallRingtone,
    voiceCallIncoming: resolved.voiceCallIncoming === true, voiceCallExternal: resolved.voiceCallExternal === true,
    voiceCallEnabled: resolved.voiceCallEnabled === true,
    voiceCallPause: CALL_PAUSES.includes(resolved.voiceCallPause) ? resolved.voiceCallPause : DEFAULT_TTS_SETTINGS.voiceCallPause,
    voiceCallSensitivity: CALL_SENSITIVITIES.includes(resolved.voiceCallSensitivity) ? resolved.voiceCallSensitivity : DEFAULT_TTS_SETTINGS.voiceCallSensitivity,
    voiceCallAvatar: CALL_AVATARS.includes(resolved.voiceCallAvatar) ? resolved.voiceCallAvatar : DEFAULT_TTS_SETTINGS.voiceCallAvatar,
    voiceCallModel: typeof resolved.voiceCallModel === 'string' ? resolved.voiceCallModel : DEFAULT_TTS_SETTINGS.voiceCallModel,
    voiceCallPosition: CALL_POSITIONS.includes(resolved.voiceCallPosition) ? resolved.voiceCallPosition : DEFAULT_TTS_SETTINGS.voiceCallPosition,
    voiceCallShowHoldButton: resolved.voiceCallShowHoldButton === true,
    voiceCallImmersive: resolved.voiceCallImmersive === true,
    voiceCallSmartPause: resolved.voiceCallSmartPause !== false, voiceCallBargeIn: resolved.voiceCallBargeIn !== false,
    voiceCallWaitForReply: resolved.voiceCallWaitForReply === true,
    directorModeEnabled: resolved.directorModeEnabled !== false, voiceRecognitionService: resolved.voiceRecognitionService !== false,
    voiceSynthesisService: resolved.voiceSynthesisService !== false, qqbotEnabled: resolved.qqbotEnabled === true, qqbotVoices: normalizeQqbotVoices(resolved.qqbotVoices),
    announcementSources: ANNOUNCEMENT_SOURCES.filter(source => (Array.isArray(value?.announcementSources) ? value.announcementSources : DEFAULT_TTS_SETTINGS.announcementSources).includes(source)),
    breezeEnabled: optional.includes('breeze'), doubaoEnabled: optional.includes('doubao'), fishEnabled: optional.includes('fish'),
    fishApiKey: typeof resolved.fishApiKey === 'string' ? resolved.fishApiKey : '',
    fishModel: FISH_TTS_MODELS.includes(resolved.fishModel) ? resolved.fishModel : DEFAULT_TTS_SETTINGS.fishModel, fishVoice: typeof resolved.fishVoice === 'string' ? resolved.fishVoice : '',
    provider: optional.some(provider => provider === resolved.provider) ? resolved.provider : 'xiaomi',
    instruction: typeof resolved.instruction === 'string' ? resolved.instruction : DEFAULT_TTS_SETTINGS.instruction,
    doubaoInstruction: typeof resolved.doubaoInstruction === 'string' ? resolved.doubaoInstruction : '',
    doubaoModel: DOUBAO_TTS_MODELS.includes(resolved.doubaoModel) ? resolved.doubaoModel : 'seed-tts-2.0', model, voiceDesignCustomPrompt, localVoiceEngine, mossEnabled, mossBaseURL,
    mossVoice: typeof resolved.mossVoice === 'string' ? resolved.mossVoice : '', mossVoiceName: typeof resolved.mossVoiceName === 'string' ? resolved.mossVoiceName : '',
    autoPlay: resolved.enabled ? resolved.autoPlay : false, savingReplay: resolved.savingReplay === true, showReadingCaptions: resolved.showReadingCaptions === true, showAudioResponse: resolved.showAudioResponse === true,
    showHoloCards: resolved.showHoloCards === true, showAvatarStyle: resolved.showAvatarStyle === true,
    audioResponseStyle: AUDIO_RESPONSE_STYLES.includes(resolved.audioResponseStyle) ? resolved.audioResponseStyle : DEFAULT_TTS_SETTINGS.audioResponseStyle,
    customizeReadAloudWave: resolved.customizeReadAloudWave === true,
    readAloudWaveStyle: resolved.readAloudWaveStyle !== 'center' && resolved.readAloudWaveStyle !== 'breathe' && READ_ALOUD_WAVE_STYLES.includes(resolved.readAloudWaveStyle) ? resolved.readAloudWaveStyle : DEFAULT_TTS_SETTINGS.readAloudWaveStyle,
    readAloudWaveRainbow: resolved.readAloudWaveRainbow === true,
    importantAnnouncementsFirst: resolved.importantAnnouncementsFirst === true, soundVolume, voiceVolume, voiceRate, readScope,
    avatarStyle: resolved.avatarStyle !== 'greyscale' && TTS_AVATAR_STYLES.includes(resolved.avatarStyle) ? resolved.avatarStyle : DEFAULT_TTS_SETTINGS.avatarStyle,
    soundPack: SOUND_PACKS.includes(resolved.soundPack) ? resolved.soundPack : DEFAULT_TTS_SETTINGS.soundPack,
  }
}
