import { DOUBAO_CUES, FISH_CUES } from './audio-tag-cues.js'

export const DOUBAO_INLINE_TAGS: ReadonlySet<string> = new Set(Object.values(DOUBAO_CUES).flatMap(group => [...group.tags, ...group.english]))
export const FISH_INLINE_TAGS: ReadonlySet<string> = new Set(Object.values(FISH_CUES).flatMap(group => [...group.tags]))
export function isInlineAudioTag(tag: string): boolean {
  return DOUBAO_INLINE_TAGS.has(tag) || FISH_INLINE_TAGS.has(tag)
}
export function stripInlineAudioTags(value: string): string {
  return value.replace(/\[[^\[\]\r\n]+\]/gu, tag => isInlineAudioTag(tag) ? ' ' : tag)
}
export const INLINE_TAG_GUIDANCE = ' Only in tool text, Doubao 3.0 (doubao-seed-tts-3.0) supports these exact inline tags: '
  + [...DOUBAO_INLINE_TAGS].join(' ') + '. Doubao 2.0 and clones do not accept inline tags. For Fish S2.1 or S3 Pro use English bracket cues such as [happy], [whispering], [laughing], [sighing]. Use tags sparingly.'
