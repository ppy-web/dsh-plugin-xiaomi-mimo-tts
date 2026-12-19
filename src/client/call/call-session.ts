import type { SessionRetainCounts } from '../conversation/session-retain-info.js'
import type { ISessions, SessionBinding, SessionSnapshot, SubmissionHandle } from '@deepseek-ai/dsh-api-session-controller/client'
import { CALL_ASR_ROUTE, TTS_DESKTOP_WRITE_HEADER } from '../../constants.js'
import { hostRoute } from '../host-route.js'
import type { AutomaticReading } from '../conversation/automatic-reading.js'
import type { AudioFocus } from '../playback/tab-audio-focus.js'
import type { ReadingCaptions } from '../playback/reading-captions.js'
import type { PlaybackController } from '../playback/playback-controller.js'
import { DEFAULT_CALL_SETTINGS, type CallSettings } from '../../types/voice-call.js'
import type { ObservedTurns } from '../conversation/observed-turns.js'
import { CallTurns, joinCallText, matchesPlayback } from './call-turns.js'
import { captureMicrophone, type Microphone } from './microphone.js'
import { VoiceGate } from './voice-gate.js'
import { VoiceQuestionAnswers, type VoiceQuestionCapture, type VoiceQuestionPrompt, type VoiceQuestionSource } from './voice-question-answers.js'

export interface CallServices {
  observedTurns: Pick<ObservedTurns, 'getSnapshot'>
  sessions: ISessions
  audioFocus: AudioFocus
  automaticReading: AutomaticReading
  stopAllPlayback: () => void
  onSteer?: (sessionId: string) => void
  connectPresence?: (sessionId: string, signal: AbortSignal, onLost: () => void) => Promise<void>
  appendDraft?: (binding: SessionBinding, prompt: string) => 'applied' | 'preserved' | 'blocked'
  checkSubmission?: (sessionId: SessionSnapshot['sessionId'], requestId: SubmissionHandle['requestId']) => Promise<boolean>
  questionSource?: VoiceQuestionSource
  speakQuestion?: (prompt: VoiceQuestionPrompt, signal: AbortSignal) => Promise<void>
}
export interface AnsweredCall {
  connected(signal: AbortSignal): Promise<void>
  greet(): void
  end(): void
}
export interface CallOptions extends CallServices {
  incoming?: AnsweredCall | undefined
  sessionId: string
  keepOnSwitch?: boolean | undefined
  ready?: Promise<unknown> | undefined
  canPrompt?: (() => boolean) | undefined
  captions: Pick<ReadingCaptions, 'getSnapshot'>
  playback: Pick<PlaybackController, 'getSnapshot'>
}
export type CallError = 'unavailable' | 'micError' | 'asrError' | 'busy' | 'focus'
export interface CallView {
  phase: 'connecting' | 'idle' | 'listening' | 'recognizing' | 'waiting' | 'queued' | 'sending'
  holding: boolean
  switching: boolean
  deviceId: string
  note: 'deviceFailed' | 'cancelFailed' | 'echo' | 'interrupted' | null
  error?: CallError
  muted: boolean
  resting: boolean
  transcript: string
  question?: VoiceQuestionPrompt | undefined
  since: number
}
interface Phrase { body: ArrayBuffer; continued: boolean; echo: string; rms: number; question?: VoiceQuestionCapture | undefined }
const recoveries = new WeakMap<SessionBinding, string>()
export const INITIAL: CallView = { holding: false, switching: false, deviceId: '', note: null, phase: 'connecting', muted: false, resting: false, transcript: '', since: 0 }

export class CallSession {
  private readonly life = new AbortController()
  private readonly gate = new VoiceGate()
  private readonly turns = new CallTurns()
  private readonly waiting: Phrase[] = []
  private queued = ''
  private settings = DEFAULT_CALL_SETTINGS
  private defer?: ReturnType<typeof setTimeout>
  private readonly graceMs = 2500
  private echo = ''
  private lastPlayback = ''
  private tailFrames = 0
  private mic?: Microphone
  private pending: AbortController | undefined
  private detached = false
  private transferring = false
  private editingDraft = false
  private started = false
  private questionAnswers: VoiceQuestionAnswers | undefined
  private recordingQuestion: VoiceQuestionCapture | undefined
  private questionSpeech: AbortController | undefined
  private questionTailUntil = 0
  private view = INITIAL
  private keepOnSwitch: boolean
  private readonly id: SessionSnapshot['sessionId']
  private binding
  constructor(private readonly options: CallOptions, private readonly publish: (view: CallView) => void) {
    this.id = options.sessionId as SessionSnapshot['sessionId']
    this.keepOnSwitch = options.keepOnSwitch === true
    this.binding = options.sessions.binding(this.id)
  }
  level = () => this.gate.level
  private update(change: Partial<CallView>) {
    this.view = { ...this.view, ...change }
    this.publish(this.view)
  }
  private current() {
    const { sessions, audioFocus, canPrompt } = this.options
    const snapshot = this.binding?.session.getSnapshot()
    const info: SessionRetainCounts | undefined = sessions.retainInfo(this.id).getSnapshot()
    const inView = this.keepOnSwitch || (info?.retainedBy.mainView ?? 0) > 0
    return !this.life.signal.aborted && audioFocus.canPlay() && (canPrompt ? canPrompt() : true)
      && sessions.binding(this.id) === this.binding
      && snapshot?.openState === 'open' && !snapshot.removed && inView
  }
  setKeepOnSwitch(value: boolean) {
    if (this.keepOnSwitch === value) return
    this.keepOnSwitch = value
    if (!this.current()) this.fail('focus')
  }
  syncCanPrompt(allowed: boolean) {
    if (!allowed && !this.life.signal.aborted) this.fail('focus')
  }
  setDetached(value: boolean) {
    if (this.detached === value) return
    this.detached = value
    if (value) this.mute(true)
    else this.onSessionChange()
  }
  async start() {
    if (this.started || this.life.signal.aborted) return
    this.started = true
    const { signal } = this.life
    const { audioFocus, sessions, automaticReading, stopAllPlayback, ready } = this.options
    this.publish(INITIAL)
    audioFocus.claim()
    if (ready) {
      try {
        await Promise.race([
          ready,
          new Promise<never>((_, reject) => {
            if (signal.aborted) reject(signal.reason)
            else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          }),
        ])
      } catch {
        return this.fail('focus')
      }
      this.binding = sessions.binding(this.id)
    }
    if (!this.current() || automaticReading.getCall()) return this.fail('focus')
    if (this.binding) {
      const recovery = recoveries.get(this.binding)
      if (recovery) {
        recoveries.delete(this.binding)
        this.queued = recovery
        this.turns.holding = Boolean(this.queued)
      }
    }
    const check = () => { if (!this.current()) this.fail('focus') }
    window.addEventListener('pagehide', () => this.fail('focus'), { signal })
    const offFocus = audioFocus.subscribe(check)
    const offView = sessions.retainInfo(this.id).subscribe(check)
    const offSession = this.binding?.session.subscribe?.(() => { check(); this.onSessionChange() })
    signal.addEventListener('abort', () => { offFocus(); offView(); offSession?.() }, { once: true })
    try {
      const response = await fetch(hostRoute(CALL_ASR_ROUTE), { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]), cache: 'no-store' })
      if (!response.ok || (await response.json()).ready !== true) return this.fail('unavailable')
    } catch { return this.fail('unavailable') }
    if (!this.current()) return this.fail('focus')
    try {
      this.mic = await captureMicrophone(signal, this.frame, () => this.fail('micError'))
      this.mic.mute(this.view.muted)
    } catch { return this.fail('micError') }
    if (!this.current() || automaticReading.getCall()) return this.fail('focus')
    if (this.options.incoming) {
      try { await this.options.incoming.connected(signal) } catch { return this.fail('unavailable') }
      if (!this.current() || automaticReading.getCall()) return this.fail('focus')
    }
    if (this.options.connectPresence) {
      try { await this.options.connectPresence(this.id, signal, () => this.fail('focus')) } catch { return this.fail('focus') }
      if (!this.current() || automaticReading.getCall()) return this.fail('focus')
    }
    stopAllPlayback()
    automaticReading.setCall(this.id, !!this.options.incoming)
    this.update({ phase: 'idle', since: Date.now(), deviceId: this.mic.deviceId(), holding: this.turns.holding, transcript: this.combinedTranscript() })
    this.options.incoming?.greet()
    if (this.options.questionSource && this.options.speakQuestion) {
      this.questionAnswers = new VoiceQuestionAnswers(this.options.questionSource, {
        canAnswer: () => this.current() && !this.detached && !this.view.muted && !this.editingDraft,
        speak: prompt => this.speakQuestion(prompt),
      })
      this.questionAnswers.start()
    }
  }
  private speakQuestion(prompt: VoiceQuestionPrompt) {
    this.update({ question: prompt })
    this.questionSpeech?.abort()
    const controller = new AbortController()
    this.questionSpeech = controller
    this.gate.reset()
    this.options.stopAllPlayback()
    this.options.automaticReading.holdForInput(this.id, true)
    void this.options.speakQuestion?.(prompt, controller.signal).catch(() => {}).finally(() => {
      if (this.questionSpeech !== controller) return
      this.questionSpeech = undefined
      this.questionTailUntil = Date.now() + 650
      if (!this.life.signal.aborted) this.options.automaticReading.holdForInput(this.id, this.turns.holding)
    })
  }
  configure(settings: CallSettings) {
    this.settings = settings
    this.gate.configure(settings)
    if (!settings.voiceCallWaitForReply && this.queued) this.flushQueued()
  }
  syncRunning(running: boolean) {
    if (!running) this.onSessionChange()
  }
  private combinedTranscript() {
    return joinCallText(this.queued, this.turns.draft)
  }
  private onSessionChange() {
    if (!this.queued || this.binding?.session.getSnapshot().running) return
    this.flushQueued()
  }
  private flushQueued() {
    // Muting stops capture, not delivery of a turn already accepted for sending.
    if (!this.queued || this.life.signal.aborted || this.detached || this.editingDraft || !this.view.since) return
    if (this.gate.speaking || this.pending || this.turns.holding || this.waiting.length || this.view.phase === 'waiting') return
    void this.process()
  }
  async selectMicrophone(deviceId: string) {
    if (!this.mic || this.view.switching || this.gate.speaking || !this.current()) return
    this.gate.reset()
    this.update({ switching: true, note: null })
    try {
      await this.mic.select(deviceId)
      if (!this.life.signal.aborted) this.update({ deviceId: this.mic.deviceId(), switching: false })
    } catch {
      if (!this.life.signal.aborted) this.update({ switching: false, note: 'deviceFailed' })
    }
  }
  private interrupt(listening: boolean, blockTurn = true) {
    const { automaticReading, observedTurns, stopAllPlayback } = this.options
    const current = observedTurns.getSnapshot()
    const turn = blockTurn && current.sessionId === this.id ? current.turn : null
    automaticReading.holdForInput(this.id, listening, turn)
    stopAllPlayback()
  }
  stopSpeech() {
    if (!this.view.since || !this.current()) return
    this.interrupt(this.options.automaticReading.getCallFloor().listening)
    this.update({ note: 'interrupted' })
  }
  async cancelTask() {
    const session = this.binding?.session
    if (!session?.getSnapshot().running || !this.current()) return
    this.stopSpeech()
    try {
      const result = await session.cancel()
      if (!result.ok) throw new Error()
    } catch {
      if (this.current()) this.update({ note: 'cancelFailed' })
    }
  }
  private frame = (pcm: Int16Array) => {
    if (this.view.muted || this.editingDraft || this.view.switching || !this.view.since || this.life.signal.aborted || this.view.phase === 'sending' || this.transferring || this.questionSpeech || Date.now() < this.questionTailUntil) return
    const state = this.options.playback.getSnapshot()
    const caption = this.options.captions.getSnapshot()
    const hasWords = caption.sessionId === this.id && !caption.paused && !!caption.text
    const playing = state.status === 'playing' || hasWords
    if (playing) {
      this.lastPlayback = hasWords ? (caption.previousText ?? '') + caption.text : ''
      this.tailFrames = 12
    } else if (this.tailFrames > 0) this.tailFrames--
    if (!this.settings.voiceCallBargeIn && this.tailFrames > 0 && !this.gate.speaking) { this.gate.reset(); return }
    const event = this.gate.push(pcm, this.tailFrames > 0)
    if (event === 'start') {
      this.recordingQuestion = this.questionAnswers?.current()
      if (this.questionSpeech) return
      clearTimeout(this.defer)
      this.echo = this.tailFrames ? this.lastPlayback : ''
      const waitMode = this.settings.voiceCallWaitForReply && !!this.binding?.session.getSnapshot().running
      if (!waitMode) this.interrupt(true, playing || state.status === 'loading')
      this.update({ phase: 'listening', transcript: this.combinedTranscript(), note: null })
    } else if (event === 'cancel') {
      this.echo = ''
      this.settle()
    } else if (event) {
      if (this.waiting.length >= 2) return this.fail('busy')
      const continued = !(event instanceof ArrayBuffer)
      const phrase = { body: continued ? event.chunk : event, continued, echo: this.echo, rms: this.gate.lastRms, question: this.recordingQuestion }
      this.echo = ''
      if (!continued) this.update({ phase: 'recognizing' })
      if (this.pending) this.waiting.push(phrase)
      else void this.process(phrase)
    }
  }
  private settle() {
    if (this.editingDraft || this.gate.speaking || this.pending) return
    if (this.queued && !this.detached && !this.turns.holding && !this.waiting.length && (!this.settings.voiceCallWaitForReply || !this.binding?.session.getSnapshot().running)) {
      void this.process()
      return
    }
    this.options.automaticReading.holdForInput(this.id, this.turns.holding)
    const phase = this.queued && !this.turns.holding ? 'queued' : 'idle'
    this.update({ phase, holding: this.turns.holding, transcript: this.combinedTranscript() })
  }
  hold() {
    if (!this.current() || this.view.muted || this.view.phase === 'sending') return
    clearTimeout(this.defer)
    this.turns.holding = true
    this.interrupt(true)
    this.update({ holding: true, transcript: this.combinedTranscript(), note: null })
    this.settle()
  }
  beginDraftEdit(): boolean {
    if (this.editingDraft) return true
    if (!this.view.since || !this.current() || this.view.phase === 'sending' || this.transferring || this.questionAnswers?.current()) return false
    const text = this.combinedTranscript()
    this.resetInput()
    this.editingDraft = true
    this.turns.draft = text
    this.turns.holding = true
    this.mic?.mute(true)
    this.interrupt(true)
    this.update({ phase: 'idle', holding: true, transcript: text, note: null })
    return true
  }
  updateDraft(text: string) {
    if (!this.editingDraft || this.life.signal.aborted) return
    this.turns.draft = text
    this.update({ transcript: text })
  }
  endDraftEdit() {
    if (!this.editingDraft) return
    this.editingDraft = false
    if (!this.life.signal.aborted) this.mic?.mute(this.view.muted)
  }
  send(force = false) {
    if (this.pending || this.gate.speaking || !this.current() || this.transferring || this.detached) return
    this.endDraftEdit()
    clearTimeout(this.defer)
    void this.process(undefined, force)
  }
  discard() {
    if (this.view.phase === 'sending') return
    this.resetInput()
    if (this.binding) recoveries.delete(this.binding)
    this.update({ holding: false, phase: 'idle', transcript: '', note: null })
  }
  transferDraft(): boolean {
    const text = this.combinedTranscript()
    if (!text || this.view.phase === 'sending' || this.transferring) return false
    this.transferring = true
    try {
      if (!this.appendTranscriptToDraft(text)) return false
      this.discard()
      return true
    } finally { this.transferring = false }
  }
  private appendTranscriptToDraft(text: string): boolean {
    const binding = this.binding
    if (!binding || !this.current()) return false
    try {
      return this.options.appendDraft?.(binding, text) === 'applied'
    } catch { return false }
  }
  private async submissionWasAccepted(binding: SessionBinding, requestId: SubmissionHandle['requestId']): Promise<boolean> {
    const observed = () => binding.eventSource?.getSnapshot().entries.some(({ event }) => {
      if (event.type === 'agent/inbox/spliced') return event.data.inserted?.some(item => 'rpcId' in item.source && item.source.rpcId === requestId) === true
      if (event.type !== 'user/message') return false
      const source = event.data.source
      return 'rpcId' in source && source.rpcId === requestId
    }) === true
    return observed() || Boolean(await this.options.checkSubmission?.(this.id, requestId).catch(() => false)) || observed()
  }
  // Recognition is serialized. Keep accepting microphone frames while the host processes a phrase.
  private async process(phrase?: Phrase, forceSend = false) {
    if (this.editingDraft) return
    if (!this.current()) return this.fail('focus')
    const request = new AbortController()
    this.pending = request
    let waitingForMore = false
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(50000)])
      if (phrase) {
        const response = await fetch(hostRoute(CALL_ASR_ROUTE), { method: 'POST', body: phrase.body, signal,
          headers: { 'content-type': 'application/octet-stream', [TTS_DESKTOP_WRITE_HEADER]: '1' } })
        if (!response.ok) throw new Error()
        const { text } = await response.json()
        signal.throwIfAborted()
        if (typeof text !== 'string') throw new Error()
        if (!this.current()) return this.fail('focus')
        if (phrase.echo && matchesPlayback(text, phrase.echo)) {
          this.update({ note: 'echo' })
          return
        }
        const trimmed = text.trim()
        if (phrase.question || this.questionAnswers?.current()) {
          if (phrase.question && !phrase.continued && trimmed && !this.questionSpeech) await this.questionAnswers?.accept(phrase.question, trimmed)
          return
        }
        if (!trimmed) {
          if (!phrase.echo) this.gate.adaptNoise(phrase.rms)
          if (phrase.continued || this.turns.holding || !this.turns.draft) return
        }
        const decision = trimmed ? this.turns.accept(trimmed, phrase.continued, this.settings.voiceCallSmartPause) : 'send'
        if (decision === 'discard') {
          this.turns.reset()
          this.queued = ''
          this.update({ holding: false, transcript: '', note: null })
          return
        }
        this.update({ transcript: this.combinedTranscript(), holding: this.turns.holding })
        if (decision === 'hold' || decision === 'more') return
        if (decision === 'wait') {
          if (!this.gate.speaking && !this.waiting.length) {
            waitingForMore = true
            this.update({ phase: 'waiting' })
            this.defer = setTimeout(() => this.send(), this.graceMs)
          }
          return
        }
      }
      const text = joinCallText(this.queued, this.turns.take())
      this.update({ holding: false })
      if (!text) return
      if (!this.current() || !this.binding) return this.fail('focus')
      const binding = this.binding
      const session = binding.session
      const running = session.getSnapshot().running
      if (this.settings.voiceCallWaitForReply && running && !forceSend) {
        this.queued = text
        this.options.automaticReading.holdForInput(this.id, false)
        if (!this.gate.speaking && !this.waiting.length) {
          this.update({ phase: 'queued', transcript: this.queued, note: null })
        }
        return
      }
      this.queued = ''
      if (!this.gate.speaking && !this.waiting.length) {
        this.options.automaticReading.holdForInput(this.id, false)
        this.update({ phase: 'sending', transcript: text })
      }
      const mode = running ? 'steer' : 'queue'
      let handle: SubmissionHandle | undefined
      let accepted = false
      try {
        handle = session.beginSubmission?.({ mode, text, attachments: [], onAccept: () => { accepted = true } })
        if (!this.current() || this.detached || request.signal.aborted) {
          handle?.abandon()
          if (this.life.signal.aborted) recoveries.set(binding, joinCallText(text, recoveries.get(binding) ?? ''))
          else this.queued = text
          return
        }
        signal.throwIfAborted()
        const result = await session.prompt([{ type: 'text', text }], mode, signal, handle?.requestId)
        if (result.ok) accepted = true
      } catch { /* Check for admission before moving a failed turn to the composer. */ }
      if (!accepted && handle && !request.signal.aborted && this.current()) {
        const observed = await this.submissionWasAccepted(binding, handle.requestId)
        accepted ||= observed
      }
      if (!accepted) {
        handle?.abandon()
        if (!request.signal.aborted) this.appendTranscriptToDraft(text)
        return
      }
      if (mode === 'steer' && this.current()) {
        this.options.automaticReading.allowSteer(this.id)
        this.options.onSteer?.(this.id)
      }
    } catch {
      if (!request.signal.aborted) this.fail('asrError')
    } finally {
      if (this.pending === request) {
        this.pending = undefined
        const next = this.waiting.shift()
        if (next) void this.process(next)
        else if (!waitingForMore) this.settle()
      }
    }
  }
  cycleMicrophone() {
    if (!this.view.since || this.life.signal.aborted || this.detached) return
    if (this.view.resting) this.mute(false)
    else if (this.view.muted) {
      this.mute(true)
      this.update({ resting: true })
    } else this.mute(true)
  }
  mute(value: boolean) {
    if (!value && this.detached) return
    this.mic?.mute(value || this.editingDraft)
    clearTimeout(this.defer)
    this.waiting.length = 0
    if (this.view.phase !== 'sending') { this.pending?.abort(); this.pending = undefined }
    this.gate.reset()
    this.options.automaticReading.holdForInput(this.id, false)
    const sending = this.view.phase === 'sending'
    this.update({ muted: value, resting: false, phase: sending ? 'sending' : this.queued && !this.turns.holding ? 'queued' : 'idle', transcript: sending ? this.view.transcript : this.combinedTranscript(), note: null })
    if (value) this.questionSpeech?.abort()
    this.questionAnswers?.refresh()
    if (!sending) this.onSessionChange()
  }
  private resetInput() {
    this.endDraftEdit()
    clearTimeout(this.defer)
    this.turns.reset()
    this.queued = ''
    this.waiting.length = 0
    this.pending?.abort()
    this.pending = undefined
    this.gate.reset()
    this.options.automaticReading.holdForInput(this.id, false)
  }
  private fail(error: CallError) {
    if (this.life.signal.aborted) return
    this.close()
    this.update({ error })
  }
  close() {
    if (this.life.signal.aborted) return
    this.life.abort()
    this.questionSpeech?.abort()
    this.questionAnswers?.dispose()
    this.options.incoming?.end()
    if (this.binding) {
      const text = joinCallText(this.queued, this.turns.draft)
      if (text) recoveries.set(this.binding, text)
    }
    this.resetInput()
    const { automaticReading, stopAllPlayback } = this.options
    if (this.view.since && automaticReading.getCall() === this.id) {
      automaticReading.setCall(null)
      stopAllPlayback()
    }
  }
}
