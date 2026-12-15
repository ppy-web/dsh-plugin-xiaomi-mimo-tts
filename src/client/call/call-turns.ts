// Only treat standalone phrases as controls. Quoted words inside a request are ordinary dictation.
function normalized(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '')
}

export function matchesPlayback(transcript: string, caption: string) {
  const text = normalized(transcript)
  return text.length >= 6 && normalized(caption).includes(text)
}

export function joinCallText(before: string, after: string) {
  if (!before) return after
  if (!after) return before
  return before + (/[a-z0-9]$/i.test(before) && /^[a-z0-9]/i.test(after) ? ' ' : '') + after
}

export class CallTurns {
  draft = ''
  holding = false
  reset() { this.draft = ''; this.holding = false }

  take() {
    const text = this.draft
    this.reset()
    return text
  }

  // A single spoken turn can span a recognition limit, a thinking pause, or several dictated paragraphs.
  accept(text: string, continued: boolean, smartPause: boolean): 'hold' | 'wait' | 'send' | 'discard' | 'more' {
    const words = normalized(text)
    if (!continued && !this.holding && /^(先?听我说完|让我说完|letmefinish)$/u.test(words)) {
      this.holding = true
      return 'hold'
    }
    if (this.holding && !continued) {
      if (/^(我说完了|说完了|发送这段|imdone|sendthat)$/u.test(words)) return 'send'
      if (/^(取消这段|丢弃这段|discardthat)$/u.test(words)) return 'discard'
    }
    if (!this.holding && !continued && smartPause && /^(那个|嗯+|呃+|那个让我想想|让我想想|等我想想|letmethink|um+|uh+)$/u.test(words)) return 'wait'
    this.draft = joinCallText(this.draft, text.trim())
    if (continued) return 'more'
    if (this.holding) return 'hold'
    if (smartPause && (/(?:因为|然后|还有|但是|比如|接下来是|我的意思是|让我想想|我想一下|就是说)$/u.test(words)
      || /\b(and|but|because|for example|let me think)[.?!…, ]*$/iu.test(text))) return 'wait'
    return 'send'
  }
}
