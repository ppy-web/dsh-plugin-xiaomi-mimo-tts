import type { Context } from '@deepseek-ai/cordis'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { VoiceQuestionAnswer, VoiceQuestionItem, VoiceQuestionSource, VoiceQuestionTarget } from './voice-question-answers.js'

type Notify = () => void
type Channel = 'waterfall' | 'rpc' | 'none'
type QuestionTarget = Extract<VoiceQuestionTarget, { kind: 'question' }>
type ScreenTarget = Extract<VoiceQuestionTarget, { kind: 'screen' }>

/** Minimal view of the rc.3 PendingQuestion carrier. The question Client publishes it via uiSession. */
interface NativeQuestion {
  readonly kind: 'question'
  readonly key: string
  readonly sessionId: string
  readonly callId?: string
  readonly review?: unknown
  readonly questions: readonly { readonly id: string; readonly question: string; readonly intent?: unknown
    readonly options?: readonly { readonly label: string }[]; readonly multiSelect?: boolean }[]
  getSnapshot(): { readonly state: 'open' | 'continued'; readonly channel: Channel; readonly closed: boolean
    readonly countdown?: { readonly remainingMs: number; readonly running: boolean }
    readonly autoReject?: { readonly remainingMs: number } }
  subscribe(listener: Notify): Notify
  answer(input: { answers: Array<{ id: string; selected: string[]; custom?: string }> }): Promise<void>
}

interface NativeUiSession {
  readonly pendingInteractions: {
    getSnapshot(): ReadonlyMap<SessionId, { readonly kind: string; readonly key: string; readonly sessionId: SessionId }>
    subscribe(listener: Notify): Notify
  }
  whenAccess(id: SessionId, action: 'userQuestions/answer', callback: () => Notify): Notify
}

function asQuestion(candidate: unknown): NativeQuestion | undefined {
  const card = candidate as Partial<NativeQuestion> | undefined
  if (card?.kind !== 'question' || typeof card.answer !== 'function' || typeof card.getSnapshot !== 'function'
    || typeof card.subscribe !== 'function' || !Array.isArray(card.questions)) return undefined
  return card as NativeQuestion
}

function ordinaryItems(card: NativeQuestion): readonly VoiceQuestionItem[] | undefined {
  if (!card.callId || card.review !== undefined || card.questions.length === 0 || card.questions.length > 8) return undefined
  const questionIds = new Set<string>()
  const items: VoiceQuestionItem[] = []
  for (const item of card.questions) {
    // Some non-ordinary intents still arrive as generic `kind: 'question'` cards.
    if (item.intent !== undefined || !item.id || questionIds.has(item.id) || !item.question?.trim() || item.question.length > 500) return undefined
    questionIds.add(item.id)
    const options = item.options?.map(option => option.label) ?? []
    if (options.length > 12 || options.some(label => !label?.trim() || label.length > 100) || new Set(options).size !== options.length) return undefined
    items.push({ id: item.id, question: item.question, options, multiSelect: item.multiSelect === true })
  }
  return items
}

function validAnswers(target: QuestionTarget, answers: readonly VoiceQuestionAnswer[]): boolean {
  return answers.length === target.questions.length && target.questions.every((question, index) => {
    const answer = answers[index]
    if (!answer || answer.id !== question.id || (!answer.selected.length && !answer.custom?.trim())
      || (answer.custom !== undefined && (!answer.custom.trim() || answer.custom.length > 1000))
      || (!question.multiSelect && (answer.selected.length > 1 || (answer.selected.length > 0 && answer.custom !== undefined)))) return false
    return new Set(answer.selected).size === answer.selected.length && answer.selected.every(label => question.options.includes(label))
  })
}

/** Use the native question's existing settlement channel rather than a second waterfall listener. */
export function createNativeVoiceQuestionSource(ctx: Context, sessionId: string): VoiceQuestionSource {
  const sessions = ctx.get('sessions') as ISessions | undefined
  const ui = ctx.get('uiSession') as unknown as NativeUiSession | undefined
  const id = sessionId as SessionId
  let card: NativeQuestion | undefined
  let binding: ReturnType<ISessions['binding']>
  let target: VoiceQuestionTarget | undefined
  let signature = ''
  let rpcAllowed = false
  let watchers = 0
  let inFlight: NativeQuestion | undefined
  const attempted = new WeakSet<NativeQuestion>()

  const read = (): VoiceQuestionTarget | undefined => {
    const candidate = ui?.pendingInteractions.getSnapshot().get(id)
    const currentBinding = sessions?.binding(id)
    const currentCard = asQuestion(candidate)
    if (binding !== currentBinding || card !== currentCard) {
      binding = currentBinding; card = currentCard; target = undefined; signature = ''
    }
    const save = (next: VoiceQuestionTarget, version: string) => {
      if (signature !== version) { signature = version; target = next }
      return target
    }
    const screen = (reason: ScreenTarget['reason']) => save({ kind: 'screen', key: candidate!.key, reason }, JSON.stringify(['screen', candidate!.key, reason]))
    if (!candidate || candidate.sessionId !== id) { target = undefined; signature = ''; return undefined }
    if (candidate.kind === 'plan-review' || candidate.kind === 'approval') return screen(candidate.kind)
    if (currentCard?.questions.some(item => (item.intent as { kind?: unknown } | undefined)?.kind === 'approval')) return screen('approval')
    if (currentCard?.questions.some(item => (item.intent as { kind?: unknown } | undefined)?.kind === 'plan-review')) return screen('plan-review')
    const items = currentCard && ordinaryItems(currentCard)
    if (!currentCard?.callId || currentCard.sessionId !== id || !items) return screen('unsupported')
    const session = currentBinding?.session.getSnapshot()
    if (!session || session.removed || session.openState !== 'open' || session.subagent || !watchers) return screen('unavailable')
    const snapshot = currentCard.getSnapshot()
    if (snapshot.closed || (snapshot.channel === 'waterfall' && snapshot.state !== 'open')
      || (snapshot.countdown?.running && snapshot.countdown.remainingMs <= 0)
      || (snapshot.autoReject && snapshot.autoReject.remainingMs <= 0)
      || (snapshot.channel !== 'waterfall' && !(snapshot.channel === 'rpc' && snapshot.state === 'continued' && rpcAllowed))) return screen('unavailable')
    const question: QuestionTarget = { kind: 'question', key: candidate.key, sessionId, callId: currentCard.callId, questions: items }
    return save(question, JSON.stringify([snapshot.channel, question]))
  }

  return {
    read,
    subscribe(listener) {
      if (!sessions || !ui) return () => {}
      watchers++
      let subscribedCard: NativeQuestion | undefined
      let offCard: Notify | undefined
      let subscribedBinding: typeof binding
      let offBinding: Notify | undefined
      const sync = () => {
        const next = ui.pendingInteractions.getSnapshot().get(id)
        const nextCard = asQuestion(next)
        const nextBinding = sessions.binding(id)
        if (nextCard !== subscribedCard) {
          offCard?.(); subscribedCard = nextCard; offCard = nextCard?.subscribe(sync)
        }
        if (nextBinding !== subscribedBinding) {
          offBinding?.(); subscribedBinding = nextBinding; offBinding = nextBinding?.session.subscribe(sync)
        }
        listener()
      }
      const offPending = ui.pendingInteractions.subscribe(sync)
      const offRetain = sessions.retainInfo(id).subscribe(sync)
      const offAccess = ui.whenAccess(id, 'userQuestions/answer', () => {
        rpcAllowed = true; sync()
        return () => { rpcAllowed = false; sync() }
      })
      sync()
      return () => {
        watchers--
        offAccess(); offPending(); offRetain(); offBinding?.(); offCard?.()
      }
    },
    async submit(expected, answers) {
      if (read() !== expected || !validAnswers(expected, answers)) return false
      const currentCard = card
      if (!currentCard || inFlight || attempted.has(currentCard)) return false
      // Do not automatically retry a native answer whose network outcome is not known.
      attempted.add(currentCard)
      inFlight = currentCard
      try {
        await currentCard.answer({ answers: answers.map(answer => ({ ...answer, selected: [...answer.selected] })) })
        return true
      } finally { inFlight = undefined }
    },
  }
}
