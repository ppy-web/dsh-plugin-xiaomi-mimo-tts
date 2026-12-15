const MIN_FLOOR = 5e-4
const MIN_PEAK = .015
const MOUTH_ATTACK_RATE = 38
const MOUTH_RELEASE_RATE = 22
const LOCAL_MEAN_RATE = 4.5
const BODY_ATTACK_RATE = 12
const BODY_RELEASE_RATE = 6
const VOWEL_SMOOTH_SECONDS = .035

export interface SpeechLipSyncFrame {
  readonly mouth: number
  readonly vowel: number
  readonly bodyEnergy: number
  readonly onset: boolean
}

export interface SpeechAnalyserLike {
  readonly fftSize: number
  readonly frequencyBinCount: number
  readonly context?: { readonly sampleRate: number }
  getFloatTimeDomainData?(array: Float32Array<ArrayBuffer>): void
  getByteTimeDomainData(array: Uint8Array<ArrayBuffer>): void
  getFloatFrequencyData?(array: Float32Array<ArrayBuffer>): void
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function approach(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * Math.min(1, 1 - Math.exp(-rate * dt))
}

function bandEnergy(power: Float32Array, binHz: number, lowHz: number, highHz: number): number {
  let sum = 1e-12
  const start = Math.max(1, Math.ceil(lowHz / binHz))
  for (let i = start; i < power.length && i * binHz < highHz; i++) sum += power[i]!
  return sum
}

export function syntheticSpeechSample(time: number): { mouth: number; vowel: number } {
  const phrase = .5 + .5 * Math.sin(time * 2.2 + .4)
  if (phrase < .14) return { mouth: .02, vowel: 0 }
  const syllable = .5 + .5 * Math.sin(time * 22 + Math.sin(time * 5.2) * 1.5)
  const accent = .5 + .5 * Math.sin(time * 34 + .9)
  const mouth = clamp01((syllable ** 1.65) * (.76 + .28 * accent))
  const vowel = Math.sin(time * 8.4 + Math.cos(time * 3.1) * 1.1) * .68 * Math.min(1, mouth * 1.4)
  return { mouth, vowel }
}

// Adaptive real-time speech lip-sync analyzer shared by Whale Girl and Live2D stages.
// Combines fast syllable-tracking AGC with spectral formant vowel estimation while keeping
// a separate smoother bodyEnergy signal so head/aura motion stays calm.
export class SpeechLipSync {
  private floatTime: Float32Array<ArrayBuffer> = new Float32Array(256)
  private byteTime: Uint8Array<ArrayBuffer> = new Uint8Array(256)
  private freqDb: Float32Array<ArrayBuffer> = new Float32Array(128)
  private freqPower: Float32Array<ArrayBuffer> = new Float32Array(128)
  private floor = .003
  private peak = .045
  private localMean = 0
  private spectralCenter = 15
  private spectralSeen = 0
  private mouth = 0
  private vowel = 0
  private bodyEnergy = 0
  private armed = true
  private valley = 0
  private recentPeak = 0

  reset(): void {
    this.localMean = 0
    this.mouth = 0
    this.vowel = 0
    this.bodyEnergy = 0
    this.armed = true
    this.valley = 0
    this.recentPeak = 0
  }

  update(options: {
    speaking: boolean
    dt: number
    time: number
    analyser?: SpeechAnalyserLike | null | undefined
  }): SpeechLipSyncFrame {
    const dt = Math.max(0, Math.min(options.dt, .05))
    if (!options.speaking) {
      this.localMean = approach(this.localMean, 0, LOCAL_MEAN_RATE, dt)
      this.mouth = approach(this.mouth, 0, MOUTH_RELEASE_RATE, dt)
      this.vowel = approach(this.vowel, 0, 14, dt)
      this.bodyEnergy = approach(this.bodyEnergy, 0, BODY_RELEASE_RATE, dt)
      if (this.mouth < .01) {
        this.localMean = 0
        this.mouth = 0
        this.vowel = 0
        this.armed = true
        this.valley = 0
        this.recentPeak = 0
      }
      return { mouth: this.mouth, vowel: this.vowel, bodyEnergy: this.bodyEnergy, onset: false }
    }

    let rawMouth: number
    let rawBody: number
    let targetVowel: number
    const analyser = options.analyser
    if (analyser) {
      const rms = this.readRms(analyser)
      const floorRate = rms < this.floor ? Math.min(1, dt * 4) : dt * .05
      this.floor = Math.max(MIN_FLOOR, this.floor + (rms - this.floor) * floorRate)
      const gate = this.floor * 2.2
      this.peak = Math.max(rms, gate * 3, MIN_PEAK, this.peak * Math.exp(-dt / 2.6))
      const normalized = clamp01((rms - gate) / Math.max(this.peak - gate, 1e-6)) ** .75
      this.localMean = approach(this.localMean, normalized, LOCAL_MEAN_RATE, dt)
      rawMouth = clamp01(normalized * .58 + (normalized - this.localMean) * 1.35)
      rawBody = normalized
      targetVowel = this.readVowel(analyser, rawMouth, dt)
    } else {
      const sample = syntheticSpeechSample(options.time)
      rawMouth = sample.mouth
      rawBody = sample.mouth
      targetVowel = sample.vowel
    }

    const mouthRate = rawMouth > this.mouth ? MOUTH_ATTACK_RATE : MOUTH_RELEASE_RATE
    this.mouth = approach(this.mouth, rawMouth, mouthRate, dt)
    this.vowel += (targetVowel - this.vowel) * Math.min(1, dt / VOWEL_SMOOTH_SECONDS)
    const bodyRate = rawBody > this.bodyEnergy ? BODY_ATTACK_RATE : BODY_RELEASE_RATE
    this.bodyEnergy = approach(this.bodyEnergy, rawBody, bodyRate, dt)

    let onset = false
    if (!this.armed) {
      this.recentPeak = Math.max(this.recentPeak, this.mouth)
      if (this.mouth < this.recentPeak - .16) {
        this.armed = true
        this.valley = this.mouth
      }
    } else {
      this.valley = Math.min(this.valley, this.mouth)
      if (this.mouth - this.valley > .24 && this.mouth > .34) {
        this.armed = false
        this.recentPeak = this.mouth
        onset = true
      }
    }

    return { mouth: this.mouth, vowel: this.vowel, bodyEnergy: this.bodyEnergy, onset }
  }

  private readRms(analyser: SpeechAnalyserLike): number {
    const size = Math.max(1, analyser.fftSize || 256)
    if (typeof analyser.getFloatTimeDomainData === 'function') {
      if (this.floatTime.length !== size) this.floatTime = new Float32Array(size)
      analyser.getFloatTimeDomainData(this.floatTime)
      let sum = 0
      for (let i = 0; i < size; i++) {
        const s = this.floatTime[i]!
        sum += s * s
      }
      return Math.sqrt(sum / size)
    }
    if (this.byteTime.length !== size) this.byteTime = new Uint8Array(size)
    analyser.getByteTimeDomainData(this.byteTime)
    let sum = 0
    for (let i = 0; i < size; i++) {
      const s = (this.byteTime[i]! - 128) / 128
      sum += s * s
    }
    return Math.sqrt(sum / size)
  }

  private readVowel(analyser: SpeechAnalyserLike, level: number, dt: number): number {
    if (level <= .14 || typeof analyser.getFloatFrequencyData !== 'function') return 0
    const sampleRate = analyser.context?.sampleRate ?? 0
    const bins = analyser.frequencyBinCount
    if (!sampleRate || !bins || !analyser.fftSize) return 0
    if (this.freqDb.length !== bins) {
      this.freqDb = new Float32Array(bins)
      this.freqPower = new Float32Array(bins)
    }
    analyser.getFloatFrequencyData(this.freqDb)
    for (let i = 0; i < bins; i++) {
      const db = this.freqDb[i]!
      this.freqPower[i] = Number.isFinite(db) && db > -120 ? 10 ** (db / 10) : 0
    }
    const binHz = sampleRate / analyser.fftSize
    const tilt = 10 * Math.log10(bandEnergy(this.freqPower, binHz, 300, 900) / bandEnergy(this.freqPower, binHz, 1800, 3500))
    const f1Split = 10 * Math.log10(bandEnergy(this.freqPower, binHz, 250, 650) / bandEnergy(this.freqPower, binHz, 650, 1300))
    if (level > .28) {
      this.spectralSeen += dt
      const adapt = Math.min(1, dt / Math.min(3, .3 + this.spectralSeen))
      this.spectralCenter += (Math.min(24, Math.max(8, tilt)) - this.spectralCenter) * adapt
    }
    const round = (tilt - this.spectralCenter) / 10
    const wide = ((this.spectralCenter - tilt) / 3) * clamp01((f1Split - 4) / 4)
    return Math.max(-1, Math.min(1, wide > 0 ? wide : -Math.max(0, round)))
  }
}
