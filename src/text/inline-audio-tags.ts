// The bidirectional Seed TTS 3.0 endpoint accepts a smaller set than HTTP fidelity mode.
// https://docs.volcengine.com/docs/doubao-voice/audio-emotion-tag-inline-best-practices?lang=zh
export const DOUBAO_INLINE_TAG_GROUPS = [
  {
    zh: '情绪与语气', en: 'Emotion and tone',
    tags: ['[开心]', '[兴奋]', '[伤心]', '[生气]', '[紧张]', '[害怕]', '[惊慌]', '[惊讶]', '[厌恶]', '[急切]', '[懊恼]', '[讽刺]', '[结巴]', '[耳语]', '[大喊]', '[嘟囔]', '[疲惫]', '[哭着说]', '[声音发抖]'],
    english: ['[happy]', '[excited]', '[sad]', '[angry]', '[nervous]', '[fearful]', '[panicked]', '[surprised]', '[disgusted]', '[desperate]', '[frustrated]', '[sarcastic]', '[stammering]', '[whispering]', '[shouting]', '[muttering]', '[tired]', '[crying]', '[trembling]'],
  },
  {
    zh: '声音动作', en: 'Vocal sounds',
    tags: ['[笑声]', '[轻笑]', '[咯咯笑]', '[抽泣]', '[嗤笑]', '[深吸气]', '[倒吸气]', '[急呼气]', '[叹气]', '[急喘]', '[喘鸣声]', '[清嗓子]', '[咳嗽声]', '[痛哼]', '[吸鼻子]', '[喷嚏声]', '[打哈欠]'],
    english: ['[laughs]', '[chuckles]', '[giggles]', '[sobs]', '[scoffs]', '[inhales deeply]', '[gasps]', '[exhales sharply]', '[sighs]', '[pants]', '[wheezing]', '[clears throat]', '[coughs]', '[groans]', '[sniffs]', '[sneezes]', '[yawns]'],
  },
] as const

// Fish S2 and S3 use English cues even for non-English speech.
// https://docs.fish.audio/developer-guide/core-features/emotions
export const FISH_INLINE_TAG_GROUPS = [
  { label: 'Emotion', tags: ['[happy]', '[sad]', '[angry]', '[excited]', '[calm]', '[nervous]', '[confident]', '[surprised]', '[satisfied]', '[delighted]', '[scared]', '[worried]', '[upset]', '[frustrated]', '[depressed]', '[empathetic]', '[embarrassed]', '[disgusted]', '[moved]', '[proud]', '[relaxed]', '[grateful]', '[curious]', '[sarcastic]'] },
  { label: 'Expression', tags: ['[disdainful]', '[unhappy]', '[anxious]', '[hysterical]', '[indifferent]', '[uncertain]', '[doubtful]', '[confused]', '[disappointed]', '[regretful]', '[guilty]', '[ashamed]', '[jealous]', '[envious]', '[hopeful]', '[optimistic]', '[pessimistic]', '[nostalgic]', '[lonely]', '[bored]', '[contemptuous]', '[sympathetic]', '[compassionate]', '[determined]', '[resigned]'] },
  { label: 'Tone', tags: ['[in a hurry tone]', '[shouting]', '[screaming]', '[whispering]', '[soft tone]', '[emphasis]'] },
  { label: 'Vocal sounds', tags: ['[laughing]', '[chuckling]', '[sobbing]', '[crying loudly]', '[sighing]', '[groaning]', '[panting]', '[gasping]', '[yawning]', '[snoring]', '[clear throat]'] },
] as const

export const DOUBAO_INLINE_TAGS: ReadonlySet<string> = new Set(DOUBAO_INLINE_TAG_GROUPS.flatMap(group => [...group.tags, ...group.english]))
export const FISH_INLINE_TAGS: ReadonlySet<string> = new Set(FISH_INLINE_TAG_GROUPS.flatMap(group => [...group.tags]))
export function isInlineAudioTag(tag: string): boolean {
  return DOUBAO_INLINE_TAGS.has(tag) || FISH_INLINE_TAGS.has(tag)
}
export function stripInlineAudioTags(value: string): string {
  return value.replace(/\[[^\[\]\r\n]+\]/gu, tag => isInlineAudioTag(tag) ? ' ' : tag)
}
export const INLINE_TAG_GUIDANCE = ' Only in tool text, Doubao 3.0 (doubao-seed-tts-3.0) supports these exact inline tags: '
  + [...DOUBAO_INLINE_TAGS].join(' ') + '. Doubao 2.0 and clones do not accept inline tags. For Fish S2.1 or S3 Pro use English bracket cues such as [happy], [whispering], [laughing], [sighing]. Use tags sparingly.'
