import { XIAOMI_CUES } from './audio-tag-cues.js'

export const XIAOMI_AUDIO_TAG_PATTERN = /\([^()\r\n]+\)|（[^（）\r\n]+）|\[[^\[\]\r\n]+\]/gu
const KNOWN_CUES = new Set<string>([
  ...Object.values(XIAOMI_CUES).flatMap(group => [...group.tags, ...group.english]).map(tag => tag.toLowerCase()),
  'laughs', 'chuckles', 'giggles', '声音变轻',
])
export function isKnownXiaomiAudioTag(tag: string): boolean {
  const cue = tag.slice(1, -1).trim().toLowerCase()
  return cue.length > 0 && cue.split(/\s*[,，;；|、]\s*/u).every(part => {
    const value = part.replace(/^(?:略微|稍微|有点)/u, '')
    return KNOWN_CUES.has(value) || value.split(/\s+/u).every(word => KNOWN_CUES.has(word))
  })
}
export function stripXiaomiAudioTags(value: string, knownOnly = false): string { return value.replace(XIAOMI_AUDIO_TAG_PATTERN, tag => !knownOnly || isKnownXiaomiAudioTag(tag) ? ' ' : tag) }
