import { CALL_PAUSE_MS, type CallSettings } from '../../types/voice-call.js'
import { CALL_MAX_SECONDS } from '../../constants.js'

// 20 ms mono frames. Keep pre-roll so confirming voice onset doesn't cut off consonants.
const MAX_NOISE_FLOOR = .06
const MAX_IDLE_THRESHOLD = .22
const MAX_PLAYING_THRESHOLD = .32
const STEADY_NOISE_FRAMES = 150
const STEADY_NOISE_CEILING = .035
const STEADY_NOISE_RATIO = 1.25
const SENSITIVITY_GAIN = { veryLow: 2.4, low: 1.55, medium: 1, high: .64 } as const
const SENSITIVITY_ONSET_FRAMES = { veryLow: 9, low: 6, medium: 6, high: 6 } as const

// dsh-completion-notifier plays two overlapping sine notes. A Goertzel
// projection measures their share of each 16 kHz frame, independent of phase.
const CHIME_A = 2 * Math.cos(2 * Math.PI * 880 / 16000)
const CHIME_D = 2 * Math.cos(2 * Math.PI * 1174.66 / 16000)
function tonePower(frame: Int16Array, coefficient: number): number {
  let previous = 0, older = 0
  for (const sample of frame) {
    const next = sample + coefficient * previous - older
    older = previous
    previous = next
  }
  return previous * previous + older * older - coefficient * previous * older
}

export class VoiceGate {
  constructor(private silenceMs: number = CALL_PAUSE_MS.normal) {}
  private gain = 1
  private onsetFrames = 6
  configure(settings: CallSettings) {
    this.silenceMs = CALL_PAUSE_MS[settings.voiceCallPause]
    this.gain = SENSITIVITY_GAIN[settings.voiceCallSensitivity] ?? 1
    this.onsetFrames = SENSITIVITY_ONSET_FRAMES[settings.voiceCallSensitivity] ?? 6
  }
  get speaking() { return this.active }
  private frames: Int16Array[] = []
  private noise = .003
  private voiced = 0
  private quiet = 0
  private active = false
  private activeCount = 0
  private activeSum = 0
  private activeMin = Infinity
  private activeMax = 0
  private quietSum = 0
  level = 0
  lastRms = 0

  reset(): void {
    this.frames = []
    this.voiced = this.quiet = this.level = 0
    this.activeCount = this.activeSum = this.activeMax = this.quietSum = 0
    this.activeMin = Infinity
    this.active = false
  }

  // Raise the ambient noise floor when the recognizer confirms a captured segment had no speech.
  adaptNoise(rms: number): void {
    if (!Number.isFinite(rms) || rms <= 0) return
    const target = Math.min(MAX_NOISE_FLOOR, Math.max(this.noise, rms * 1.05))
    this.noise = Math.min(MAX_NOISE_FLOOR, .5 * this.noise + .5 * target)
  }

  push(frame: Int16Array, playing: boolean): 'start' | 'cancel' | { chunk: ArrayBuffer } | ArrayBuffer | undefined {
    let sum = 0
    for (const sample of frame) sum += sample * sample
    // Treat tone-dominated frames as silence, including in pre-roll. Keep
    // advancing the pause clock and admit speech over the fading chime.
    if (sum > 0 && 2 * (tonePower(frame, CHIME_A) + tonePower(frame, CHIME_D)) > .65 * frame.length * sum) {
      frame = new Int16Array(frame.length)
      sum = 0
    }
    const rms = Math.sqrt(sum / frame.length) / 32768
    this.level = Math.min(1, rms * 9)
    const rawThreshold = this.gain * (this.active ? Math.max(.009, this.noise * 1.7)
      : Math.max(playing ? .035 : .015, this.noise * (playing ? 4 : 3)))
    const threshold = Math.min(playing ? MAX_PLAYING_THRESHOLD : MAX_IDLE_THRESHOLD, rawThreshold)
    this.frames.push(frame)
    if (!this.active) {
      if (this.frames.length > 22) this.frames.shift()
      if (rms >= threshold) this.voiced++
      else {
        this.voiced = Math.max(0, this.voiced - 2)
        if (!playing) this.noise = Math.min(MAX_NOISE_FLOOR, .96 * this.noise + .04 * rms)
      }
      if (this.voiced < (playing ? this.onsetFrames + 3 : this.onsetFrames)) return
      this.active = true
      this.activeCount = 1
      this.activeSum = this.activeMin = this.activeMax = rms
      this.quietSum = 0
      return 'start'
    }
    this.activeCount++
    this.activeSum += rms
    if (rms < this.activeMin) this.activeMin = rms
    if (rms > this.activeMax) this.activeMax = rms
    if (rms < threshold) {
      this.quiet++
      this.quietSum += rms
    } else {
      this.quiet = 0
      this.quietSum = 0
    }
    if (this.quiet * 20 >= this.silenceMs) {
      const avg = this.activeSum / Math.max(1, this.activeCount)
      const tailNoise = this.quietSum / Math.max(1, this.quiet)
      if (!playing) this.noise = Math.min(MAX_NOISE_FLOOR, .85 * this.noise + .15 * tailNoise)
      this.lastRms = avg
      const pcm = new Int16Array((this.frames.length - this.quiet + 9) * frame.length)
      for (let i = 0; i < this.frames.length - this.quiet + 9; i++) pcm.set(this.frames[i]!, i * frame.length)
      this.reset()
      return pcm.buffer
    }
    // Break out of steady low-level ambient noise (fans, AC, AGC hiss) that never drops below the initial floor.
    if (!playing && this.activeCount >= STEADY_NOISE_FRAMES && this.activeMax < STEADY_NOISE_CEILING
      && this.activeMax / Math.max(this.activeMin, 1e-6) < STEADY_NOISE_RATIO) {
      const steady = this.activeSum / this.activeCount
      this.noise = Math.min(MAX_NOISE_FLOOR, Math.max(this.noise, steady * 1.1))
      this.reset()
      return 'cancel'
    }
    // Keep the final second in the gate so a pause across the split still closes the same turn.
    if (this.frames.length >= (CALL_MAX_SECONDS - 1) * 50) {
      this.lastRms = this.activeSum / Math.max(1, this.activeCount)
      const count = this.frames.length - 65
      const pcm = new Int16Array(count * frame.length)
      this.frames.splice(0, count).forEach((item, i) => pcm.set(item, i * frame.length))
      this.activeCount = 0
      this.activeSum = 0
      this.activeMax = 0
      this.activeMin = Infinity
      return { chunk: pcm.buffer }
    }
  }
}
