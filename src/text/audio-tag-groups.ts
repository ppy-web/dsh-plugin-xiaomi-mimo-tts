import { BREEZE_CUES, DOUBAO_CUES, FISH_CUES, XIAOMI_CUES } from './audio-tag-cues.js'

export const XIAOMI_AUDIO_TAG_GROUPS = [
  { zh: '基础情绪', en: 'Emotions', ...XIAOMI_CUES.emotion },
  { zh: '复合情绪', en: 'Mixed emotions', ...XIAOMI_CUES.mixed },
  { zh: '整体语调', en: 'Delivery', ...XIAOMI_CUES.delivery },
  { zh: '音色定位', en: 'Voice texture', ...XIAOMI_CUES.texture },
  { zh: '人设腔调', en: 'Character voice', ...XIAOMI_CUES.voice },
  { zh: '方言与角色', en: 'Dialects & characters', ...XIAOMI_CUES.dialect },
  { zh: '唱歌（插入句首）', en: 'Singing (insert at start)', ...XIAOMI_CUES.singing, placement: 'start' },
  { zh: '呼吸与节奏', en: 'Breathing & rhythm', ...XIAOMI_CUES.rhythm },
  { zh: '情绪状态', en: 'Emotional state', ...XIAOMI_CUES.state },
  { zh: '语音特征', en: 'Vocal expression', ...XIAOMI_CUES.expression },
  { zh: '哭笑表达', en: 'Laughter & crying', ...XIAOMI_CUES.laughter },
] as const

export const DOUBAO_INLINE_TAG_GROUPS = [
  { zh: '情绪与语气', en: 'Emotion and tone', ...DOUBAO_CUES.emotion },
  { zh: '声音动作', en: 'Vocal sounds', ...DOUBAO_CUES.sounds },
] as const

export const FISH_INLINE_TAG_GROUPS = [
  { label: 'Emotion', ...FISH_CUES.emotion },
  { label: 'Expression', ...FISH_CUES.expression },
  { label: 'Tone', ...FISH_CUES.tone },
  { label: 'Vocal sounds', ...FISH_CUES.sounds },
] as const

export interface BreezeAudioTagGroup {
  label: string
  englishLabel: string
  zh: readonly string[]
  en: readonly string[]
  ja: readonly string[]
  ko: readonly string[]
}
export const BREEZE_AUDIO_TAG_GROUPS: readonly BreezeAudioTagGroup[] = [
  { label: '笑声', englishLabel: 'Laughter', ...BREEZE_CUES.laughter },
  { label: '哭声与疼痛', englishLabel: 'Crying & pain', ...BREEZE_CUES.crying },
  { label: '呼吸', englishLabel: 'Breathing', ...BREEZE_CUES.breath },
  { label: '发声方式', englishLabel: 'Vocal delivery', ...BREEZE_CUES.delivery },
  { label: '喉咙与鼻音', englishLabel: 'Throat & nose', ...BREEZE_CUES.throat },
  { label: '口腔动作', englishLabel: 'Mouth sounds', ...BREEZE_CUES.mouth },
  { label: '身体反应', englishLabel: 'Body reflexes', ...BREEZE_CUES.reflex },
  { label: '情绪反应', englishLabel: 'Emotional reactions', ...BREEZE_CUES.reaction },
]

export const XIAOMI_AUDIO_TAG_GUIDANCE = /*#__PURE__*/ (() =>
  ' Xiaomi MiMo audio tags (only for Xiaomi mimo-v2.5-tts, only in this tool\'s text argument, never in normal chat replies): '
    + XIAOMI_AUDIO_TAG_GROUPS.map(group => `${group.zh}: ${group.tags.join('/')}`).join('; ')
    + '. Put overall style at the beginning, e.g. (温柔 俏皮)你好; put local sound cues inline, e.g. 你好[轻笑]今天怎么样？ Chinese accepts (), （） or []; English accepts () or []. Custom sound descriptions and combined styles are supported, e.g. （紧张，深呼吸） or (soft, tired). Describe only audible delivery, emotion or sounds, never body actions. Use a few cues, do not pile them up. Singing requires (唱歌), (sing) or (singing) at the very beginning. VoiceDesign does not support audio tags: use speechInstruction instead. When retrying with another provider, remove these tags and use that provider\'s own syntax.'
)()

export const BREEZE_AUDIO_TAG_GUIDANCE = /*#__PURE__*/ (() =>
  ' Breeze audio tags (use only when the active provider is Breeze, and only in this tool\'s text argument, never in a normal chat reply): '
    + BREEZE_AUDIO_TAG_GROUPS.map(group => `${group.label} ${group.zh.join(' ')} / ${group.en.join(' ')}`).join('; ')
    + '. Chinese text uses the bracketed Chinese tag and English text the parenthesized English tag; never mix forms. Add only a few tags where the emotion or action naturally occurs, keep the exact spelling, and never read a tag aloud as words.'
)()
