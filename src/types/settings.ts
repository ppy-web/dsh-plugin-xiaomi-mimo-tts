import { DEFAULT_CALL_PREFERENCES, type CallPreferences } from './voice-call.js'
import type { TtsFormat, TtsLocalSpeechMode, TtsLocalVoiceEngine, TtsModel, TtsReadScope, TtsVoiceDesignPlaybackMode } from './models.js'
import type { SoundPack } from './sound.js'
import type { BreezeTtsModel, DoubaoTtsModel, FishTtsModel, TtsProvider } from './providers.js'
import type { QqbotVoice } from './qqbot-voice.js'
import { DEFAULT_MAX_MP3_AUDIO_BYTES, DEFAULT_MAX_PAUSED_PCM_BYTES, DEFAULT_MAX_WAV_AUDIO_BYTES, DEFAULT_MOSS_BASE_URL, TOKEN_PLAN_TTS_BASE_URL } from '../constants.js'
import { DEFAULT_CALL_SETTINGS, type CallSettings } from './voice-call.js'
import { DEFAULT_SOUND_SETTINGS } from './sound.js'
export const TTS_AVATAR_STYLES = ['default', 'pastel', 'sunrise'] as const
export type TtsAvatarStyle = typeof TTS_AVATAR_STYLES[number]
export const ANNOUNCEMENT_SOURCES = ['dsh-pet', 'dsh-whale-musume', 'question-titles', 'approvals', 'job-results', 'subagent-results'] as const
export type AnnouncementSourceId = typeof ANNOUNCEMENT_SOURCES[number]
export const QQBOT_SPEECH_LIMITS = { qqbotMaxAutoCharacters: 12000, qqbotMaxDurationSeconds: 6000 } as const
export const AUDIO_RESPONSE_STYLES = ['aura-field', 'siri-wave-line', 'siri-sheet'] as const
export type AudioResponseStyle = typeof AUDIO_RESPONSE_STYLES[number]
export const READ_ALOUD_WAVE_STYLES = ['default', 'stagger', 'dots', 'wave'] as const
export type ReadAloudWaveStyle = typeof READ_ALOUD_WAVE_STYLES[number]
export interface TtsSettings extends Partial<CallSettings>, Partial<CallPreferences> {
  voiceCallEnabled?: boolean; voiceCallIncoming?: boolean; voiceCallExternal?: boolean
  showInSidebar?: boolean; showInHostSettings?: boolean; showFeatureGuide?: boolean; acceptExternalProviders?: boolean; useExternalProvider?: boolean; avoidHostReadAloud?: boolean
  directorModeEnabled?: boolean; voiceRecognitionService?: boolean; voiceSynthesisService?: boolean; qqbotEnabled?: boolean; qqbotMaxAutoCharacters?: number; qqbotMaxDurationSeconds?: number
  qqbotVoices?: QqbotVoice[]; announcementSources?: AnnouncementSourceId[]; provider?: TtsProvider; doubaoEnabled?: boolean; doubaoApiKey?: string; doubaoModel?: DoubaoTtsModel
  doubaoVoice?: string; doubaoV3Voice?: string; doubaoClonedVoice?: string; doubaoInstruction?: string; fishEnabled?: boolean; fishApiKey?: string; fishModel?: FishTtsModel; fishVoice?: string
  /** Deprecated playback master switch, only used while migrating old profiles. */
  enabled?: boolean
  linkedPlayback?: boolean
  breezeEnabled?: boolean; breezeApiKey?: string; breezeModel?: BreezeTtsModel; breezeVoice?: string; breezeInstruction?: string; apiKey?: string; baseURL?: string; model?: TtsModel
  localSpeechMode?: TtsLocalSpeechMode; localVoiceURI?: string; localVoiceEngine?: TtsLocalVoiceEngine; mossEnabled?: boolean; mossBaseURL?: string; mossVoice?: string
  mossVoiceName?: string; voice?: string; voiceDesignPrompt?: string; voiceDesignCustomPrompt?: string; presetStylePrompt?: string; format?: TtsFormat
  voiceDesignPlaybackMode?: TtsVoiceDesignPlaybackMode; avatarStyle?: TtsAvatarStyle | 'greyscale'; showHoloCards?: boolean; showAvatarStyle?: boolean
  readScope?: TtsReadScope | 'first-segment'; autoPlay?: boolean; savingReplay?: boolean; showReadingCaptions?: boolean; showAudioResponse?: boolean; audioResponseStyle?: AudioResponseStyle
  customizeReadAloudWave?: boolean; readAloudWaveStyle?: ReadAloudWaveStyle | 'center' | 'breathe'; readAloudWaveRainbow?: boolean
  importantAnnouncementsFirst?: boolean; instruction?: string; maxTextLength?: number; requestTimeoutMs?: number; maxMp3AudioBytes?: number; maxWavAudioBytes?: number
  maxPausedPcmBytes?: number; voiceVolume?: number; voiceRate?: number; soundEnabled?: boolean; soundVolume?: number; soundPack?: SoundPack; taskSounds?: boolean; clickSounds?: boolean
}
export interface ResolvedTtsSettings extends CallSettings, CallPreferences {
  voiceCallEnabled: boolean; voiceCallIncoming: boolean; voiceCallExternal: boolean
  showInSidebar: boolean; showInHostSettings: boolean; showFeatureGuide: boolean; acceptExternalProviders: boolean; useExternalProvider: boolean; avoidHostReadAloud: boolean
  directorModeEnabled: boolean; voiceRecognitionService: boolean; voiceSynthesisService: boolean; qqbotEnabled: boolean; qqbotMaxAutoCharacters: number; qqbotMaxDurationSeconds: number
  qqbotVoices: QqbotVoice[]; announcementSources: AnnouncementSourceId[]; provider: TtsProvider; doubaoEnabled: boolean; doubaoApiKey: string; doubaoModel: DoubaoTtsModel
  doubaoVoice: string; doubaoV3Voice: string; doubaoClonedVoice: string; doubaoInstruction: string; fishEnabled: boolean; fishApiKey: string; fishModel: FishTtsModel; fishVoice: string; breezeEnabled: boolean
  linkedPlayback: boolean
  breezeApiKey: string; breezeModel: BreezeTtsModel; breezeVoice: string; breezeInstruction: string; apiKey: string; baseURL: string; model: TtsModel; localSpeechMode: TtsLocalSpeechMode
  localVoiceURI: string; localVoiceEngine: TtsLocalVoiceEngine; mossEnabled: boolean; mossBaseURL: string; mossVoice: string; mossVoiceName: string; voice: string; voiceDesignPrompt: string
  voiceDesignCustomPrompt: string; presetStylePrompt: string; format: TtsFormat; voiceDesignPlaybackMode: TtsVoiceDesignPlaybackMode; avatarStyle: TtsAvatarStyle; showHoloCards: boolean
  showAvatarStyle: boolean; readScope: TtsReadScope; autoPlay: boolean; savingReplay: boolean; showReadingCaptions: boolean; showAudioResponse: boolean; audioResponseStyle: AudioResponseStyle
  customizeReadAloudWave: boolean; readAloudWaveStyle: ReadAloudWaveStyle; readAloudWaveRainbow: boolean
  importantAnnouncementsFirst: boolean; instruction: string; maxTextLength: number; requestTimeoutMs: number; maxMp3AudioBytes: number; maxWavAudioBytes: number; maxPausedPcmBytes: number
  voiceVolume: number; voiceRate: number; soundEnabled: boolean; soundVolume: number; soundPack: SoundPack; taskSounds: boolean; clickSounds: boolean
}
export const DEFAULT_TTS_SETTINGS: ResolvedTtsSettings = {
  ...DEFAULT_CALL_SETTINGS, ...DEFAULT_CALL_PREFERENCES, voiceCallEnabled: false, voiceCallIncoming: true, voiceCallExternal: false,
  showInSidebar: false, showInHostSettings: true, showFeatureGuide: true, acceptExternalProviders: true, useExternalProvider: true, avoidHostReadAloud: true, directorModeEnabled: true,
  voiceRecognitionService: true, voiceSynthesisService: true, qqbotEnabled: false, qqbotMaxAutoCharacters: 0, qqbotMaxDurationSeconds: 0, qqbotVoices: [],
  announcementSources: ['question-titles'], provider: 'xiaomi', doubaoEnabled: true, doubaoApiKey: '', doubaoModel: 'seed-tts-2.0', doubaoVoice: 'zh_female_vv_uranus_bigtts',
  doubaoV3Voice: 'multi_female_tuanzi_v3_uranus_bigtts', doubaoClonedVoice: '', doubaoInstruction: '', fishEnabled: true, fishApiKey: '', fishModel: 's3-pro-free', fishVoice: '74c6aba5cbf94a15bbdc547ffce5cb38', breezeEnabled: false,
  breezeApiKey: '', breezeModel: 'breeze-tts-2', breezeVoice: 'voc_rh6e8hdbraz6', breezeInstruction: '', linkedPlayback: true, apiKey: '', baseURL: 'https://api.xiaomimimo.com/v1', model: 'mimo-v2.5-tts',
  localSpeechMode: 'auto', localVoiceURI: '', localVoiceEngine: 'browser', mossEnabled: false, mossBaseURL: DEFAULT_MOSS_BASE_URL, mossVoice: '', mossVoiceName: '', voice: '冰糖',
  voiceDesignPrompt: '青年女性,声线清亮、亲切自然,吐字清楚,语速适中,情绪温柔克制。', voiceDesignCustomPrompt: '青年女性,声线清亮、亲切自然,吐字清楚,语速适中,情绪温柔克制。', presetStylePrompt: '', format: 'pcm',
  voiceDesignPlaybackMode: 'complete', avatarStyle: 'default', showHoloCards: true, showAvatarStyle: true, readScope: 'smart', autoPlay: false, savingReplay: false, showReadingCaptions: false,
  showAudioResponse: false, audioResponseStyle: 'aura-field', customizeReadAloudWave: true, readAloudWaveStyle: 'default', readAloudWaveRainbow: false, importantAnnouncementsFirst: false, instruction: '', maxTextLength: 12000, requestTimeoutMs: 120000,
  maxMp3AudioBytes: DEFAULT_MAX_MP3_AUDIO_BYTES, maxWavAudioBytes: DEFAULT_MAX_WAV_AUDIO_BYTES, maxPausedPcmBytes: DEFAULT_MAX_PAUSED_PCM_BYTES, voiceVolume: 1, voiceRate: 1,
  ...DEFAULT_SOUND_SETTINGS,
}
/** Keep an unmigrated profile quiet, including read-only or externally managed configurations. */
export function resolvePlaybackPreferences(enabled: boolean | undefined, settings: Pick<ResolvedTtsSettings, 'autoPlay' | 'announcementSources' | 'linkedPlayback'>) {
  return enabled === false ? { autoPlay: false, announcementSources: [], linkedPlayback: false } : {
    autoPlay: settings.autoPlay, announcementSources: settings.announcementSources, linkedPlayback: settings.linkedPlayback,
  }
}
export function effectiveReadAloudWaveStyle(settings: Pick<ResolvedTtsSettings, 'customizeReadAloudWave' | 'readAloudWaveStyle'>): ReadAloudWaveStyle {
  return settings.customizeReadAloudWave ? settings.readAloudWaveStyle : 'default'
}
export function resolveTtsBaseURL(apiKey: string, configuredBaseURL: string): string { return apiKey.trim().startsWith('tp-') ? TOKEN_PLAN_TTS_BASE_URL : configuredBaseURL }
export function isSupportedTtsApiKey(apiKey: string, provider: TtsProvider = 'xiaomi'): boolean {
  const normalized = apiKey.trim(); if (provider === 'fish') return normalized.length > 0 && !/[\r\n\0\u0080-\uffff]/u.test(normalized)
  if (provider === 'doubao' || provider === 'breeze') return normalized.length > 0 && !/[\r\n]/u.test(normalized); return normalized.startsWith('sk-') || normalized.startsWith('tp-')
}
