export const TTS_PUNCTUATION: Record<string, string> = {
  '，': ',',
  '。': '.',
  '！': '!',
  '？': '?',
  '；': ';',
  '：': ':',
  '、': ',',
  '（': ',',
  '）': ',',
  '　': ' ',
}

export const PLAIN_CHINESE_SPEECH = /^[\u3400-\u4dbf\u4e00-\u9fff]+(?:[，。！？；：、,.!?;:] ?[\u3400-\u4dbf\u4e00-\u9fff]+)*[，。！？；：、,.!?;:]?$/u
const PLAIN_CHINESE_PUNCTUATION = '，。！？；：、,.!?;:'

/** Incrementally prepare simple Chinese speech; complex input falls back to the full parser. */
export class PlainChineseSpeechCache {
  private previous = ''
  private output = ''
  private state: 'start' | 'text' | 'punctuation' | 'space' = 'start'
  private disabled = false

  update(value: string): boolean {
    if (this.disabled) return false
    if (!value.startsWith(this.previous)) {
      this.previous = ''; this.output = ''; this.state = 'start'
    }
    let addition = '', state = this.state
    for (let index = this.previous.length; index < value.length; index += 1) {
      const code = value.charCodeAt(index), character = value[index]!
      const han = code >= 0x3400 && code <= 0x4dbf || code >= 0x4e00 && code <= 0x9fff
      if (han) {
        addition += `${state === 'space' ? ' ' : ''}${character}`
        state = 'text'
      } else if (state === 'text' && PLAIN_CHINESE_PUNCTUATION.includes(character)) {
        addition += TTS_PUNCTUATION[character] ?? character
        state = 'punctuation'
      } else if (state === 'punctuation' && character === ' ') state = 'space'
      else {
        this.disabled = true
        this.previous = ''; this.output = ''; this.state = 'start'
        return false
      }
    }
    this.previous = value; this.output += addition; this.state = state
    return state !== 'start'
  }

  normalizedFor(value: string): string | undefined {
    return !this.disabled && this.state !== 'start' && this.previous === value ? this.output : undefined
  }
}
