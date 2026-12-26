import { BREEZE_BIDI_MAX_TEXT_LENGTH } from '../constants.js'
import type { TtsModel } from './models.js'
import type { ResolvedTtsSettings } from './settings.js'
import { BreezeBuiltinVoice, FishBuiltinVoice, VoiceCatalog } from './voice-catalog.js'
import { normalizeVoiceRate } from '../utils/encoding.js'
export const TTS_PROVIDERS = ['xiaomi', 'doubao', 'fish', 'breeze'] as const
export type TtsProvider = typeof TTS_PROVIDERS[number]
export type SelectableTtsProvider = TtsProvider | 'external'
export const OPTIONAL_TTS_PROVIDERS = ['doubao', 'fish', 'breeze'] as const
export type OptionalTtsProvider = typeof OPTIONAL_TTS_PROVIDERS[number]
export const TTS_PROVIDER_SWITCH = { doubao: 'doubaoEnabled', fish: 'fishEnabled', breeze: 'breezeEnabled' } as const
export function availableTtsProviders(doubaoEnabled: boolean, fishEnabled: boolean, breezeEnabled: boolean): TtsProvider[] {
  const enabled = { doubao: doubaoEnabled, fish: fishEnabled, breeze: breezeEnabled }; return ['xiaomi', ...OPTIONAL_TTS_PROVIDERS.filter(provider => enabled[provider])]
}
export function nextTtsProvider(provider: TtsProvider, doubaoEnabled: boolean, fishEnabled: boolean, breezeEnabled: boolean): TtsProvider {
  const options = availableTtsProviders(doubaoEnabled, fishEnabled, breezeEnabled); return options[(options.indexOf(provider) + 1) % options.length]!
}
export function availableSelectableProviders(doubaoEnabled: boolean, fishEnabled: boolean, breezeEnabled: boolean, externalAvailable: boolean): SelectableTtsProvider[] {
  const builtin: SelectableTtsProvider[] = availableTtsProviders(doubaoEnabled, fishEnabled, breezeEnabled); return externalAvailable ? [...builtin, 'external'] : builtin
}
export function nextSelectableProvider(provider: SelectableTtsProvider, doubaoEnabled: boolean, fishEnabled: boolean, breezeEnabled: boolean, externalAvailable: boolean): SelectableTtsProvider {
  const options = availableSelectableProviders(doubaoEnabled, fishEnabled, breezeEnabled, externalAvailable); return options[(options.indexOf(provider) + 1) % options.length]!
}
export const DOUBAO_V3_MODEL = 'doubao-seed-tts-3.0' as const
export const DOUBAO_TTS_MODELS = ['seed-tts-2.0', 'seed-icl-2.0', DOUBAO_V3_MODEL] as const
export type DoubaoTtsModel = typeof DOUBAO_TTS_MODELS[number]
export function doubaoVoiceField(model: DoubaoTtsModel) {
  return model === DOUBAO_V3_MODEL ? 'doubaoV3Voice' : model === 'seed-icl-2.0' ? 'doubaoClonedVoice' : 'doubaoVoice'
}
export const FISH_TTS_MODELS = ['s3-pro-free', 's3-pro', 's2.1-pro-free', 's2.1-pro', 'drama-3'] as const
export type FishTtsModel = typeof FISH_TTS_MODELS[number]
export const FISH_VOICE_CATALOG = new VoiceCatalog('fish', [
  new FishBuiltinVoice({ value: '74c6aba5cbf94a15bbdc547ffce5cb38', name: '雨桐', gender: 'female', ageGroup: 'young', language: 'zh', description: '温柔清甜的自然女声' }),
  new FishBuiltinVoice({ value: '5d29a99739c14d4ca3e4fe42193105b2', name: '子轩', gender: 'male', ageGroup: 'young', language: 'zh', description: '清朗自然的青年男声' }),
  new FishBuiltinVoice({ value: '7f92f8afb8ec43bf81429cc1c9199cb1', name: 'AD学姐', gender: 'female', ageGroup: 'young', language: 'zh', description: '亲切活泼的校园学姐声' }),
  new FishBuiltinVoice({ value: 'efc1ce3726a64bbc947d53a1465204aa', name: '派蒙', gender: 'female', ageGroup: 'child', language: 'zh', description: '元气软萌的二次元伙伴声' }),
  new FishBuiltinVoice({ value: 'f6ce6be14f7e46cdbde6e755860ae9b8', name: '雷电将军', gender: 'female', ageGroup: 'adult', language: 'zh', description: '清冷威严的御姐角色声' }),
  new FishBuiltinVoice({ value: '5a9fc65e513245698fe1f9f77617b849', name: '八重神子', gender: 'female', ageGroup: 'adult', language: 'zh', description: '慵懒妩媚、带笑意的优雅女声' }),
  new FishBuiltinVoice({ value: '8413d380d1d54f7599d9b68b5cc1faea', name: '纳西妲', gender: 'female', ageGroup: 'child', language: 'zh', description: '空灵温柔的清澈少女声' }),
  new FishBuiltinVoice({ value: '4753a1ccefa945eda02809ce52970572', name: '钟离', gender: 'male', ageGroup: 'middle', language: 'zh', description: '低沉醇厚、沉稳从容的男中音' }),
  new FishBuiltinVoice({ value: '20643195c6ed4d60b4fdbe12cb3a6873', name: '流浪者', gender: 'male', ageGroup: 'teen', language: 'zh', description: '清冷傲娇的少年角色声' }),
  new FishBuiltinVoice({ value: '6d7e170683ef4feb96124ed33a03a418', name: '萧炎', gender: 'male', ageGroup: 'young', language: 'zh', description: '热血坚毅的玄幻男主声' }),
  new FishBuiltinVoice({ value: 'a2d3cb9fd5b448cf952b66194296baea', name: '萧熏儿', gender: 'female', ageGroup: 'teen', language: 'zh', description: '温婉清灵的古风少女声' }),
  new FishBuiltinVoice({ value: 'c028181136d145a5b335c3c5c8f6d61f', name: '御姐', gender: 'female', ageGroup: 'adult', language: 'zh', description: '成熟自信、富有磁性的御姐声' }),
  new FishBuiltinVoice({ value: '06b31e4aacb64ff59b4ad2c81f5352c4', name: '魅惑耳语', gender: 'female', ageGroup: 'adult', language: 'zh', description: '轻柔贴耳、带呼吸感的低语女声' }),
  new FishBuiltinVoice({ value: '460cc7c87ab34e86af76c0d9cb81caaa', name: '李白', gender: 'male', ageGroup: 'young', language: 'zh', description: '潇洒不羁的古风侠客男声' }),
  new FishBuiltinVoice({ value: '8bbf820dbec3435cad0c73cf3866c024', name: '朵莉亚', gender: 'female', ageGroup: 'teen', language: 'zh', description: '清甜灵动的人鱼少女声' }),
  new FishBuiltinVoice({ value: '0dc128ae10c84dbbae618f8b16fae04d', name: '孙尚香', gender: 'female', ageGroup: 'teen', language: 'zh', description: '飒爽傲娇的活力少女声' }),
  new FishBuiltinVoice({ value: '8cffbeb8db414a8ba11bc89d24f392c8', name: '少司缘', gender: 'female', ageGroup: 'teen', language: 'zh', description: '灵巧古风的俏皮少女声' }),
  new FishBuiltinVoice({ value: '7120a3d7498f404ca83844507b243a25', name: '大肥鱼空灵版', gender: 'female', ageGroup: 'teen', language: 'zh', description: '轻盈空灵的二次元少女声' }),
  new FishBuiltinVoice({ value: '901be428c02c44a6b42127df1385658e', name: '卡夫卡', gender: 'female', ageGroup: 'adult', language: 'zh', description: '从容优雅、微带慵懒的御姐声' }),
  new FishBuiltinVoice({ value: '91648d8a8d9841c5a1c54fb18e54ab04', name: '潘天鸿Tim', gender: 'male', ageGroup: 'young', language: 'zh', description: '轻松自然的科技数码测评男声' }),
  new FishBuiltinVoice({ value: '0f08cacd3e354471a4b94dd00b4cc4a3', name: '曼波', gender: 'female', ageGroup: 'teen', language: 'zh', description: '搞怪魔性的二次元趣味声线' }),
  new FishBuiltinVoice({ value: 'fbe02f8306fc4d3d915e9871722a39d5', name: '嘉岚3.0', gender: 'female', ageGroup: 'young', language: 'zh', description: '清晰温润的现代通用女声' }),
  new FishBuiltinVoice({ value: '6ce7ea8ada884bf3889fa7c7fb206691', name: '茉莉', gender: 'female', ageGroup: 'young', language: 'zh', description: '柔和甜美的日常陪伴女声' }),
  new FishBuiltinVoice({ value: '33f931ec7a8749c88cda37f1100a4809', name: '豆包', gender: 'female', ageGroup: 'middle', language: 'zh', description: '吐字清晰、表达流畅的对话女声' }),
  new FishBuiltinVoice({ value: '72c76aac8453436fb6b5b9bad5dd81f4', name: '影视解说', gender: 'male', ageGroup: 'adult', language: 'zh', description: '节奏紧凑的短视频影视解说男声' }),
  new FishBuiltinVoice({ value: 'f06eb73a578f496ab334493d5fd4b4d0', name: '乌萨奇', gender: 'female', ageGroup: 'child', language: 'zh', description: '活泼鬼马的可爱卡通声线' }),
  new FishBuiltinVoice({ value: 'aebaa2305aa2452fbdc8f41eec852a79', name: '雷军', gender: 'male', ageGroup: 'middle', language: 'zh', description: '亲切诚恳的科技发布会男声' }),
  new FishBuiltinVoice({ value: 'e228d9fee8d14bf2b891fa38bd115d0a', name: '余承东', gender: 'male', ageGroup: 'middle', language: 'zh', description: '沉稳有力的硬核发布会男声' }),
  new FishBuiltinVoice({ value: '918a8277663d476b95e2c4867da0f6a6', name: '蒋介石', gender: 'male', ageGroup: 'elder', language: 'zh', description: '特色鲜明的复古演讲男声' }),
  new FishBuiltinVoice({ value: 'd7f9fafe40de426eac31d938f2bb0a54', name: '刘晓燕', gender: 'female', ageGroup: 'middle', language: 'zh', description: '犀利风趣的课堂讲师女声' }),
  new FishBuiltinVoice({ value: '974cff79957e4b96b13256d90df4ff11', name: '舌尖上的中国', gender: 'male', ageGroup: 'middle', language: 'zh', description: '醇厚深情的经典纪录片旁白' }),
  new FishBuiltinVoice({ value: '2e576989a8f94e888bf218de90f8c19a', name: '李云龙', gender: 'male', ageGroup: 'middle', language: 'zh', description: '粗犷豪迈的经典影视男声' }),
  new FishBuiltinVoice({ value: '405736979e244634914add64e37290b0', name: '麦克阿瑟', gender: 'male', ageGroup: 'elder', language: 'zh', description: '厚重庄严的纪录片评论男声' }),
  new FishBuiltinVoice({ value: 'e4642e5edccd4d9ab61a69e82d4f8a14', name: '蔡徐坤', gender: 'male', ageGroup: 'young', language: 'zh', description: '轻快辨识度高的青年偶像男声' }),
  new FishBuiltinVoice({ value: '54a5170264694bfc8e9ad98df7bd89c3', name: '丁真', gender: 'male', ageGroup: 'young', language: 'zh', description: '质朴纯净、带高原口音的青年男声' }),
])
export const FISH_VOICE_PRESETS = FISH_VOICE_CATALOG.items
export function fishVoiceLabel(voiceId: string): string {
  return FISH_VOICE_CATALOG.labelOf(voiceId, '默认声线')
}
export const BREEZE_TTS_MODEL = 'breeze-tts-2' as const
export const BREEZE_TTS_2_6_MODEL = 'breeze-tts-2.6' as const
export const BREEZE_TTS_MODELS = [BREEZE_TTS_MODEL, 'breeze-tts-2-multilingual', BREEZE_TTS_2_6_MODEL] as const
export type BreezeTtsModel = typeof BREEZE_TTS_MODELS[number]
export const BREEZE_VOICE_CATALOG = new VoiceCatalog('breeze', [
  new BreezeBuiltinVoice({ value: 'voc_8yud7hz7c9q2', name: '大肥鱼（迷糊版）', gender: 'female', ageGroup: 'teen', language: 'zh', description: '软糯迷糊的二次元少女声' }),
  new BreezeBuiltinVoice({ value: 'voc_u3nxkd5578wc', name: '大肥鱼（机灵版）', gender: 'female', ageGroup: 'teen', language: 'zh', description: '古灵精怪的轻快少女声' }),
  new BreezeBuiltinVoice({ value: 'voc_rn489h83rcvs', name: '大肥鱼（偶像版）', gender: 'female', ageGroup: 'young', language: 'zh', description: '明亮轻盈、带气息与旋律感的亲近女声' }),
  new BreezeBuiltinVoice({ value: 'voc_d7fhsuhdaptx', name: '大肥鱼（破晓版）', gender: 'female', ageGroup: 'teen', language: 'zh', description: '清脆明亮、语速轻快的动画少女声' }),
  new BreezeBuiltinVoice({ value: 'voc_rh6e8hdbraz6', name: '哈基米娘', gender: 'female', ageGroup: 'teen', language: 'zh', description: '甜美俏皮的萌系少女声' }),
  new BreezeBuiltinVoice({ value: 'voc_b86bfwct4cjn', name: '香农小姐', gender: 'female', ageGroup: 'young', language: 'zh', description: '优雅知性的清亮女声' }),
  new BreezeBuiltinVoice({ value: 'voc_tzneby749yja', name: '灵动汐语', gender: 'female', ageGroup: 'young', language: 'zh', description: '灵动清澈的温柔女声' }),
  new BreezeBuiltinVoice({ value: 'voc_nmea5hnwvwcu', name: '幽兰语者', gender: 'female', ageGroup: 'young', language: 'zh', description: '温婉雅致的抒情女声' }),
  new BreezeBuiltinVoice({ value: 'voc_dcccp6b9p466', name: '幽兰影', gender: 'female', ageGroup: 'young', language: 'zh', description: '清甜柔软，温柔与冷静自如切换' }),
  new BreezeBuiltinVoice({ value: 'voc_krfera5vn6mm', name: '流光私语', gender: 'female', ageGroup: 'young', language: 'zh', description: '轻柔舒缓、富有呼吸感的优雅女声' }),
  new BreezeBuiltinVoice({ value: 'voc_shetwnrd3q3q', name: '静谧流年', gender: 'female', ageGroup: 'adult', language: 'zh', description: '宁静温润的治愈叙事女声' }),
  new BreezeBuiltinVoice({ value: 'voc_yu7t5b4tx7c7', name: '深夜树洞', gender: 'female', ageGroup: 'young', language: 'zh', description: '温暖轻柔的深夜陪伴声线' }),
  new BreezeBuiltinVoice({ value: 'voc_4sbruew3tg84', name: '律政辩护者', gender: 'female', ageGroup: 'adult', language: 'zh', description: '清亮坚韧、理性干练的职场女声' }),
  new BreezeBuiltinVoice({ value: 'voc_88a7brnfb4tb', name: '敏之组长', gender: 'female', ageGroup: 'adult', language: 'zh', description: '质地清冷、干练镇定的职场女声' }),
  new BreezeBuiltinVoice({ value: 'voc_wkzpcy2xxwch', name: '寒蝉余音', gender: 'female', ageGroup: 'adult', language: 'zh', description: '克制微沙哑、细腻坚韧的中低女声' }),
  new BreezeBuiltinVoice({ value: 'voc_uj7r56g5ghbb', name: '邻里阿婆', gender: 'female', ageGroup: 'elder', language: 'zh', description: '苍老温厚、亲切有生活气的老人声' }),
  new BreezeBuiltinVoice({ value: 'voc_xb3zjqcmwp44', name: '晨曦讲解员', gender: 'male', ageGroup: 'young', language: 'zh', description: '清晰自然的知识讲解男声' }),
  new BreezeBuiltinVoice({ value: 'voc_x4hhzeszbqd2', name: '游戏解说', gender: 'male', ageGroup: 'young', language: 'zh', description: '节奏明快的游戏实况解说男声' }),
  new BreezeBuiltinVoice({ value: 'voc_9zyu28uzmjsk', name: '八方馆掌柜', gender: 'male', ageGroup: 'middle', language: 'zh', description: '豪爽老道的古风客栈掌柜声' }),
  new BreezeBuiltinVoice({ value: 'voc_srr3pqyvrajd', name: '幕府谋臣', gender: 'male', ageGroup: 'middle', language: 'zh', description: '沉稳有张力、自带威慑的权谋男声' }),
  new BreezeBuiltinVoice({ value: 'voc_rzuy48n64v8b', name: '落拓剑客', gender: 'male', ageGroup: 'adult', language: 'zh', description: '低沉磁性、慵懒沧桑的武侠男中音' }),
  new BreezeBuiltinVoice({ value: 'voc_3hj6ndqpa7v9', name: '古岳山君', gender: 'male', ageGroup: 'middle', language: 'zh', description: '宽厚笃定、从容带笑的古风神祇声' }),
  new BreezeBuiltinVoice({ value: 'voc_m9kcqkupqpfr', name: '海岛晨语（台湾）', gender: 'female', ageGroup: 'young', language: 'zh', languageNote: '台湾', description: '清甜温柔的台湾腔女声' }),
  new BreezeBuiltinVoice({ value: 'voc_2ruyyteuyqnf', name: '杰哥不要啊（台湾）', gender: 'male', ageGroup: 'young', language: 'zh', languageNote: '台湾', description: '辨识度极高的经典台湾腔男声' }),
  new BreezeBuiltinVoice({ value: 'voc_rpabqqxus4p5', name: 'Amara', gender: 'female', ageGroup: 'adult', language: 'en', description: '温暖治愈的英文旁白女声' }),
  new BreezeBuiltinVoice({ value: 'voc_7x4fars2tu82', name: 'Dexter', gender: 'male', ageGroup: 'young', language: 'en', description: '清晰活泼的英文科普讲解男声' }),
  new BreezeBuiltinVoice({ value: 'voc_6tdsy3xy38pz', name: '玲子', gender: 'female', ageGroup: 'adult', language: 'ja', description: '柔和礼貌、亲切自然的中音日语女声' }),
  new BreezeBuiltinVoice({ value: 'voc_xge7cc62rn8h', name: '和人', gender: 'male', ageGroup: 'adult', language: 'ja', description: '低沉浑厚、节奏清晰的日语男声' }),
  new BreezeBuiltinVoice({ value: 'voc_k6rd75pvqz3x', name: '통영의 길잡이', gender: 'female', ageGroup: 'young', language: 'ko', description: '清亮亲切、带庆尚道口音的韩语导览女声' }),
  new BreezeBuiltinVoice({ value: 'voc_x4j8n2f9mbx3', name: '든든한 길잡이', gender: 'male', ageGroup: 'adult', language: 'ko', description: '沉稳清晰、适合学习播客的韩语男声' }),
])
export const BREEZE_VOICE_PRESETS = BREEZE_VOICE_CATALOG.items
export function breezeVoiceLabel(voiceId: string): string {
  return BREEZE_VOICE_CATALOG.labelOf(voiceId)
}
export type TtsSelection =
  | { provider: 'xiaomi'; model: TtsModel; voice: string; voiceDesignPrompt: string; speechInstruction?: string }
  | { provider: 'doubao'; model: DoubaoTtsModel; voice: string; voiceRate?: number; speechInstruction?: string }
  | { provider: 'fish'; model: FishTtsModel; voice: string; voiceRate?: number }
  | { provider: 'breeze'; model: BreezeTtsModel; voice: string; voiceRate?: number; speechInstruction?: string }
export function ttsSelection(settings: ResolvedTtsSettings): TtsSelection {
  if (settings.provider === 'doubao') return { provider: 'doubao', model: settings.doubaoModel, voice: settings[doubaoVoiceField(settings.doubaoModel)], voiceRate: normalizeVoiceRate(settings.voiceRate), ...(settings.doubaoModel !== 'seed-icl-2.0' ? { speechInstruction: settings.doubaoInstruction.trim() } : {}) }
  if (settings.provider === 'fish') return { provider: 'fish', model: settings.fishModel, voice: settings.fishVoice, voiceRate: normalizeVoiceRate(settings.voiceRate) }
  if (settings.provider === 'breeze') return { provider: 'breeze', model: settings.breezeModel, voice: settings.breezeVoice, voiceRate: normalizeVoiceRate(settings.voiceRate), speechInstruction: settings.breezeInstruction.trim() }
  return { provider: 'xiaomi', model: settings.model, voice: settings.voice, voiceDesignPrompt: settings.voiceDesignPrompt, speechInstruction: settings.instruction.trim() }
}
export function selectionKey(selection: TtsSelection): string { return JSON.stringify({ ...selection, voiceRate: undefined }) }
export function ttsSelectionKey(settings: ResolvedTtsSettings): string { return selectionKey(ttsSelection(settings)) }
export function supportsDuplexTts(provider: TtsProvider, model?: string): boolean {
  return provider === 'doubao' || (provider === 'breeze' && model === BREEZE_TTS_2_6_MODEL)
}
export function duplexMaxTextLength(provider: TtsProvider, maxTextLength: number): number {
  return provider === 'breeze' ? Math.min(maxTextLength, BREEZE_BIDI_MAX_TEXT_LENGTH) : maxTextLength
}
export function usesCloudVoiceRate(provider: TtsProvider): provider is 'doubao' | 'fish' | 'breeze' { return provider === 'doubao' || provider === 'fish' || provider === 'breeze' }
export function supportsRealtimeTts(settings: ResolvedTtsSettings): boolean {
  if (settings.provider === 'doubao' || settings.provider === 'fish' || settings.provider === 'breeze') return true
  return settings.provider === 'xiaomi' && settings.model === 'mimo-v2.5-tts'
}
export function ttsApiKey(settings: ResolvedTtsSettings): string {
  const key = settings.provider === 'doubao' ? settings.doubaoApiKey
    : settings.provider === 'fish' ? settings.fishApiKey : settings.provider === 'breeze' ? settings.breezeApiKey : settings.apiKey
  return key.trim()
}
