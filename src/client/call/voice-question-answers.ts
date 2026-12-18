export interface VoiceQuestionItem {
  readonly id: string
  readonly question: string
  readonly options: readonly string[]
  readonly multiSelect: boolean
}

export interface VoiceQuestionAnswer {
  readonly id: string
  readonly selected: readonly string[]
  readonly custom?: string
}

export type VoiceQuestionTarget =
  | { readonly kind: 'question'; readonly key: string; readonly sessionId: string; readonly callId: string; readonly questions: readonly VoiceQuestionItem[] }
  | { readonly kind: 'screen'; readonly key: string; readonly reason: 'approval' | 'plan-review' | 'unsupported' | 'unavailable' }

export interface VoiceQuestionSource {
  read(): VoiceQuestionTarget | undefined
  subscribe(listener: () => void): () => void
  submit(target: Extract<VoiceQuestionTarget, { kind: 'question' }>, answers: readonly VoiceQuestionAnswer[]): Promise<boolean>
}

export type VoiceQuestionPrompt =
  | { readonly kind: 'question' | 'clarify'; readonly item: VoiceQuestionItem }
  | { readonly kind: 'confirm'; readonly answers: readonly { question: string; answer: VoiceQuestionAnswer }[] }
  | { readonly kind: 'screen'; readonly reason: 'approval' | 'plan-review' | 'unsupported' }
  | { readonly kind: 'submitted' | 'stale' }

/** Identity of the card and the exact answer stage that was listening when recording began. */
export interface VoiceQuestionCapture {
  readonly kind: VoiceQuestionTarget['kind']
  readonly target: VoiceQuestionTarget
}

function normalized(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '')
}

function optionIndex(text: string): number | undefined {
  const zh = normalized(text).match(/^(?:选|选择|我选)?(?:第|选项)?([一二三四五六七八九]|\d{1,2})(?:个|项)?$/u)?.[1]
  if (zh !== undefined) {
    const position = '一二三四五六七八九'.indexOf(zh)
    return position < 0 ? Number(zh) - 1 : position
  }
  const en = text.normalize('NFKC').toLowerCase().trim().replace(/[.!?]+$/u, '')
    .match(/^(?:(?:i (?:pick|choose)|option|number|the) )?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|\d{1,2})(?: option)?$/u)?.[1]
  if (en === undefined) return undefined
  return /^\d/u.test(en) ? Number(en) - 1 : ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth'].indexOf(en)
}

function matchOption(options: readonly string[], phrase: string): string | undefined {
  const value = normalized(phrase)
  const exact = value ? options.filter(option => normalized(option) === value) : options.filter(option => option === phrase.trim())
  if (exact.length === 1) return exact[0]
  if (exact.length > 1) return undefined
  const index = optionIndex(phrase)
  return index === undefined ? undefined : options[index]
}

function parseAnswer(item: VoiceQuestionItem, phrase: string): VoiceQuestionAnswer | undefined {
  if (!phrase || phrase.length > 1000) return undefined
  if (item.options.length === 0) return { id: item.id, selected: [], custom: phrase }
  const exact = matchOption(item.options, phrase)
  if (exact !== undefined) return { id: item.id, selected: [exact] }
  // A missed or ambiguous option is never silently turned into a free-text reply.
  const custom = /^(?:其他|自定义|other|custom)\s*[:：]\s*(.+)$/isu.exec(phrase)?.[1]?.trim()
  if (custom) return { id: item.id, selected: [], custom }
  if (!item.multiSelect) return undefined
  const parts = phrase.split(/\s*(?:,|，|、|;|；|和|以及|\band\b)\s*/iu)
  if (parts.length < 2 || parts.some(part => !part)) return undefined
  const choices = parts.map(part => matchOption(item.options, part))
  if (choices.some(choice => choice === undefined) || new Set(choices).size !== choices.length) return undefined
  return { id: item.id, selected: item.options.filter(option => choices.includes(option)) }
}

export class VoiceQuestionAnswers {
  private target: VoiceQuestionTarget | undefined
  private capture: VoiceQuestionCapture | undefined
  private answers: VoiceQuestionAnswer[] = []
  private off: (() => void) | undefined
  private generation = 0
  private sending = false
  private sent = false
  constructor(private readonly source: VoiceQuestionSource, private readonly options: {
    readonly canAnswer: () => boolean
    readonly speak: (prompt: VoiceQuestionPrompt) => void
  }) {}

  start(): void {
    if (this.off) return
    this.off = this.source.subscribe(() => this.refresh())
    this.refresh()
  }

  refresh(): void {
    if (!this.off) return
    const target = this.options.canAnswer() ? this.source.read() : undefined
    if (this.target === target) return
    this.generation++
    this.target = target
    this.answers = []
    this.sending = false
    this.sent = false
    this.announce()
  }

  current(): VoiceQuestionCapture | undefined {
    this.refresh()
    return this.capture
  }

  private announce(): void {
    const target = this.target
    this.capture = target === undefined ? undefined : { kind: target.kind, target }
    if (target?.kind === 'screen') {
      if (target.reason !== 'unavailable') this.options.speak({ kind: 'screen', reason: target.reason })
    } else if (target?.kind === 'question' && !this.sent) {
      const item = target.questions[this.answers.length]
      if (item) this.options.speak({ kind: 'question', item })
      else this.options.speak({ kind: 'confirm', answers: target.questions.map((question, index) => ({ question: question.question, answer: this.answers[index]! })) })
    }
  }

  async accept(capture: VoiceQuestionCapture, text: string): Promise<void> {
    this.refresh()
    const target = capture.target
    if (this.capture !== capture || target.kind !== 'question' || this.sending || this.sent) return
    const phrase = text.trim()
    if (!phrase) return
    const item = target.questions[this.answers.length]
    if (item) {
      const answer = parseAnswer(item, phrase)
      if (!answer) { this.options.speak({ kind: 'clarify', item }); return }
      this.answers.push(answer)
      this.announce()
      return
    }
    const control = normalized(phrase)
    if (/^(?:重新回答|重新开始|取消提交|不提交|startover|cancelanswer|dontsubmit|donotsubmit|no)$/u.test(control)) {
      this.answers = []
      this.announce()
      return
    }
    if (!/^(?:确认提交|确认发送|提交答案|confirmsubmission|confirmsend|submitanswers?|sendanswers?)$/u.test(control)) {
      this.announce()
      return
    }
    this.sending = true
    const generation = this.generation
    try {
      const accepted = await this.source.submit(target, this.answers)
      if (this.generation === generation) { this.sent = true; this.sending = false }
      // A successful native answer commonly withdraws its own card synchronously.
      if (this.off && this.options.canAnswer() && (this.generation === generation || (this.generation === generation + 1 && this.target === undefined))) {
        this.options.speak({ kind: accepted ? 'submitted' : 'stale' })
      }
    } catch {
      if (this.generation === generation) { this.sent = true; this.sending = false }
      if (this.off && this.options.canAnswer() && this.generation === generation) this.options.speak({ kind: 'stale' })
    }
  }

  dispose(): void {
    const off = this.off
    this.off = undefined
    off?.()
    this.generation++
    this.target = undefined
    this.capture = undefined
    this.answers = []
    this.sending = false
    this.sent = false
  }
}

export function renderVoiceQuestionPrompt(prompt: VoiceQuestionPrompt, chinese: boolean): string {
  switch (prompt.kind) {
    case 'screen': return chinese ? '请在原会话的屏幕上处理这个请求。' : 'Please handle this request on screen in the original session.'
    case 'stale': return chinese ? '无法确认答案已提交。请在原会话的题卡上查看。' : 'I couldn’t confirm submission. Please check the question card in the original session.'
    case 'submitted': return chinese ? '已把答案交给原会话的题卡。' : 'I sent your answers to the question card in the original session.'
    case 'confirm': {
      const answers = prompt.answers.map(({ question, answer }) => `${question} ${[...answer.selected, answer.custom].filter(Boolean).join(chinese ? '、' : ', ')}。`).join(' ')
      return answers + (chinese ? '如果正确，请说“确认提交”；要修改请说“重新回答”。' : ' Say “confirm submission” to send, or “start over” to change your answers.')
    }
    case 'question':
    case 'clarify': {
      const item = prompt.item
      const repeat = prompt.kind === 'clarify' ? (chinese ? '没能确定你的答案，请再说一次。' : 'I couldn’t tell which answer you meant. Please try again. ') : ''
      const choices = item.options.map((option, index) => chinese ? `第${index + 1}项，${option}` : `Option ${index + 1}: ${option}`).join(chinese ? '。' : '. ')
      return repeat + item.question + (choices ? ` ${choices}${chinese ? '。' : '.'}` : '')
    }
  }
}
