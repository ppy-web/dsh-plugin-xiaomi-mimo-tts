import type { TtsModel } from './models.js'
import type { ResolvedTtsSettings } from './settings.js'
import { normalizeVoiceRate } from '../utils/encoding.js'

export const TTS_PROVIDERS = ['xiaomi', 'doubao', 'fish', 'breeze'] as const
export type TtsProvider = typeof TTS_PROVIDERS[number]
export type SelectableTtsProvider = TtsProvider | 'external'

export const OPTIONAL_TTS_PROVIDERS = ['doubao', 'fish', 'breeze'] as const
export type OptionalTtsProvider = typeof OPTIONAL_TTS_PROVIDERS[number]
export const TTS_PROVIDER_SWITCH = {
  doubao: 'doubaoEnabled', fish: 'fishEnabled', breeze: 'breezeEnabled',
} as const

/** Available choices, in the order used by the provider switch. */
export function availableTtsProviders(doubaoEnabled: boolean, fishEnabled: boolean, breezeEnabled: boolean): TtsProvider[] {
  const enabled = { doubao: doubaoEnabled, fish: fishEnabled, breeze: breezeEnabled }
  return ['xiaomi', ...OPTIONAL_TTS_PROVIDERS.filter(provider => enabled[provider])]
}

export function nextTtsProvider(provider: TtsProvider, doubaoEnabled: boolean, fishEnabled: boolean, breezeEnabled: boolean): TtsProvider {
  const options = availableTtsProviders(doubaoEnabled, fishEnabled, breezeEnabled)
  return options[(options.indexOf(provider) + 1) % options.length]!
}

export function availableSelectableProviders(doubaoEnabled: boolean, fishEnabled: boolean, breezeEnabled: boolean, externalAvailable: boolean): SelectableTtsProvider[] {
  const builtin: SelectableTtsProvider[] = availableTtsProviders(doubaoEnabled, fishEnabled, breezeEnabled)
  return externalAvailable ? [...builtin, 'external'] : builtin
}

export function nextSelectableProvider(provider: SelectableTtsProvider, doubaoEnabled: boolean, fishEnabled: boolean, breezeEnabled: boolean, externalAvailable: boolean): SelectableTtsProvider {
  const options = availableSelectableProviders(doubaoEnabled, fishEnabled, breezeEnabled, externalAvailable)
  return options[(options.indexOf(provider) + 1) % options.length]!
}
export const DOUBAO_TTS_MODELS = ['seed-tts-2.0', 'seed-icl-2.0'] as const
export type DoubaoTtsModel = typeof DOUBAO_TTS_MODELS[number]
export const FISH_TTS_MODELS = ['s2.1-pro-free', 's2.1-pro', 'drama-3'] as const
export type FishTtsModel = typeof FISH_TTS_MODELS[number]
export const FISH_VOICE_PRESETS = [
  { value: '74c6aba5cbf94a15bbdc547ffce5cb38', name: '雨桐', language: 'zh' },
  { value: '5d29a99739c14d4ca3e4fe42193105b2', name: '子轩', language: 'zh' },
  { value: '7f92f8afb8ec43bf81429cc1c9199cb1', name: 'AD学姐', language: 'zh' },
  { value: 'efc1ce3726a64bbc947d53a1465204aa', name: '派蒙', language: 'zh' },
  { value: 'f6ce6be14f7e46cdbde6e755860ae9b8', name: '雷电将军', language: 'zh' },
  { value: '5a9fc65e513245698fe1f9f77617b849', name: '八重神子', language: 'zh' },
  { value: '8413d380d1d54f7599d9b68b5cc1faea', name: '纳西妲', language: 'zh' },
  { value: '4753a1ccefa945eda02809ce52970572', name: '钟离', language: 'zh' },
  { value: '20643195c6ed4d60b4fdbe12cb3a6873', name: '流浪者', language: 'zh' },
  { value: '6d7e170683ef4feb96124ed33a03a418', name: '萧炎', language: 'zh' },
  { value: 'a2d3cb9fd5b448cf952b66194296baea', name: '萧熏儿', language: 'zh' },
  { value: 'c028181136d145a5b335c3c5c8f6d61f', name: '御姐', language: 'zh' },
  { value: '06b31e4aacb64ff59b4ad2c81f5352c4', name: '魅惑耳语', language: 'zh' },
  { value: '460cc7c87ab34e86af76c0d9cb81caaa', name: '李白', language: 'zh' },
  { value: '8bbf820dbec3435cad0c73cf3866c024', name: '朵莉亚', language: 'zh' },
  { value: '0dc128ae10c84dbbae618f8b16fae04d', name: '孙尚香', language: 'zh' },
  { value: '8cffbeb8db414a8ba11bc89d24f392c8', name: '少司缘', language: 'zh' },
  { value: '7120a3d7498f404ca83844507b243a25', name: '大肥鱼空灵版', language: 'zh' },
  { value: '901be428c02c44a6b42127df1385658e', name: '卡夫卡', language: 'zh' },
  { value: '91648d8a8d9841c5a1c54fb18e54ab04', name: '潘天鸿Tim', language: 'zh' },
  { value: '0f08cacd3e354471a4b94dd00b4cc4a3', name: '曼波', language: 'zh' },
  { value: 'fbe02f8306fc4d3d915e9871722a39d5', name: '嘉岚3.0', language: 'zh' },
  { value: '6ce7ea8ada884bf3889fa7c7fb206691', name: '茉莉', language: 'zh' },
  { value: '72c76aac8453436fb6b5b9bad5dd81f4', name: '影视解说', language: 'zh' },
  { value: 'f06eb73a578f496ab334493d5fd4b4d0', name: '乌萨奇', language: 'zh' },
  { value: 'aebaa2305aa2452fbdc8f41eec852a79', name: '雷军', language: 'zh' },
  { value: 'e228d9fee8d14bf2b891fa38bd115d0a', name: '余承东', language: 'zh' },
  { value: '918a8277663d476b95e2c4867da0f6a6', name: '蒋介石', language: 'zh' },
  { value: 'd7f9fafe40de426eac31d938f2bb0a54', name: '刘晓燕', language: 'zh' },
  { value: '974cff79957e4b96b13256d90df4ff11', name: '舌尖上的中国', language: 'zh' },
  { value: '2e576989a8f94e888bf218de90f8c19a', name: '李云龙', language: 'zh' },
  { value: '405736979e244634914add64e37290b0', name: '麦克阿瑟', language: 'zh' },
  { value: 'e4642e5edccd4d9ab61a69e82d4f8a14', name: '蔡徐坤', language: 'zh' },
  { value: '54a5170264694bfc8e9ad98df7bd89c3', name: '丁真', language: 'zh' },
] as const

/** Display name for a Fish Audio voice ID; blank uses the default system voice. */
export function fishVoiceLabel(voiceId: string): string {
  const trimmed = voiceId.trim()
  if (!trimmed) return '默认声线'
  return FISH_VOICE_PRESETS.find(voice => voice.value === trimmed)?.name ?? voiceId
}
export const BREEZE_TTS_MODEL = 'breeze-tts-2' as const
// Official public catalog: https://breezeblue.ai/zh/voice-library (verified 2026-11-02)
export const BREEZE_VOICE_PRESETS = [
  { value: 'voc_rh6e8hdbraz6', name: '哈基米娘', language: 'zh' },
  { value: 'voc_b86bfwct4cjn', name: '香农小姐', language: 'zh' },
  { value: 'voc_8yud7hz7c9q2', name: '大肥鱼（迷糊版）', language: 'zh' },
  { value: 'voc_u3nxkd5578wc', name: '大肥鱼（机灵版）', language: 'zh' },
  { value: 'voc_reys5un5t4ed', name: '深思先生', language: 'zh' },
  { value: 'voc_pczdutjax3bc', name: '实录观察者', language: 'zh' },
  { value: 'voc_ytteeuvt48pm', name: '岁月回声', language: 'zh' },
  { value: 'voc_mmbkawdhpk29', name: '晨光记录员', language: 'zh' },
  { value: 'voc_dzumjsqzf948', name: '素言叙事', language: 'zh' },
  { value: 'voc_3n4rhszjst3f', name: '青衿师语', language: 'zh' },
  { value: 'voc_zbggdxky3yu3', name: '深夜观察者', language: 'zh' },
  { value: 'voc_xb3zjqcmwp44', name: '晨曦讲解员', language: 'zh' },
  { value: 'voc_ynfyjw6yrv7p', name: '雅致述评人', language: 'zh' },
  { value: 'voc_vhv3b2252en7', name: '星海引路人', language: 'zh' },
  { value: 'voc_tzneby749yja', name: '灵动汐语', language: 'zh' },
  { value: 'voc_nmea5hnwvwcu', name: '幽兰语者', language: 'zh' },
  { value: 'voc_t2kpg5h4ebah', name: '热点快评员', language: 'zh' },
  { value: 'voc_rye44d226x46', name: '雅韵谈锋', language: 'zh' },
  { value: 'voc_kvzxd25fpshp', name: '晨露花语', language: 'zh' },
  { value: 'voc_chsmgh7pkufq', name: '元气茶香', language: 'zh' },
  { value: 'voc_7jsxftc2rm3n', name: '墨香少女', language: 'zh' },
  { value: 'voc_csdwmam68z4k', name: '疾风信使', language: 'zh' },
  { value: 'voc_shetwnrd3q3q', name: '静谧流年', language: 'zh' },
  { value: 'voc_2z7zu82z2eu3', name: '林间漫语者', language: 'zh' },
  { value: 'voc_wuwu3ckdfe4q', name: '云端播报员', language: 'zh' },
  { value: 'voc_yu7t5b4tx7c7', name: '深夜树洞', language: 'zh' },
  { value: 'voc_9zyu28uzmjsk', name: '八方馆掌柜', language: 'zh' },
  { value: 'voc_2b358584ukkb', name: '晨曦热血少年', language: 'zh' },
  { value: 'voc_ge466ug83952', name: '智械管家', language: 'zh' },
  { value: 'voc_f3zbgr88pz5m', name: '月夜低语者', language: 'zh' },
] as const

/** Display name for a Breeze voice ID; custom IDs fall back to the raw value. */
export function breezeVoiceLabel(voiceId: string): string {
  return BREEZE_VOICE_PRESETS.find(voice => voice.value === voiceId.trim())?.name ?? voiceId
}

/** Public synthesis selection. Secrets and upstream addresses are Host-only. */
export type TtsSelection =
  | { provider: 'xiaomi'; model: TtsModel; voice: string; voiceDesignPrompt: string; speechInstruction?: string }
  | { provider: 'doubao'; model: DoubaoTtsModel; voice: string; voiceRate?: number; speechInstruction?: string }
  | { provider: 'fish'; model: FishTtsModel; voice: string; voiceRate?: number }
  | { provider: 'breeze'; model: typeof BREEZE_TTS_MODEL; voice: string; voiceRate?: number; speechInstruction?: string }

export function ttsSelection(settings: ResolvedTtsSettings): TtsSelection {
  if (settings.provider === 'doubao') return { provider: 'doubao', model: settings.doubaoModel, voice: settings.doubaoModel === 'seed-icl-2.0' ? settings.doubaoClonedVoice : settings.doubaoVoice, voiceRate: normalizeVoiceRate(settings.voiceRate), ...(settings.doubaoModel === 'seed-tts-2.0' ? { speechInstruction: settings.doubaoInstruction.trim() } : {}) }
  if (settings.provider === 'fish') return { provider: 'fish', model: settings.fishModel, voice: settings.fishVoice, voiceRate: normalizeVoiceRate(settings.voiceRate) }
  if (settings.provider === 'breeze') return { provider: 'breeze', model: BREEZE_TTS_MODEL, voice: settings.breezeVoice, voiceRate: normalizeVoiceRate(settings.voiceRate), speechInstruction: settings.breezeInstruction.trim() }
  return { provider: 'xiaomi', model: settings.model, voice: settings.voice, voiceDesignPrompt: settings.voiceDesignPrompt, speechInstruction: settings.instruction.trim() }
}

/**
 * Identity of one selection, shared by the client's interruption check and the
 * Host's engine settings. Playback rate is applied on top and must never make a
 * selection look different, or a volume/speed change would interrupt speech.
 */
export function selectionKey(selection: TtsSelection): string {
  return JSON.stringify({ ...selection, voiceRate: undefined })
}

export function ttsSelectionKey(settings: ResolvedTtsSettings): string {
  return selectionKey(ttsSelection(settings))
}

export function supportsDuplexTts(provider: TtsProvider): provider is 'doubao' {
  return provider === 'doubao'
}

export function usesCloudVoiceRate(provider: TtsProvider): boolean {
  return provider === 'doubao' || provider === 'fish' || provider === 'breeze'
}

export function supportsRealtimeTts(settings: ResolvedTtsSettings): boolean {
  if (settings.provider === 'doubao' || settings.provider === 'fish' || settings.provider === 'breeze') return true
  return settings.provider === 'xiaomi' && settings.model === 'mimo-v2.5-tts'
}

export function ttsApiKey(settings: ResolvedTtsSettings): string {
  const key = settings.provider === 'doubao' ? settings.doubaoApiKey
    : settings.provider === 'fish' ? settings.fishApiKey
      : settings.provider === 'breeze' ? settings.breezeApiKey
        : settings.apiKey
  return key.trim()
}
