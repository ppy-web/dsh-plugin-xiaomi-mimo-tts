import type { SessionRetainCounts } from '../conversation/session-retain-info.js'
import type { ISessions, SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import { CALL_ASR_ROUTE, TTS_DESKTOP_WRITE_HEADER } from '../../constants.js'
import { hostRoute } from '../host-route.js'
import type { AutomaticReading } from '../conversation/automatic-reading.js'
import type { AudioFocus } from '../playback/tab-audio-focus.js'
import type { ReadingCaptions } from '../playback/reading-captions.js'
import type { PlaybackController } from '../playback/playback-controller.js'
import { DEFAULT_CALL_SETTINGS, type CallSettings } from '../../types/voice-call.js'
import type { ObservedTurns } from '../conversation/observed-turns.js'
import { CallTurns, matchesPlayback } from './call-turns.js'
import { captureMicrophone, type Microphone } from './microphone.js'
import { VoiceGate } from './voice-gate.js'

export interface CallServices {
  observedTurns: Pick<ObservedTurns, 'getSnapshot'>
  sessions: ISessions
  audioFocus: AudioFocus
  automaticReading: AutomaticReading
  stopAllPlayback: () => void
}
export interface CallOptions extends CallServices {
  sessionId: string
  captions: Pick<ReadingCaptions, 'getSnapshot'>
  playback: Pick<PlaybackController, 'getSnapshot'>
}
export type CallError = 'unavailable' | 'micError' | 'asrError' | 'sendError' | 'busy' | 'focus'
export interface CallView {
  phase: 'connecting' | 'idle' | 'listening' | 'recognizing' | 'waiting' | 'sending'
  holding: boolean
  switching: boolean
  deviceId: string
  note: 'deviceFailed' | 'cancelFailed' | 'echo' | 'interrupted' | 'discarded' | null
  error?: CallError
  muted: boolean
  transcript: string
  since: number
}
interface Phrase { body: ArrayBuffer; continued: boolean; echo: string }
export const INITIAL: CallView = { holding: false, switching: false, deviceId: '', note: null, phase: 'connecting', muted: false, transcript: '', since: 0 }

export class CallSession {
  private readonly life = new AbortController()
  private readonly gate = new VoiceGate()
  private readonly turns = new CallTurns()
  private readonly waiting: Phrase[] = []
  private settings = DEFAULT_CALL_SETTINGS
  private defer?: ReturnType<typeof setTimeout>
  private readonly graceMs = 2500
  private echo = ''
  private lastPlayback = ''
  private tailFrames = 0
  private mic?: Microphone
  private pending: AbortController | undefined
  private view = INITIAL
  private readonly id: SessionSnapshot['sessionId']
  private readonly binding
  constructor(private readonly options: CallOptions, private readonly publish: (view: CallView) => void) {
    this.id = options.sessionId as SessionSnapshot['sessionId']
    this.binding = options.sessions.binding(this.id)
  }
  level = () => this.gate.level
  private update(change: Partial<CallView>) {
    this.view = { ...this.view, ...change }
    this.publish(this.view)
  }
  private current() {
    const { sessions, audioFocus } = this.options
    const snapshot = this.binding?.session.getSnapshot()
    const info: SessionRetainCounts | undefined = sessions.retainInfo(this.id).getSnapshot()
    return !this.life.signal.aborted && audioFocus.canPlay() && sessions.binding(this.id) === this.binding
      && snapshot?.openState === 'open' && !snapshot.removed && (info?.retainedBy.mainView ?? 0) > 0
  }
  async start() {
    const { signal } = this.life
    const { audioFocus, sessions, automaticReading, stopAllPlayback } = this.options
    this.publish(INITIAL)
    audioFocus.claim()
    if (!this.current() || automaticReading.getCall()) return this.fail('focus')
    const check = () => { if (!this.current()) this.fail('focus') }
    window.addEventListener('pagehide', () => this.fail('focus'), { signal })
    const offFocus = audioFocus.subscribe(check)
    const offView = sessions.retainInfo(this.id).subscribe(check)
    signal.addEventListener('abort', () => { offFocus(); offView() }, { once: true })
    try {
      const response = await fetch(hostRoute(CALL_ASR_ROUTE), { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]), cache: 'no-store' })
      if (!response.ok || (await response.json()).ready !== true) return this.fail('unavailable')
    } catch { return this.fail('unavailable') }
    if (!this.current()) return this.fail('focus')
    try {
      this.mic = await captureMicrophone(signal, this.frame, () => this.fail('micError'))
    } catch { return this.fail('micError') }
    if (!this.current() || automaticReading.getCall()) return this.fail('focus')
    stopAllPlayback()
    automaticReading.setCall(this.id)
    this.update({ phase: 'idle', since: Date.now(), deviceId: this.mic.deviceId() })
  }
  configure(settings: CallSettings) {
    this.settings = settings
    this.gate.configure(settings)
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
  private interrupt(listening: boolean) {
    const { automaticReading, observedTurns, stopAllPlayback } = this.options
    const current = observedTurns.getSnapshot()
    automaticReading.holdForInput(this.id, listening, current.sessionId === this.id ? current.turn : null)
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
    if (this.view.muted || this.view.switching || !this.view.since || this.life.signal.aborted) return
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
      clearTimeout(this.defer)
      this.echo = this.tailFrames ? this.lastPlayback : ''
      this.interrupt(true)
      this.update({ phase: 'listening', transcript: this.turns.draft, note: null })
    } else if (event) {
      if (this.waiting.length >= 2) return this.fail('busy')
      const continued = !(event instanceof ArrayBuffer)
      const phrase = { body: continued ? event.chunk : event, continued, echo: this.echo }
      this.echo = ''
      if (!continued) this.update({ phase: 'recognizing' })
      if (this.pending) this.waiting.push(phrase)
      else void this.process(phrase)
    }
  }
  private settle() {
    if (this.gate.speaking || this.pending) return
    this.options.automaticReading.holdForInput(this.id, this.turns.holding)
    this.update({ phase: 'idle', holding: this.turns.holding })
  }
  hold() {
    if (!this.current() || this.view.muted || this.view.phase === 'sending') return
    clearTimeout(this.defer)
    this.turns.holding = true
    this.interrupt(true)
    this.update({ holding: true, transcript: this.turns.draft, note: null })
    this.settle()
  }
  send() {
    if (this.pending || this.gate.speaking || !this.current()) return
    clearTimeout(this.defer)
    void this.process()
  }
  discard() {
    if (this.view.phase === 'sending') return
    this.resetInput()
    this.update({ holding: false, phase: 'idle', transcript: '', note: 'discarded' })
  }
  // Recognition is serialized. Keep accepting microphone frames while the host processes a phrase.
  private async process(phrase?: Phrase) {
    if (!this.current()) return this.fail('focus')
    const request = new AbortController()
    this.pending = request
    let failure: CallError = 'asrError'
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
        const decision = this.turns.accept(text.trim(), phrase.continued, this.settings.voiceCallSmartPause)
        if (decision === 'discard') {
          this.turns.reset()
          this.update({ holding: false, transcript: '', note: 'discarded' })
          return
        }
        this.update({ transcript: this.turns.draft, holding: this.turns.holding })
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
      const text = this.turns.take()
      this.update({ holding: false })
      if (!text) return
      if (!this.current() || !this.binding) return this.fail('focus')
      failure = 'sendError'
      if (!this.gate.speaking && !this.waiting.length) {
        this.options.automaticReading.holdForInput(this.id, false)
        this.update({ phase: 'sending', transcript: text })
      }
      const session = this.binding.session
      const result = await session.prompt([{ type: 'text', text }], session.getSnapshot().running ? 'steer' : 'queue', signal)
      if (!result.ok) throw new Error()
    } catch {
      if (!request.signal.aborted) this.fail(failure)
    } finally {
      if (this.pending === request) {
        this.pending = undefined
        const next = this.waiting.shift()
        if (next) void this.process(next)
        else if (!waitingForMore) this.settle()
      }
    }
  }
  mute(value: boolean) {
    this.mic?.mute(value)
    this.resetInput()
    this.update({ muted: value, holding: false, phase: 'idle', transcript: '', note: null })
  }
  private resetInput() {
    clearTimeout(this.defer)
    this.turns.reset()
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
    this.resetInput()
    const { automaticReading, stopAllPlayback } = this.options
    if (this.view.since && automaticReading.getCall() === this.id) {
      automaticReading.setCall(null)
      stopAllPlayback()
    }
  }
}
