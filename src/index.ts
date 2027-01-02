import type { Context, Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'
import { CALL_TONES, CALL_AVATARS, CALL_PAUSES, CALL_SENSITIVITIES } from './types/voice-call.js'
import { registerVoiceCalls } from './host/voice-call-routes.js'
import { registerCallPresence } from './host/call-presence.js'
import { registerCallRoutes } from './host/call-recognition.js'
import {
  TTS_SETTINGS_NAMESPACE,
  TTS_API_KEY_STATUS_ROUTE,
  TTS_MIMO_LOGO_ASSET_ROUTE,
  TTS_TOGGLE_CHARACTER_ASSET_ROUTE,
  TTS_SOUND_EFFECTS_CHARACTER_ASSET_ROUTE,
  TTS_PROVIDER_LOGO_ASSET_ROUTES,
  TTS_MOSS_LOGO_ASSET_ROUTE,
  TTS_API_KEY_WHALE_ASSET_ROUTE,
  TTS_HISTORY_EMPTY_ASSET_ROUTE,
  TTS_ARCHIVE_EMPTY_ASSET_ROUTE,
  TTS_STUDIO_EMPTY_ASSET_ROUTE,
  TTS_QQBOT_ICON_ASSET_ROUTE,
  TTS_PASSPORT_ICON_ASSET_ROUTE,
  TTS_WORKBENCH_ART,
  TTS_UPDATE_CELEBRATION_ASSET_ROUTE,
  TTS_QQ_GROUP_ASSET_ROUTE,
} from './constants.js'
import {
  TTS_MODELS,
  TTS_LOCAL_SPEECH_MODES,
  TTS_LOCAL_VOICE_ENGINES,
  TTS_FORMATS,
  TTS_VOICE_DESIGN_PLAYBACK_MODES,
  TTS_READ_SCOPES,
  TTS_AVATAR_STYLES,
  SOUND_PACKS,
  DEFAULT_TTS_SETTINGS,
  AUDIO_RESPONSE_STYLES,
  READ_ALOUD_WAVE_STYLES,
  QQBOT_SPEECH_LIMITS,
  ANNOUNCEMENT_SOURCES,
  isSupportedTtsApiKey,
} from './types/index.js'
import { registerStaticAsset, json, sameOriginRequest } from './host/index.js'
import { registerSynthesisRoutes } from './host/synthesis-routes.js'
import { registerMossRoutes } from './host/moss-routes.js'
import { registerVoiceInputProviders } from './host/voice-input-providers.js'
import { registerTextToSpeechProviders } from './host/text-to-speech-providers.js'
import { registerOpenApiRoutes } from './host/open-api-routes.js'
import { registerEngineRoutes } from './host/engine-routes.js'
import { registerStudioRoutes } from './host/studio-routes.js'
import { registerQqbotStatusRoute } from './host/qqbot-status.js'
import { registerMaintenanceRoute } from './host/maintenance.js'
import { registerArchiveRoutes } from './host/archive-routes.js'
import { ArchiveDiskStore } from './host/archive-store.js'
import { manageStudioDirectorCommand } from './host/studio-director-command.js'
import SpeechHost from './host/speech-service.js'
import { registerDshGo } from './host/dsh-go.js'
import { registerPlaybackMigration } from './host/playback-migration.js'
import { resolvePlaybackPreferences } from './types/settings.js'
import { TTS_PROVIDERS, DOUBAO_TTS_MODELS, FISH_TTS_MODELS, BREEZE_TTS_MODELS, ttsApiKey } from './shared.js'
import type { ResolvedTtsSettings } from './shared.js'
import type { QqbotVoice } from './types/qqbot-voice.js'
export const name = 'xiaomi-mimo-tts'
export const XIAOMI_MIMO_TTS_SETTINGS_NAMESPACE = TTS_SETTINGS_NAMESPACE
const QqbotVoiceSchema: z<QqbotVoice> = z.object({
  id: z.string().min(1).max(200), name: z.string().min(1).max(200), provider: z.string().min(1).max(200), model: z.string().min(1).max(200), voice: z.string().max(200).default(''), voiceDesignPrompt: z.string().max(4096).default(''), configurationId: z.string().max(200).default(''),
}) as z<QqbotVoice>
export const Config = z.object({
  openApiToken: z.string().role('secret').default('').volatile(), showInSidebar: z.boolean().default(false).volatile(),
  showInHostSettings: z.boolean().default(DEFAULT_TTS_SETTINGS.showInHostSettings).volatile(), showFeatureGuide: z.boolean().default(DEFAULT_TTS_SETTINGS.showFeatureGuide).volatile(),
  acceptExternalProviders: z.boolean().default(DEFAULT_TTS_SETTINGS.acceptExternalProviders).volatile(),
  useExternalProvider: z.boolean().default(DEFAULT_TTS_SETTINGS.useExternalProvider).volatile(), avoidHostReadAloud: z.boolean().default(DEFAULT_TTS_SETTINGS.avoidHostReadAloud).volatile(),
  directorModeEnabled: z.boolean().default(DEFAULT_TTS_SETTINGS.directorModeEnabled).volatile(),
  voiceCallCompanion: z.boolean().default(DEFAULT_TTS_SETTINGS.voiceCallCompanion).volatile(),
  voiceCallKeepOnSwitch: z.boolean().default(DEFAULT_TTS_SETTINGS.voiceCallKeepOnSwitch).volatile(),
  voiceCallRingtone: z.union(CALL_TONES).default(DEFAULT_TTS_SETTINGS.voiceCallRingtone).volatile(),
  voiceCallIncoming: z.boolean().default(DEFAULT_TTS_SETTINGS.voiceCallIncoming).volatile(),
  voiceCallExternal: z.boolean().default(false).volatile(),
  voiceCallEnabled: z.boolean().default(DEFAULT_TTS_SETTINGS.voiceCallEnabled).volatile(),
  voiceCallPause: z.union(CALL_PAUSES).default(DEFAULT_TTS_SETTINGS.voiceCallPause).volatile(),
  voiceCallSensitivity: z.union(CALL_SENSITIVITIES).default(DEFAULT_TTS_SETTINGS.voiceCallSensitivity).volatile(),
  voiceCallAvatar: z.union(CALL_AVATARS).default(DEFAULT_TTS_SETTINGS.voiceCallAvatar).volatile(),
  voiceCallModel: z.string().default(DEFAULT_TTS_SETTINGS.voiceCallModel).volatile(),
  voiceCallRandomExpressions: z.boolean().default(DEFAULT_TTS_SETTINGS.voiceCallRandomExpressions).volatile(),
  voiceCallShowHoldButton: z.boolean().default(DEFAULT_TTS_SETTINGS.voiceCallShowHoldButton).volatile(),
  voiceCallImmersive: z.boolean().default(DEFAULT_TTS_SETTINGS.voiceCallImmersive).volatile(),
  voiceCallSmartPause: z.boolean().default(DEFAULT_TTS_SETTINGS.voiceCallSmartPause).volatile(),
  voiceCallBargeIn: z.boolean().default(DEFAULT_TTS_SETTINGS.voiceCallBargeIn).volatile(),
  voiceCallWaitForReply: z.boolean().default(DEFAULT_TTS_SETTINGS.voiceCallWaitForReply).volatile(),
  voiceRecognitionService: z.boolean().default(DEFAULT_TTS_SETTINGS.voiceRecognitionService).volatile(),
  voiceSynthesisService: z.boolean().default(DEFAULT_TTS_SETTINGS.voiceSynthesisService).volatile(), qqbotEnabled: z.boolean().default(DEFAULT_TTS_SETTINGS.qqbotEnabled).volatile(),
  qqbotMaxAutoCharacters: z.number().step(1).min(0).max(QQBOT_SPEECH_LIMITS.qqbotMaxAutoCharacters).default(0).volatile(),
  qqbotMaxDurationSeconds: z.number().step(1).min(0).max(QQBOT_SPEECH_LIMITS.qqbotMaxDurationSeconds).default(0).volatile(), qqbotVoices: z.array(QqbotVoiceSchema).default([]).volatile(),
  announcementSources: z.array(z.union(ANNOUNCEMENT_SOURCES)).default(DEFAULT_TTS_SETTINGS.announcementSources).volatile(),
  provider: z.union(TTS_PROVIDERS).default(DEFAULT_TTS_SETTINGS.provider).volatile(), doubaoEnabled: z.boolean().default(true).volatile(),
  doubaoApiKey: z.string().role('secret').default('').volatile(), doubaoModel: z.union(DOUBAO_TTS_MODELS).default(DEFAULT_TTS_SETTINGS.doubaoModel).volatile(),
  doubaoV3Voice: z.string().default(DEFAULT_TTS_SETTINGS.doubaoV3Voice).volatile(),
  doubaoVoice: z.string().default(DEFAULT_TTS_SETTINGS.doubaoVoice).volatile(), doubaoClonedVoice: z.string().default('').volatile(),
  doubaoInstruction: z.string().default(DEFAULT_TTS_SETTINGS.doubaoInstruction).volatile(), fishEnabled: z.boolean().default(true).volatile(),
  fishApiKey: z.string().role('secret').default('').volatile(), fishModel: z.union(FISH_TTS_MODELS).default(DEFAULT_TTS_SETTINGS.fishModel).volatile(),
  fishVoice: z.string().default(DEFAULT_TTS_SETTINGS.fishVoice).volatile(), breezeEnabled: z.boolean().default(false).volatile(),
  breezeModel: z.union(BREEZE_TTS_MODELS).default(DEFAULT_TTS_SETTINGS.breezeModel).volatile(),
  breezeApiKey: z.string().role('secret').default(DEFAULT_TTS_SETTINGS.breezeApiKey).volatile(), breezeVoice: z.string().default(DEFAULT_TTS_SETTINGS.breezeVoice).volatile(),
  breezeInstruction: z.string().default(DEFAULT_TTS_SETTINGS.breezeInstruction).volatile(),
  enabled: z.boolean().default(true).volatile(), // Legacy mute pending migration; hidden from normal settings.
  linkedPlayback: z.boolean().default(DEFAULT_TTS_SETTINGS.linkedPlayback).volatile(),
  apiKey: z.string().role('secret').default(DEFAULT_TTS_SETTINGS.apiKey).volatile(), baseURL: z.string().pattern(/^https?:\/\/\S+$/iu).default(DEFAULT_TTS_SETTINGS.baseURL).volatile(),
  model: z.union(TTS_MODELS).default(DEFAULT_TTS_SETTINGS.model).volatile(), localSpeechMode: z.union(TTS_LOCAL_SPEECH_MODES).default(DEFAULT_TTS_SETTINGS.localSpeechMode).volatile(),
  localVoiceURI: z.string().default(DEFAULT_TTS_SETTINGS.localVoiceURI).volatile(),
  localVoiceEngine: z.union(TTS_LOCAL_VOICE_ENGINES).default(DEFAULT_TTS_SETTINGS.localVoiceEngine).volatile(), mossEnabled: z.boolean().default(false).volatile(),
  mossBaseURL: z.string().pattern(/^https?:\/\/\S+$/iu).default(DEFAULT_TTS_SETTINGS.mossBaseURL).volatile(), mossVoice: z.string().default(DEFAULT_TTS_SETTINGS.mossVoice).volatile(),
  mossVoiceName: z.string().default(DEFAULT_TTS_SETTINGS.mossVoiceName).volatile(), voice: z.string().default(DEFAULT_TTS_SETTINGS.voice).volatile(),
  voiceDesignPrompt: z.string().min(1).default(DEFAULT_TTS_SETTINGS.voiceDesignPrompt).volatile(),
  voiceDesignCustomPrompt: z.string().default(DEFAULT_TTS_SETTINGS.voiceDesignCustomPrompt).volatile(),
  presetStylePrompt: z.string().default(DEFAULT_TTS_SETTINGS.presetStylePrompt).volatile(), format: z.union(TTS_FORMATS).default(DEFAULT_TTS_SETTINGS.format).volatile(),
  voiceDesignPlaybackMode: z.union(TTS_VOICE_DESIGN_PLAYBACK_MODES).default(DEFAULT_TTS_SETTINGS.voiceDesignPlaybackMode).volatile(),
  avatarStyle: z.union([...TTS_AVATAR_STYLES, 'greyscale'] as const).default(DEFAULT_TTS_SETTINGS.avatarStyle).volatile(),
  showHoloCards: z.boolean().default(DEFAULT_TTS_SETTINGS.showHoloCards).volatile(), showAvatarStyle: z.boolean().default(DEFAULT_TTS_SETTINGS.showAvatarStyle).volatile(),
  readScope: z.union([...TTS_READ_SCOPES, 'first-segment'] as const).default(DEFAULT_TTS_SETTINGS.readScope).volatile(),
  autoPlay: z.boolean().default(DEFAULT_TTS_SETTINGS.autoPlay).volatile(), savingReplay: z.boolean().default(DEFAULT_TTS_SETTINGS.savingReplay).volatile(), showReadingCaptions: z.boolean().default(DEFAULT_TTS_SETTINGS.showReadingCaptions).volatile(),
  showAudioResponse: z.boolean().default(DEFAULT_TTS_SETTINGS.showAudioResponse).volatile(),
  audioResponseStyle: z.union(AUDIO_RESPONSE_STYLES).default(DEFAULT_TTS_SETTINGS.audioResponseStyle).volatile(),
  customizeReadAloudWave: z.boolean().default(DEFAULT_TTS_SETTINGS.customizeReadAloudWave).volatile(),
  readAloudWaveStyle: z.union([...READ_ALOUD_WAVE_STYLES, 'center', 'breathe'] as const).default(DEFAULT_TTS_SETTINGS.readAloudWaveStyle).volatile(),
  readAloudWaveRainbow: z.boolean().default(DEFAULT_TTS_SETTINGS.readAloudWaveRainbow).volatile(),
  importantAnnouncementsFirst: z.boolean().default(DEFAULT_TTS_SETTINGS.importantAnnouncementsFirst).volatile(), instruction: z.string().default(DEFAULT_TTS_SETTINGS.instruction).volatile(),
  maxTextLength: z.number().step(1).min(1).default(DEFAULT_TTS_SETTINGS.maxTextLength).volatile(),
  requestTimeoutMs: z.number().step(1).min(1000).default(DEFAULT_TTS_SETTINGS.requestTimeoutMs).volatile(),
  maxMp3AudioBytes: z.number().step(1).min(1).default(DEFAULT_TTS_SETTINGS.maxMp3AudioBytes).volatile(),
  maxWavAudioBytes: z.number().step(1).min(1).default(DEFAULT_TTS_SETTINGS.maxWavAudioBytes).volatile(),
  maxPausedPcmBytes: z.number().step(1).min(1).default(DEFAULT_TTS_SETTINGS.maxPausedPcmBytes).volatile(),
  voiceVolume: z.number().min(0).max(1).default(DEFAULT_TTS_SETTINGS.voiceVolume).volatile(),
  voiceRate: z.number().step(0.1).min(0.5).max(2).default(DEFAULT_TTS_SETTINGS.voiceRate).volatile(), soundEnabled: z.boolean().default(DEFAULT_TTS_SETTINGS.soundEnabled).volatile(),
  soundVolume: z.number().min(0).max(1).default(DEFAULT_TTS_SETTINGS.soundVolume).volatile(), soundPack: z.union(SOUND_PACKS).default(DEFAULT_TTS_SETTINGS.soundPack).volatile(),
  taskSounds: z.boolean().default(DEFAULT_TTS_SETTINGS.taskSounds).volatile(), clickSounds: z.boolean().default(DEFAULT_TTS_SETTINGS.clickSounds).volatile(),
})
export type Config = ReturnType<typeof Config>
type ConfigValues = { [Key in keyof Config]: Config[Key] extends Volatile<infer Value> ? Value : Config[Key] }
const FIELD_DESCRIPTIONS = {
  provider: { zh: '语音服务商', en: 'Voice provider' }, model: { zh: '小米语音模型', en: 'Speech model' }, voice: { zh: '小米音色', en: 'Xiaomi voice' },
  voiceDesignCustomPrompt: { zh: '小米音色描述', en: 'Custom description' }, instruction: { zh: '小米语音指令', en: 'Speech instruction' }, doubaoEnabled: { zh: '启用豆包', en: 'Enable Doubao' },
  doubaoV3Voice: { zh: '豆包 3.0 音色', en: 'Doubao 3.0 voice' }, breezeModel: { zh: 'Breeze 模型', en: 'Breeze model' },
  doubaoModel: { zh: '豆包模型', en: 'Doubao model' }, doubaoVoice: { zh: '豆包音色', en: 'Doubao voice' }, doubaoClonedVoice: { zh: '豆包复刻音色', en: 'Cloned voice ID' },
  fishEnabled: { zh: '启用鱼声 Fish Audio', en: 'Enable Fish Audio' }, fishModel: { zh: '鱼声模型', en: 'Fish Audio model' }, fishVoice: { zh: '鱼声音色', en: 'Fish Audio voice' },
  breezeEnabled: { zh: '启用 Breeze', en: 'Enable Breeze' }, breezeVoice: { zh: 'Breeze 音色', en: 'Breeze voice' }, breezeInstruction: { zh: 'Breeze 语音指令', en: 'Breeze instruction' },
  readScope: { zh: '朗读范围', en: 'Reading range' }, maxTextLength: { zh: '单次文本上限', en: 'Text limit' }, voiceVolume: { zh: '语音音量', en: 'Voice volume' },
  showReadingCaptions: { zh: '朗读字幕', en: 'Reading captions' },
  voiceRate: { zh: '播放语速', en: 'Playback speed' }, savingReplay: { zh: '省流重播', en: 'Save-data replay' },
} satisfies Partial<Record<keyof Config, { zh: string, en: string }>>
const MOBILE_PROVIDER_GROUPS = [
  { title: { zh: '小米 MiMo', en: 'Xiaomi MiMo' }, fields: ['model', 'voice', 'voiceDesignCustomPrompt', 'instruction'] },
  { title: { zh: '豆包', en: 'Doubao' }, fields: ['doubaoEnabled', 'doubaoModel', 'doubaoVoice', 'doubaoV3Voice', 'doubaoClonedVoice'] },
  { title: { zh: '鱼声 Fish Audio', en: 'Fish Audio' }, fields: ['fishEnabled', 'fishModel', 'fishVoice'] },
  { title: { zh: 'Breeze', en: 'Breeze' }, fields: ['breezeEnabled', 'breezeModel', 'breezeVoice', 'breezeInstruction'] },
] as const satisfies readonly { title: { zh: string; en: string }; fields: readonly (keyof Config)[] }[]
const MOBILE_OPTION_LABELS: Partial<Record<keyof Config, Record<string, { zh: string; en: string }>>> = {
  provider: {
    xiaomi: { zh: '小米', en: 'Xiaomi' }, doubao: { zh: '豆包', en: 'Doubao' },
    fish: { zh: '鱼声', en: 'Fish Audio' }, breeze: { zh: 'Breeze', en: 'Breeze' },
  },
  readScope: {
    smart: { zh: '切片', en: 'Excerpt' }, full: { zh: '全文', en: 'Full text' },
    concise: { zh: '精简', en: 'Concise' }, 'first-segment': { zh: '精简（旧版）', en: 'Concise (legacy)' },
  },
  model: {
    'mimo-v2.5-tts': { zh: 'MiMo 2.5', en: 'MiMo 2.5' }, 'mimo-v2.5-tts-voicedesign': { zh: '音色设计', en: 'Design' },
    'browser-local-fallback': { zh: '标准（旧版）', en: 'Legacy' },
  },
  doubaoModel: {
    'seed-tts-2.0': { zh: '标准 2.0', en: 'TTS 2.0' }, 'seed-icl-2.0': { zh: '复刻 2.0', en: 'Clone 2.0' },
    'doubao-seed-tts-3.0': { zh: '豆包 3.0', en: 'TTS 3.0' },
  },
  breezeModel: {
    'breeze-tts-2': { zh: '中英双语', en: 'EN/ZH' }, 'breeze-tts-2-multilingual': { zh: '多语言', en: 'Multilingual' },
    'breeze-tts-2.6': { zh: 'TTS 2.6', en: 'TTS 2.6' },
  },
}
const CONFIG_FIELDS = Object.keys(Config.dict!) as (keyof Config)[]

function configureMobileForm(): void {
  const grouped = new Set<keyof Config>(MOBILE_PROVIDER_GROUPS.flatMap(group => group.fields))
  const common = new Set<keyof Config>(['provider', 'readScope', 'savingReplay', 'showReadingCaptions', 'voiceRate', 'maxTextLength'])
  const fields = Config.dict!
  for (const key of CONFIG_FIELDS) {
    const description = FIELD_DESCRIPTIONS[key as keyof typeof FIELD_DESCRIPTIONS]
    if (description) fields[key].meta.description = description
    if (!common.has(key) && !grouped.has(key)) fields[key].meta.hidden = true
    const labels = MOBILE_OPTION_LABELS[key]
    if (labels) for (const item of fields[key].list ?? []) {
      if (typeof item.value === 'string' && labels[item.value]) item.meta.description = labels[item.value]
    }
  }

  // dsh-Go uses Config.toJSON() for the native form. Only project groups there:
  // Cordis requires a plain object with fixed paths for live volatile updates.
  const section = (keys: readonly (keyof Config)[]) => z.object(Object.fromEntries(keys.map(key => [key, fields[key]])))
  const form = z.intersect([
    section(CONFIG_FIELDS.filter(key => !grouped.has(key))),
    ...MOBILE_PROVIDER_GROUPS.map(({ title, fields }) => {
      const group = section(fields).collapse()
      group.meta.description = title
      return group
    }),
  ])
  Object.defineProperty(Config, 'toJSON', { configurable: true, value: () => form.toJSON() })
}
configureMobileForm()
export function readConfig(config: Config): ResolvedTtsSettings {
  const values: Record<string, unknown> = {}
  for (const key of CONFIG_FIELDS) values[key] = config[key].get()
  const { enabled, ...settings } = values as ConfigValues
  const { avatarStyle, readScope, readAloudWaveStyle, announcementSources, qqbotVoices } = settings
  return {
    ...settings,
    avatarStyle: avatarStyle === 'greyscale' ? 'default' : avatarStyle,
    readScope: readScope === 'first-segment' ? 'concise' : readScope,
    readAloudWaveStyle: readAloudWaveStyle === 'center' || readAloudWaveStyle === 'breathe' ? 'default' : readAloudWaveStyle,
    ...resolvePlaybackPreferences(enabled, { autoPlay: settings.autoPlay, linkedPlayback: settings.linkedPlayback, announcementSources: [...(announcementSources ?? [])] }),
    qqbotVoices: qqbotVoices?.length ? qqbotVoices.map(voice => ({ ...voice })) : [],
  }
}
export function activateExternalProvider(ctx: Context, config: Config): void {
  const settings = ctx.get('settings'); if (!settings?.writable || config.useExternalProvider.get() === true) return
  void settings.mutate(TTS_SETTINGS_NAMESPACE, [{ op: 'set', path: ['useExternalProvider'], value: true }])
    .catch(() => ctx.logger.warn('Could not persist the external speech provider selection.'))
}
export function apply(ctx: Context, config: Config): void {
  registerPlaybackMigration(ctx, () => config.enabled.get() === false)
  const current = () => readConfig(config)
  const archive = new ArchiveDiskStore({ logger: ctx.logger })
  ctx.inject(['settings'], child => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber), 'xiaomi-mimo-tts: custom settings page') })
  ctx.inject(['dshGo'], host => {
    host.effect(() => registerDshGo({
      dshGo: host.dshGo, getSpeech: () => host.get('speechSynthesis'), current, archive, logger: host.logger,
    }), 'xiaomi-mimo-tts: dsh-go voice')
  })
  // The loader delivers live changes to the entry fiber, not its injected children.
  const subscribe = (listener: () => void) => ctx.on('loader/volatile-update', listener)
  ctx.inject(['webServer'], host => registerWebHost(host, config, current, subscribe, archive))
}
function registerWebHost(ctx: Context, config: Config, current: () => ResolvedTtsSettings, subscribeEngineUpdates: (listener: () => void) => () => void, archive: ArchiveDiskStore): void {
  registerCallPresence(ctx, () => config.voiceCallEnabled.get(), subscribeEngineUpdates)
  registerVoiceCalls(ctx, source => config.voiceCallEnabled.get() && (source === 'http'
    ? config.voiceCallExternal.get() && !!config.openApiToken.get().trim()
    : config.voiceCallIncoming.get()), () => config.openApiToken.get(), subscribeEngineUpdates)
  registerCallRoutes(
    ctx,
    () => config.voiceCallEnabled.get(),
    subscribeEngineUpdates,
    new URL('../assets/ui/call-whale.webp', import.meta.url),
  )
  ctx.plugin(SpeechHost, { current, updates: subscribeEngineUpdates, onExternalActivated: () => activateExternalProvider(ctx, config) })
  ctx.inject(['speechSynthesis'], host => {
    registerOpenApiRoutes(host, () => config.openApiToken.get())
    registerEngineRoutes(host, {
      read: () => {
        const settings = current()
        return {
          ...Object.fromEntries(TTS_PROVIDERS.map(provider => {
            const { configured, supported } = apiKeyStatus(settings, provider); return [provider, configured ? supported ? 'recognized' : 'unrecognized' : 'missing']
          })),
          openApi: config.openApiToken.get().trim().length > 0 ? 'recognized' : 'missing',
        }
      },
      subscribe: subscribeEngineUpdates,
    })
  })
  ctx.inject(['textToSpeech', 'speechSynthesis'], host => { registerTextToSpeechProviders(host, current, subscribeEngineUpdates, host.speechSynthesis) })
  ctx.inject(['speechStudio'], host => { registerStudioRoutes(host) })
  ctx.inject(['speechStudio', 'speechSynthesis', 'commands', 'tools', 'systemPrompt'] as never, host => {
    manageStudioDirectorCommand(host, () => config.directorModeEnabled.get(), subscribeEngineUpdates)
  })
  ctx.inject(['speechToText', 'passportRecognition'], host => {
    registerVoiceInputProviders(host, () => config.voiceRecognitionService.get(), subscribeEngineUpdates)
  })
  const staticAssets: ReadonlyArray<readonly [string, string, string, string]> = [
    ...Object.entries(TTS_PROVIDER_LOGO_ASSET_ROUTES).map(([provider, route]) => {
      const filename = route.slice(route.lastIndexOf('/') + 1)
      return [route, `../assets/ui/${filename}`, filename.endsWith('.svg') ? 'image/svg+xml' : 'image/png', `${provider} provider logo`] as const
    }),
    [TTS_MOSS_LOGO_ASSET_ROUTE, '../assets/ui/provider-moss-logo.svg', 'image/svg+xml', 'MOSS-Nano local provider logo'],
    [TTS_UPDATE_CELEBRATION_ASSET_ROUTE, '../assets/ui/update-celebration-whale.webp', 'image/webp', 'version highlights celebration mascot'],
    [TTS_HISTORY_EMPTY_ASSET_ROUTE, '../assets/plugin-icons/avatar.webp', 'image/webp', 'history empty illustration'],
    [TTS_ARCHIVE_EMPTY_ASSET_ROUTE, '../assets/ui/archive-empty-whale.webp', 'image/webp', 'archive empty mascot illustration'],
    [TTS_STUDIO_EMPTY_ASSET_ROUTE, '../assets/ui/studio-empty-whale.webp', 'image/webp', 'studio empty mascot illustration'],
    [TTS_QQBOT_ICON_ASSET_ROUTE, '../assets/plugin-icons/qqbot.webp', 'image/webp', 'QQ Bot component icon'],
    [TTS_PASSPORT_ICON_ASSET_ROUTE, '../assets/plugin-icons/passport.webp', 'image/webp', 'Terminal Connector icon'],
    ...Object.values(TTS_WORKBENCH_ART).flat().map(route =>
      [route, `../assets/ui/${route.slice(route.lastIndexOf('/') + 1)}`, 'image/webp', 'voice studio artwork'] as const),
    [TTS_QQ_GROUP_ASSET_ROUTE, '../assets/ui/qq-group.webp', 'image/webp', 'QQ discussion group QR code'],
    [TTS_SOUND_EFFECTS_CHARACTER_ASSET_ROUTE, '../assets/ui/sound-effects-toggle-characters.webp', 'image/webp', 'sound effects character asset'],
    [TTS_MIMO_LOGO_ASSET_ROUTE, '../assets/mimo.svg', 'image/svg+xml', 'MiMo logo asset'],
    [TTS_TOGGLE_CHARACTER_ASSET_ROUTE, '../assets/ui/toggle-characters.webp', 'image/webp', 'character toggle asset'],
    [TTS_API_KEY_WHALE_ASSET_ROUTE, '../assets/ui/api-key-whale.webp', 'image/webp', 'API key whale asset'],
  ]
  for (const [route, relPath, contentType, description] of staticAssets) { registerStaticAsset(ctx, { path: route, fileUrl: new URL(relPath, import.meta.url), contentType, description }) }
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: TTS_API_KEY_STATUS_ROUTE,
    handler(req, res) {
      if (!sameOriginRequest(req)) { json(res, 403, { error: 'cross-origin-denied' }); return }
      if (req.method !== 'GET') { res.setHeader('allow', 'GET'); json(res, 405, { error: 'method-not-allowed' }); return } const settings = current()
      const query = new URL(req.url ?? '/', 'http://localhost').searchParams.get('provider')
      if (query === 'open-api') { const configured = config.openApiToken.get().trim().length > 0; json(res, 200, { provider: 'open-api', configured, supported: configured }); return }
      if (query !== null && !TTS_PROVIDERS.includes(query as typeof TTS_PROVIDERS[number])) { json(res, 400, { error: 'invalid-provider' }); return }
      const provider = (query ?? settings.provider) as typeof TTS_PROVIDERS[number]; json(res, 200, { provider, ...apiKeyStatus(settings, provider) })
    },
  }), 'xiaomi-mimo-tts: API key status route')
  registerSynthesisRoutes(ctx, current); registerQqbotStatusRoute(ctx); registerMossRoutes(ctx, current); registerMaintenanceRoute(ctx); registerArchiveRoutes(ctx, archive)
}
function apiKeyStatus(settings: ResolvedTtsSettings, provider: typeof TTS_PROVIDERS[number]) {
  const key = ttsApiKey({ ...settings, provider }); return { configured: key.length > 0, supported: key.length > 0 && isSupportedTtsApiKey(key, provider) }
}
