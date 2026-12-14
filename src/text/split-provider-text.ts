import { XIAOMI_AUDIO_TAG_PATTERN } from './xiaomi-audio-tags.js'

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const number = /\d+(?:[.,]\d+)*/uy

/** The provider limit counts UTF-16 units including punctuation and tags. */
export function splitProviderText(text: string, maximum: number, tags: true | readonly string[] = []): string[] {
  if (!Number.isSafeInteger(maximum) || maximum < 1) throw new Error('invalid-text-limit')
  if (text.length <= maximum) return text.trim() ? [text] : []
  const literals = tags === true ? [] : tags.filter(Boolean).sort((a, b) => b.length - a.length)
  const tagPattern = tags === true ? new RegExp(XIAOMI_AUDIO_TAG_PATTERN.source, 'uy') : null
  const parts: string[] = []
  const segments = graphemes.segment(text)
  let start = 0
  while (start < text.length) {
    const limit = Math.min(start + maximum, text.length)
    let end = start, sentence = start, word = start
    while (end < limit) {
      let token: string | undefined
      if (tagPattern) {
        tagPattern.lastIndex = end
        token = tagPattern.exec(text)?.[0]
      } else if (literals.length) {
        token = literals.find(value => text.startsWith(value, end))
      }
      if (!token && /\d/u.test(text[end]!) && !/\d/u.test(text[end - 1] ?? '')) {
        number.lastIndex = end
        const digits = number.exec(text)?.[0]
        if (digits && digits.length <= maximum) token = digits
      }
      // A digit or tag may itself end inside a combined character.
      if (token && end + token.length < text.length && segments.containing(end + token.length)?.index !== end + token.length) token = undefined
      token ??= segments.containing(end)!.segment
      if (end + token.length > limit) break
      end += token.length
      if (/^[。！？!?；;.\n]$/u.test(token)) sentence = end
      else if (/^[，,、：:\s]$/u.test(token)) word = end
    }
    if (end === start) throw new Error('text-too-long')
    if (end < text.length) {
      const midpoint = start + (end - start) / 2
      if (sentence >= midpoint) end = sentence
      else if (word >= midpoint) end = word
    }
    const part = text.slice(start, end)
    if (part.trim()) parts.push(part)
    start = end
  }
  return parts
}
