import { Fifo } from '../../utils/fifo.js'

export function trackPcmProgress() {
  const chunks = new Fifo<{ elapsed: () => number; duration: number }>(); let played = 0, total = 0
  return {
    addChunk(elapsed: () => number, duration: number): void { chunks.push({ elapsed, duration }); total += duration },
    elapsed(): number {
      while (chunks.length > 0) {
        const chunk = chunks.peek()!, position = chunk.elapsed(); if (position < chunk.duration) return played + position; played += chunk.duration; chunks.shift()
      }
      return played
    },
    duration: () => total,
  }
}

export function takeStreamChunk(value: string, target: number, preserveTags: boolean | readonly string[] = false): string {
  let tagEnd: string | null = null, speechCharacters = 0, end = 0, previous = ''
  for (const character of value) {
    end += character.length; if (/^[\p{L}\p{N}]$/u.test(character)) speechCharacters += 1; const nextPoint = value.codePointAt(end)
    const next = nextPoint === undefined ? '' : String.fromCodePoint(nextPoint)
    if (preserveTags === true) {
      if (tagEnd === null && (character === '[' || character === '(' || character === '（')) tagEnd = character === '[' ? ']' : character === '（' ? '）' : ')'
      else if (character === tagEnd) tagEnd = null
    }
    if (tagEnd === null && speechCharacters >= target && !/\p{M}/u.test(next)) {
      const inWord = isStreamWordCharacter(character) && (next.length === 0 || isStreamWordCharacter(next)); const beforeDecimal = /\p{N}/u.test(character) && /[.,]/u.test(next)
      const inDecimal = /[.,]/u.test(character) && /\p{N}/u.test(previous) && (next.length === 0 || /\p{N}/u.test(next))
      if (!inWord && !beforeDecimal && !inDecimal && (typeof preserveTags === 'boolean' || !preserveTags.some(tag => splitsLiteral(value, end, tag)))) {
        return value.slice(0, end)
      }
    }
    previous = character
  }
  return ''
}
function isStreamWordCharacter(value: string): boolean { return /[\p{L}\p{N}\p{M}_'’\-]/u.test(value) && !/\p{Script=Han}/u.test(value) }

function splitsLiteral(value: string, end: number, tag: string): boolean {
  for (let i = Math.max(0, end - tag.length + 1); i < end; i++) {
    if (value.startsWith(tag, i) || (value.length - i < tag.length && tag.startsWith(value.slice(i)))) return true
  }
  return false
}
