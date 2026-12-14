import { CALL_PAUSE_MS, type CallSettings } from '../../types/voice-call.js'
import { CALL_MAX_SECONDS } from '../../constants.js'

// 20 ms mono frames. Keep pre-roll so confirming voice onset doesn't cut off consonants.
export class VoiceGate {
  constructor(private silenceMs: number = CALL_PAUSE_MS.normal) {}
  private gain = 1
  configure(settings: CallSettings) {
    this.silenceMs = CALL_PAUSE_MS[settings.voiceCallPause]
    this.gain = settings.voiceCallSensitivity === 'high' ? .64 : settings.voiceCallSensitivity === 'low' ? 1.55 : 1
  }
  get speaking() { return this.active }
  private frames: Int16Array[] = []
  private noise = .003
  private voiced = 0
  private quiet = 0
  private active = false
  level = 0

  reset(): void {
    this.frames = []
    this.voiced = this.quiet = this.level = 0
    this.active = false
  }

  push(frame: Int16Array, playing: boolean): 'start' | { chunk: ArrayBuffer } | ArrayBuffer | undefined {
    let sum = 0
    for (const sample of frame) sum += sample * sample
    const rms = Math.sqrt(sum / frame.length) / 32768
    this.level = Math.min(1, rms * 9)
    const threshold = this.gain * (this.active ? Math.max(.009, this.noise * 1.7)
      : Math.max(playing ? .035 : .015, this.noise * (playing ? 4 : 3)))
    this.frames.push(frame)
    if (!this.active) {
      if (this.frames.length > 22) this.frames.shift()
      if (rms >= threshold) this.voiced++
      else {
        this.voiced = Math.max(0, this.voiced - 2)
        if (!playing) this.noise = Math.min(.025, .96 * this.noise + .04 * rms)
      }
      if (this.voiced < (playing ? 9 : 6)) return
      this.active = true
      return 'start'
    }
    this.quiet = rms < threshold ? this.quiet + 1 : 0
    if (this.quiet * 20 >= this.silenceMs) {
      const pcm = new Int16Array((this.frames.length - this.quiet + 9) * frame.length)
      for (let i = 0; i < this.frames.length - this.quiet + 9; i++) pcm.set(this.frames[i]!, i * frame.length)
      this.reset()
      return pcm.buffer
    }
    // Keep the final second in the gate so a pause across the split still closes the same turn.
    if (this.frames.length >= (CALL_MAX_SECONDS - 1) * 50) {
      const count = this.frames.length - 65
      const pcm = new Int16Array(count * frame.length)
      this.frames.splice(0, count).forEach((item, i) => pcm.set(item, i * frame.length))
      return { chunk: pcm.buffer }
    }
  }
}
