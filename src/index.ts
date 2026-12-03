import type { Context, Volatile } from '@deepseek-ai/cordis'
import { readFileSync } from 'node:fs'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'
import {
  TTS_SETTINGS_NAMESPACE,
  TTS_API_KEY_STATUS_ROUTE,
  TTS_MIMO_LOGO_ASSET_ROUTE,
  TTS_TOGGLE_CHARACTER_ASSET_ROUTE,
  TTS_SOUND_EFFECTS_CHARACTER_ASSET_ROUTE,
  TTS_PROVIDER_CHARACTER_ASSET_ROUTES,
  TTS_EXTERNAL_PROVIDER_CHARACTER_ASSET_ROUTE,
  TTS_PROVIDER_LOGO_ASSET_ROUTES,
  TTS_MOSS_LOGO_ASSET_ROUTE,
  TTS_API_KEY_WHALE_ASSET_ROUTE,
  TTS_HISTORY_EMPTY_ASSET_ROUTE,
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
import { registerPortraitRoutes } from './host/portraits.js'
import { registerStudioRoutes } from './host/studio-routes.js'
import { registerQqbotStatusRoute } from './host/qqbot-status.js'
import { manageStudioDirectorCommand } from './host/studio-director-command.js'
import SpeechHost from './host/speech-service.js'
import { registerDshGo } from './host/dsh-go.js'
import { TTS_PROVIDERS, DOUBAO_TTS_MODELS, FISH_TTS_MODELS, ttsApiKey } from './shared.js'
import type { ResolvedTtsSettings } from './shared.js'
import type { QqbotVoice } from './types/qqbot-voice.js'

/** Cordis plugin identifier. */
export const name = 'xiaomi-mimo-tts'

/** Host services required by this plugin. */
export const inject = ['webServer']

/** Settings namespace registered with the DSH Host. */
export const XIAOMI_MIMO_TTS_SETTINGS_NAMESPACE = TTS_SETTINGS_NAMESPACE

/** Validated Host settings schema. */
const QqbotVoiceSchema: z<QqbotVoice> = z.object({
  id: z.string().min(1).max(200), name: z.string().min(1).max(200), provider: z.string().min(1).max(200),
  model: z.string().min(1).max(200), voice: z.string().max(200).default(''),
  voiceDesignPrompt: z.string().max(4096).default(''), configurationId: z.string().max(200).default(''),
}) as z<QqbotVoice>

export const Config = z.object({
  openApiToken: z.string().role('secret').default('').volatile(),
  showInSidebar: z.boolean().default(false).volatile(),
  showInHostSettings: z.boolean().default(DEFAULT_TTS_SETTINGS.showInHostSettings).volatile(),
  showFeatureGuide: z.boolean().default(DEFAULT_TTS_SETTINGS.showFeatureGuide).volatile(),
  acceptExternalProviders: z.boolean().default(DEFAULT_TTS_SETTINGS.acceptExternalProviders).volatile(),
  useExternalProvider: z.boolean().default(DEFAULT_TTS_SETTINGS.useExternalProvider).volatile(),
  avoidHostReadAloud: z.boolean().default(DEFAULT_TTS_SETTINGS.avoidHostReadAloud).volatile(),
  directorModeEnabled: z.boolean().default(DEFAULT_TTS_SETTINGS.directorModeEnabled).volatile(),
  voiceRecognitionService: z.boolean().default(DEFAULT_TTS_SETTINGS.voiceRecognitionService).volatile(),
  voiceSynthesisService: z.boolean().default(DEFAULT_TTS_SETTINGS.voiceSynthesisService).volatile(),
  qqbotEnabled: z.boolean().default(DEFAULT_TTS_SETTINGS.qqbotEnabled).volatile(),
  qqbotMaxAutoCharacters: z.number().step(1).min(0).max(QQBOT_SPEECH_LIMITS.qqbotMaxAutoCharacters).default(0).volatile(),
  qqbotMaxDurationSeconds: z.number().step(1).min(0).max(QQBOT_SPEECH_LIMITS.qqbotMaxDurationSeconds).default(0).volatile(),
  qqbotVoices: z.array(QqbotVoiceSchema).default([]).volatile(),
  announcementSources: z.array(z.union(ANNOUNCEMENT_SOURCES)).default(DEFAULT_TTS_SETTINGS.announcementSources).volatile(),
  provider: z.union(TTS_PROVIDERS).default(DEFAULT_TTS_SETTINGS.provider).volatile(),
  doubaoEnabled: z.boolean().default(true).volatile(),
  doubaoApiKey: z.string().role('secret').default('').volatile(),
  doubaoModel: z.union(DOUBAO_TTS_MODELS).default(DEFAULT_TTS_SETTINGS.doubaoModel).volatile(),
  doubaoVoice: z.string().default(DEFAULT_TTS_SETTINGS.doubaoVoice).volatile(),
  doubaoClonedVoice: z.string().default('').volatile(),
  doubaoInstruction: z.string().default(DEFAULT_TTS_SETTINGS.doubaoInstruction).volatile(),
  fishEnabled: z.boolean().default(true).volatile(),
  fishApiKey: z.string().role('secret').default('').volatile(),
  fishModel: z.union(FISH_TTS_MODELS).default(DEFAULT_TTS_SETTINGS.fishModel).volatile(),
  fishVoice: z.string().default(DEFAULT_TTS_SETTINGS.fishVoice).volatile(),
  // Retired credentials stay schema-marked so old profiles cannot expose them through settings snapshots.
  breezeEnabled: z.boolean().default(false).volatile(),
  breezeApiKey: z.string().role('secret').default(DEFAULT_TTS_SETTINGS.breezeApiKey).volatile(),
  breezeVoice: z.string().default(DEFAULT_TTS_SETTINGS.breezeVoice).volatile(),
  breezeInstruction: z.string().default(DEFAULT_TTS_SETTINGS.breezeInstruction).volatile(),
  enabled: z.boolean().default(DEFAULT_TTS_SETTINGS.enabled).volatile(),
  apiKey: z.string().role('secret').default(DEFAULT_TTS_SETTINGS.apiKey).volatile(),
  baseURL: z.string().pattern(/^https?:\/\/\S+$/iu).default(DEFAULT_TTS_SETTINGS.baseURL).volatile(),
  model: z.union(TTS_MODELS).default(DEFAULT_TTS_SETTINGS.model).volatile(),
  localSpeechMode: z.union(TTS_LOCAL_SPEECH_MODES).default(DEFAULT_TTS_SETTINGS.localSpeechMode).volatile(),
  localVoiceURI: z.string().default(DEFAULT_TTS_SETTINGS.localVoiceURI).volatile(),
  localVoiceEngine: z.union(TTS_LOCAL_VOICE_ENGINES).default(DEFAULT_TTS_SETTINGS.localVoiceEngine).volatile(),
  mossEnabled: z.boolean().default(false).volatile(),
  mossBaseURL: z.string().pattern(/^https?:\/\/\S+$/iu).default(DEFAULT_TTS_SETTINGS.mossBaseURL).volatile(),
  mossVoice: z.string().default(DEFAULT_TTS_SETTINGS.mossVoice).volatile(),
  mossVoiceName: z.string().default(DEFAULT_TTS_SETTINGS.mossVoiceName).volatile(),
  voice: z.string().default(DEFAULT_TTS_SETTINGS.voice).volatile(),
  voiceDesignPrompt: z.string().min(1).default(DEFAULT_TTS_SETTINGS.voiceDesignPrompt).volatile(),
  voiceDesignCustomPrompt: z.string().default(DEFAULT_TTS_SETTINGS.voiceDesignCustomPrompt).volatile(),
  presetStylePrompt: z.string().default(DEFAULT_TTS_SETTINGS.presetStylePrompt).volatile(),
  format: z.union(TTS_FORMATS).default(DEFAULT_TTS_SETTINGS.format).volatile(),
  voiceDesignPlaybackMode: z.union(TTS_VOICE_DESIGN_PLAYBACK_MODES).default(DEFAULT_TTS_SETTINGS.voiceDesignPlaybackMode).volatile(),
  avatarStyle: z.union([...TTS_AVATAR_STYLES, 'greyscale'] as const).default(DEFAULT_TTS_SETTINGS.avatarStyle).volatile(),
  showCustomPortraits: z.boolean().default(DEFAULT_TTS_SETTINGS.showCustomPortraits).volatile(),
  showAvatarStyle: z.boolean().default(DEFAULT_TTS_SETTINGS.showAvatarStyle).volatile(),
  readScope: z.union([...TTS_READ_SCOPES, 'first-segment'] as const).default(DEFAULT_TTS_SETTINGS.readScope).volatile(),
  autoPlay: z.boolean().default(DEFAULT_TTS_SETTINGS.autoPlay).volatile(),
  showReadingCaptions: z.boolean().default(DEFAULT_TTS_SETTINGS.showReadingCaptions).volatile(),
  showAudioResponse: z.boolean().default(DEFAULT_TTS_SETTINGS.showAudioResponse).volatile(),
  audioResponseStyle: z.union(AUDIO_RESPONSE_STYLES).default(DEFAULT_TTS_SETTINGS.audioResponseStyle).volatile(),
  importantAnnouncementsFirst: z.boolean().default(DEFAULT_TTS_SETTINGS.importantAnnouncementsFirst).volatile(),
  instruction: z.string().default(DEFAULT_TTS_SETTINGS.instruction).volatile(),
  maxTextLength: z.number().step(1).min(1).default(DEFAULT_TTS_SETTINGS.maxTextLength).volatile(),
  requestTimeoutMs: z.number().step(1).min(1000).default(DEFAULT_TTS_SETTINGS.requestTimeoutMs).volatile(),
  maxMp3AudioBytes: z.number().step(1).min(1).default(DEFAULT_TTS_SETTINGS.maxMp3AudioBytes).volatile(),
  maxWavAudioBytes: z.number().step(1).min(1).default(DEFAULT_TTS_SETTINGS.maxWavAudioBytes).volatile(),
  maxPausedPcmBytes: z.number().step(1).min(1).default(DEFAULT_TTS_SETTINGS.maxPausedPcmBytes).volatile(),
  voiceVolume: z.number().min(0).max(1).default(DEFAULT_TTS_SETTINGS.voiceVolume).volatile(),
  voiceRate: z.number().step(0.1).min(0.5).max(2).default(DEFAULT_TTS_SETTINGS.voiceRate).volatile(),
  soundEnabled: z.boolean().default(DEFAULT_TTS_SETTINGS.soundEnabled).volatile(),
  soundVolume: z.number().min(0).max(1).default(DEFAULT_TTS_SETTINGS.soundVolume).volatile(),
  soundPack: z.union(SOUND_PACKS).default(DEFAULT_TTS_SETTINGS.soundPack).volatile(),
  taskSounds: z.boolean().default(DEFAULT_TTS_SETTINGS.taskSounds).volatile(),
  clickSounds: z.boolean().default(DEFAULT_TTS_SETTINGS.clickSounds).volatile(),
})

export type Config = ReturnType<typeof Config>
type ConfigValues = { [Key in keyof Config]: Config[Key] extends Volatile<infer Value> ? Value : Config[Key] }

/**
 * Form labels for hosts that draw this schema themselves (the dsh-go app's
 * native plugin page). Short text reads as a title; the web page keeps its
 * own copy.
 */
const FIELD_DESCRIPTIONS = {
  provider: { zh: '语音服务商', en: 'Voice provider' },
  model: { zh: '小米语音模型', en: 'Speech model' },
  voice: { zh: '小米音色', en: 'Xiaomi voice' },
  voiceDesignCustomPrompt: { zh: '小米音色描述', en: 'Custom description' },
  instruction: { zh: '小米语音指令', en: 'Speech instruction' },
  doubaoEnabled: { zh: '启用豆包', en: 'Enable Doubao' },
  doubaoModel: { zh: '豆包模型', en: 'Doubao model' },
  doubaoVoice: { zh: '豆包音色', en: 'Doubao voice' },
  doubaoClonedVoice: { zh: '豆包复刻音色', en: 'Cloned voice ID' },
  fishEnabled: { zh: '启用鱼声 Fish Audio', en: 'Enable Fish Audio' },
  fishModel: { zh: '鱼声模型', en: 'Fish Audio model' },
  fishVoice: { zh: '鱼声音色', en: 'Fish Audio voice' },
  breezeEnabled: { zh: '启用 Breeze', en: 'Enable Breeze' },
  breezeVoice: { zh: 'Breeze 音色', en: 'Breeze voice' },
  breezeInstruction: { zh: 'Breeze 语音指令', en: 'Breeze instruction' },
  readScope: { zh: '朗读范围', en: 'Reading range' },
  maxTextLength: { zh: '单次文本上限', en: 'Text limit' },
  voiceVolume: { zh: '语音音量', en: 'Voice volume' },
  voiceRate: { zh: '播放语速', en: 'Playback speed' },
} satisfies Partial<Record<keyof Config, { zh: string, en: string }>>

/** The settings a phone's native page keeps; everything else stays functional on the web. */
const MOBILE_VISIBLE_FIELDS = new Set<keyof Config>([
  'provider',
  'model',
  'voice',
  'voiceDesignCustomPrompt',
  'instruction',
  'doubaoEnabled',
  'doubaoModel',
  'doubaoVoice',
  'doubaoClonedVoice',
  'fishEnabled',
  'fishModel',
  'fishVoice',
  'breezeEnabled',
  'breezeVoice',
  'breezeInstruction',
  'readScope',
  'maxTextLength',
  'voiceRate',
])

for (const [key, schema] of Object.entries(Config.dict ?? {})) {
  const field = key as keyof Config
  const description = FIELD_DESCRIPTIONS[field as keyof typeof FIELD_DESCRIPTIONS]
  if (description !== undefined) schema.meta.description = description
  // Web-only integrations, sound effects, local browser voices and raw limits
  // clutter the phone's native page and cannot be applied there.
  if (!MOBILE_VISIBLE_FIELDS.has(field)) schema.meta.hidden = true
}
/** Read declared settings only; Schemastery preserves undeclared profile fields as plain values. */
export function readConfig(config: Config): ResolvedTtsSettings {
  // Host snapshots are deeply readonly; own the array used by speech settings.
  const fields = Object.keys(Config.dict!) as (keyof Config)[]
  const values = Object.fromEntries(fields.map(key => [key, config[key].get()])) as ConfigValues
  return {
    ...values,
    avatarStyle: values.avatarStyle === 'greyscale' ? 'default' : values.avatarStyle,
    readScope: values.readScope === 'first-segment' ? 'concise' : values.readScope,
    announcementSources: [...config.announcementSources.get()],
    qqbotVoices: config.qqbotVoices.get().map(voice => ({ ...voice })) as ResolvedTtsSettings['qqbotVoices'],
  }
}

/** Persist an explicit takeover without requiring settings in headless profiles. */
export function activateExternalProvider(ctx: Context, config: Config): void {
  const settings = ctx.get('settings')
  if (!settings?.writable || config.useExternalProvider.get() === true) return
  void settings.mutate(TTS_SETTINGS_NAMESPACE, [{ op: 'set', path: ['useExternalProvider'], value: true }])
    .catch(() => ctx.logger.warn('Could not persist the external speech provider selection.'))
}

/** Register the TTS settings and same-origin synthesis route. */
export function apply(ctx: Context, config: Config): void {
  const current = () => readConfig(config)
  const subscribeEngineUpdates = (listener: () => void) => ctx.on('loader/volatile-update', listener)
  ctx.inject(['webServer'], host => {
    host.plugin(SpeechHost, {
      current,
      updates: subscribeEngineUpdates,
      onExternalActivated: () => activateExternalProvider(ctx, config),
    })
  })
  ctx.inject(['speechSynthesis'], host => {
    registerOpenApiRoutes(host, () => config.openApiToken.get())
    registerEngineRoutes(host, {
      read: () => {
        const settings = current()
        return {
          ...Object.fromEntries(TTS_PROVIDERS.map(provider => {
            const { configured, supported } = apiKeyStatus(settings, provider)
            return [provider, configured ? supported ? 'recognized' : 'unrecognized' : 'missing']
          })),
          openApi: config.openApiToken.get().trim().length > 0 ? 'recognized' : 'missing',
        }
      },
      subscribe: subscribeEngineUpdates,
    })
  })
  ctx.inject(['textToSpeech', 'speechSynthesis'], host => {
    registerTextToSpeechProviders(host, current, listener => ctx.on('loader/volatile-update', listener), host.speechSynthesis)
  })
  ctx.inject(['speechStudio'], host => {
    registerStudioRoutes(host)
  })
  ctx.inject(['speechStudio', 'speechSynthesis', 'commands', 'tools', 'systemPrompt'] as never, host => {
    manageStudioDirectorCommand(host, () => config.directorModeEnabled.get(), subscribeEngineUpdates)
  })
  // Native read-aloud in the dsh-go app; absent on hosts without its bridge.
  ctx.inject(['dshGo', 'speechSynthesis'], host => {
    host.effect(() => registerDshGo({ dshGo: host.dshGo, speech: host.speechSynthesis, current }), 'xiaomi-mimo-tts: dsh-go voice')
  })
  ctx.inject(['speechToText', 'passportRecognition'], host => {
    registerVoiceInputProviders(host, () => config.voiceRecognitionService.get(), listener => ctx.on('loader/volatile-update', listener))
  })

  const mimoLogoAsset = readFileSync(new URL('../assets/mimo.svg', import.meta.url))
  const toggleCharacterAsset = readFileSync(new URL('../assets/ui/toggle-characters.webp', import.meta.url))
  const soundEffectsCharacterAsset = readFileSync(new URL('../assets/ui/sound-effects-toggle-characters.webp', import.meta.url))
  const whaleGuideImage = readFileSync(new URL('../assets/ui/api-key-whale.webp', import.meta.url))
  const historyEmptyAsset = readFileSync(new URL('../assets/plugin-icons/avatar.webp', import.meta.url))
  const qqGroupAsset = readFileSync(new URL('../assets/ui/qq-group.webp', import.meta.url))

  ctx.inject(['settings'], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber), 'xiaomi-mimo-tts: custom settings page')
  })

  // Register all static assets using helper functions
  for (const [provider, path] of Object.entries(TTS_PROVIDER_LOGO_ASSET_ROUTES)) {
    const filename = path.slice(path.lastIndexOf('/') + 1)
    registerStaticAsset(ctx, {
      path,
      data: readFileSync(new URL(`../assets/ui/${filename}`, import.meta.url)),
      contentType: filename.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
      description: `${provider} provider logo`,
    })
  }

  registerStaticAsset(ctx, {
    path: TTS_MOSS_LOGO_ASSET_ROUTE,
    data: readFileSync(new URL('../assets/ui/provider-moss-logo.svg', import.meta.url)),
    contentType: 'image/svg+xml',
    description: 'MOSS-Nano local provider logo',
  })

  for (const [provider, path] of Object.entries(TTS_PROVIDER_CHARACTER_ASSET_ROUTES)) {
    registerStaticAsset(ctx, {
      path,
      data: readFileSync(new URL(`../assets/ui/provider-${provider === 'xiaomi' ? 'mimo' : provider}.webp`, import.meta.url)),
      contentType: 'image/webp',
      description: `${provider} provider character asset`,
    })
  }

  registerStaticAsset(ctx, {
    path: TTS_EXTERNAL_PROVIDER_CHARACTER_ASSET_ROUTE,
    data: readFileSync(new URL('../assets/ui/provider-external-takeover.webp', import.meta.url)),
    contentType: 'image/webp',
    description: 'External speech provider takeover character',
  })

  registerStaticAsset(ctx, {
    path: TTS_UPDATE_CELEBRATION_ASSET_ROUTE,
    data: readFileSync(new URL('../assets/ui/update-celebration-whale.webp', import.meta.url)),
    contentType: 'image/webp',
    description: 'version highlights celebration mascot',
  })

  registerStaticAsset(ctx, {
    path: TTS_HISTORY_EMPTY_ASSET_ROUTE,
    data: historyEmptyAsset,
    contentType: 'image/webp',
    description: 'history empty illustration',
  })

  registerStaticAsset(ctx, {
    path: TTS_QQ_GROUP_ASSET_ROUTE,
    data: qqGroupAsset,
    contentType: 'image/webp',
    description: 'QQ discussion group QR code',
  })

  registerStaticAsset(ctx, {
    path: TTS_SOUND_EFFECTS_CHARACTER_ASSET_ROUTE,
    data: soundEffectsCharacterAsset,
    contentType: 'image/webp',
    description: 'sound effects character asset',
  })

  registerStaticAsset(ctx, {
    path: TTS_MIMO_LOGO_ASSET_ROUTE,
    data: mimoLogoAsset,
    contentType: 'image/svg+xml',
    description: 'MiMo logo asset',
  })

  registerStaticAsset(ctx, {
    path: TTS_TOGGLE_CHARACTER_ASSET_ROUTE,
    data: toggleCharacterAsset,
    contentType: 'image/webp',
    description: 'character toggle asset',
  })

  registerStaticAsset(ctx, {
    path: TTS_API_KEY_WHALE_ASSET_ROUTE,
    data: whaleGuideImage,
    contentType: 'image/webp',
    description: 'API key whale asset',
  })

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: TTS_API_KEY_STATUS_ROUTE,
    handler(req, res) {
      if (!sameOriginRequest(req)) {
        json(res, 403, { error: 'cross-origin-denied' })
        return
      }
      if (req.method !== 'GET') {
        res.setHeader('allow', 'GET')
        json(res, 405, { error: 'method-not-allowed' })
        return
      }

      const settings = current()
      const query = new URL(req.url ?? '/', 'http://localhost').searchParams.get('provider')
      if (query === 'open-api') {
        const configured = config.openApiToken.get().trim().length > 0
        json(res, 200, { provider: 'open-api', configured, supported: configured })
        return
      }
      if (query !== null && !TTS_PROVIDERS.includes(query as typeof TTS_PROVIDERS[number])) { json(res, 400, { error: 'invalid-provider' }); return }
      const provider = (query ?? settings.provider) as typeof TTS_PROVIDERS[number]
      json(res, 200, { provider, ...apiKeyStatus(settings, provider) })
    },
  }), 'xiaomi-mimo-tts: API key status route')

  registerSynthesisRoutes(ctx, current)
  registerQqbotStatusRoute(ctx)
  registerMossRoutes(ctx, current)
  registerPortraitRoutes(ctx)
}

function apiKeyStatus(settings: ResolvedTtsSettings, provider: typeof TTS_PROVIDERS[number]) {
  const key = ttsApiKey({ ...settings, provider })
  return { configured: key.length > 0, supported: key.length > 0 && isSupportedTtsApiKey(key, provider) }
}
