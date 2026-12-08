import { normalizeVoiceRate } from '../shared.js'
import { applyPcmVoiceRate, pcmPlaybackDuration } from './voice-rate.js'
const AUTO_RESUME_TIMEOUT_MS = 1500
const MANUAL_RESUME_TIMEOUT_MS = 3000
const IDLE_CLOSE_DELAY_MS = 60_000
const UNLOCK_WINDOW_MS = 15_000
export interface PcmAudioQueueCallbacks {
  onBusyChange: (busy: boolean) => void; onPlaybackStart: () => void
}
export interface PcmAudioQueueOptions {
  autoResumeTimeoutMs?: number; manualResumeTimeoutMs?: number; idleCloseDelayMs?: number
}
function createAutoplayBlockedError(): Error {
  return typeof DOMException !== 'undefined'
    ? new DOMException('autoplay-blocked', 'NotAllowedError')
    : Object.assign(new Error('autoplay-blocked'), { name: 'NotAllowedError' })
}
export class PcmAudioQueue {
  private static readonly activeQueues = new Set<PcmAudioQueue>()
  static getPlaybackSource(): AudioNode | null {
    let playing: PcmAudioQueue | undefined
    for (const queue of PcmAudioQueue.activeQueues) {
      const context = queue.context
      if (!queue.userPaused && context?.state === 'running'
        && context.currentTime >= queue.firstSampleAt && context.currentTime < queue.scheduledAt) playing = queue
    }
    return playing?.getAnalyser() ?? null
  }
  private context: AudioContext | null = null; private gain: GainNode | null = null; private analyser: AnalyserNode | null = null; private volume = 1; private playbackRate = 1
  private scheduledAt = 0; private firstSampleAt = 0; private readonly sources = new Set<AudioBufferSourceNode>(); private readonly sourceBytes = new Map<AudioBufferSourceNode, number>()
  private readonly markers = new Set<AudioBufferSourceNode>(); private revision = 0; private controlRevision = 0; private chain: Promise<void> = Promise.resolve(); private busy = false
  private userPaused = false; private queuedBytes = 0; private maxPausedPcmBytes = 32 * 1024 * 1024
  private idleTimer: ReturnType<typeof setTimeout> | null = null; private unlockedUntil = 0
  private readonly autoResumeTimeoutMs: number; private readonly manualResumeTimeoutMs: number; private readonly idleCloseDelayMs: number
  constructor(private readonly callbacks: PcmAudioQueueCallbacks, options: PcmAudioQueueOptions = {}) {
    this.autoResumeTimeoutMs = options.autoResumeTimeoutMs ?? AUTO_RESUME_TIMEOUT_MS
    this.manualResumeTimeoutMs = options.manualResumeTimeoutMs ?? MANUAL_RESUME_TIMEOUT_MS
    this.idleCloseDelayMs = options.idleCloseDelayMs ?? IDLE_CLOSE_DELAY_MS
  }
  getAnalyser(): AnalyserNode | null {
    if (!this.context || !this.gain) return null
    if (!this.analyser) {
      try {
        this.analyser = this.context.createAnalyser(); this.analyser.fftSize = 256; this.gain.connect(this.analyser)
      } catch { this.analyser = null }
    }
    return this.analyser
  }
  setMaxPausedPcmBytes(value: number): void { this.maxPausedPcmBytes = Number.isFinite(value) && value > 0 ? value : 32 * 1024 * 1024 }
  setVolume(value: number): void {
    this.volume = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1; if (!this.userPaused) this.applyOutputVolume(true)
  }
  private applyOutputVolume(ramp = false): void {
    const context = this.context; const gain = this.gain; if (context === null || gain === null) return; const now = context.currentTime; const volume = this.userPaused ? 0 : this.volume
    gain.gain.cancelScheduledValues(now); gain.gain.setValueAtTime(ramp ? gain.gain.value : volume, now); if (ramp) gain.gain.linearRampToValueAtTime(volume, now + .02)
  }
  setPlaybackRate(value: number): void { this.playbackRate = normalizeVoiceRate(value) }
  getPlaybackRate(): number { return this.playbackRate }
  private clearIdleClose(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }
  private scheduleIdleClose(): void {
    if (this.idleCloseDelayMs <= 0 || this.context === null || this.busy || this.userPaused || this.sources.size > 0) return
    this.clearIdleClose()
    const idleTimer: ReturnType<typeof setTimeout> & { unref?: () => void } = setTimeout(() => {
      this.idleTimer = null
      if (!this.busy && !this.userPaused && this.sources.size === 0) this.releaseContext()
    }, this.idleCloseDelayMs)
    idleTimer.unref?.()
    this.idleTimer = idleTimer
  }
  private releaseContext(): void {
    this.clearIdleClose()
    const context = this.context
    this.context = null
    this.analyser?.disconnect()
    this.analyser = null
    this.gain?.disconnect()
    this.gain = null
    this.scheduledAt = 0
    this.firstSampleAt = 0
    if (context !== null && context.state !== 'closed') {
      void context.close().catch(() => {})
    }
  }
  unlock(): void {
    this.clearIdleClose()
    this.unlockedUntil = Date.now() + UNLOCK_WINDOW_MS
    try {
      const context = this.getContext()
      if (context.state !== 'running' && !this.userPaused) {
        void context.resume().catch(() => {})
      }
    } catch {
      // Best-effort user-gesture unlock.
    }
  }
  private async resumeContext(context: AudioContext, timeoutMs?: number): Promise<void> {
    if (context.state === 'running') return
    const effectiveTimeout = timeoutMs ?? (Date.now() <= this.unlockedUntil ? this.manualResumeTimeoutMs : this.autoResumeTimeoutMs)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        context.resume(),
        new Promise<never>((_resolve, reject) => {
          const timeout: ReturnType<typeof setTimeout> & { unref?: () => void } = setTimeout(() => {
            reject(createAutoplayBlockedError())
          }, effectiveTimeout)
          timeout.unref?.()
          timer = timeout
        }),
      ])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }
  async pause(): Promise<void> {
    this.clearIdleClose()
    const control = ++this.controlRevision; const context = this.context; this.userPaused = true; this.applyOutputVolume()
    try {
      if (context !== null && context.state === 'running') await context.suspend()
    } catch (error) {
      if (control === this.controlRevision) {
        this.userPaused = false; this.applyOutputVolume()
      }
      throw error
    }
    if (context === this.context && context !== null
      && !this.userPaused && this.sources.size > 0 && context.state !== 'running') await this.resumeContext(context, this.manualResumeTimeoutMs)
  }
  async resume(): Promise<void> {
    this.clearIdleClose()
    this.unlockedUntil = Date.now() + UNLOCK_WINDOW_MS
    const control = ++this.controlRevision; const revision = this.revision; const context = this.context
    if (context !== null && context.state !== 'running') await this.resumeContext(context, this.manualResumeTimeoutMs)
    if (revision === this.revision && control === this.controlRevision) {
      this.userPaused = false; this.applyOutputVolume()
    } else if (context === this.context && context !== null && this.userPaused && context.state === 'running') await context.suspend()
  }
  enqueue(base64: string, onStart?: () => void, onSchedule?: (elapsed: () => number, duration: number) => void): Promise<void> {
    return this.enqueueBytes(Uint8Array.from(atob(base64), (character) => character.charCodeAt(0)), onStart, onSchedule)
  }
  enqueueBytes(bytes: Uint8Array, onStart?: () => void, onSchedule?: (elapsed: () => number, duration: number) => void): Promise<void> {
    const revision = this.revision; const run = this.chain.then(() => this.schedule(bytes, revision, onStart, onSchedule)); this.chain = run.catch(() => {}); return run
  }
  stop(): void {
    this.clearIdleClose()
    this.revision += 1; this.controlRevision += 1; this.scheduledAt = 0; this.chain = Promise.resolve(); this.queuedBytes = 0
    for (const source of this.sources) {
      try {
        source.stop()
      } catch {
        // A source may already have ended while the stop path is running.
      }
    }
    this.sources.clear(); this.sourceBytes.clear()
    for (const marker of this.markers) {
      try { marker.stop() } catch { /* A marker may already have ended. */ }
    }
    this.markers.clear()
    if (this.userPaused) {
      this.userPaused = false; this.applyOutputVolume()
    }
    this.setBusy(false)
    if (this.context !== null && this.context.state !== 'running') this.releaseContext()
    else this.scheduleIdleClose()
  }
  async dispose(): Promise<void> {
    this.clearIdleClose()
    this.stop()
    this.clearIdleClose()
    const context = this.context; this.context = null; this.analyser?.disconnect(); this.analyser = null; this.gain?.disconnect(); this.gain = null
    if (context !== null && context.state !== 'closed') await context.close()
  }
  private async schedule(bytes: Uint8Array, revision: number, onStart?: () => void, onSchedule?: (elapsed: () => number, duration: number) => void): Promise<void> {
    if (revision !== this.revision) {
      return
    }
    if (bytes.byteLength % 2) throw new Error('invalid-pcm-sample')
    if (bytes.byteLength < 2) {
      return
    }
    this.clearIdleClose()
    const reused = this.context !== null && this.context.state !== 'closed'
    let context = this.getContext()
    if (context.state !== 'running' && !this.userPaused) {
      try {
        await this.resumeContext(context)
      } catch (error) {
        if (revision !== this.revision || !reused || this.userPaused || this.sources.size > 0) throw error
        this.releaseContext()
        context = this.getContext()
        if (context.state !== 'running') await this.resumeContext(context)
      }
      if (context === this.context && this.userPaused && (context.state as AudioContextState) === 'running') await context.suspend()
    }
    if (revision !== this.revision) return; if (this.userPaused && this.queuedBytes + bytes.byteLength > this.maxPausedPcmBytes) throw new Error('pcm-pause-buffer-limit')
    const sampleCount = Math.floor(bytes.byteLength / 2); const buffer = context.createBuffer(1, sampleCount, 24000); const channel = buffer.getChannelData(0)
    const pcm = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); for (let index = 0; index < sampleCount; index += 1) channel[index] = pcm.getInt16(index * 2, true) / 0x8000
    const source = context.createBufferSource(); source.buffer = buffer; applyPcmVoiceRate(source, this.playbackRate); source.connect(this.getGain(context))
    const startAt = this.scheduledAt > context.currentTime + 0.005 ? this.scheduledAt : context.currentTime + 0.03; const duration = pcmPlaybackDuration(buffer.duration, this.playbackRate); this.sources.add(source)
    this.sourceBytes.set(source, bytes.byteLength); this.queuedBytes += bytes.byteLength
    source.addEventListener('ended', () => {
      if (revision !== this.revision) return; this.sources.delete(source); this.queuedBytes -= this.sourceBytes.get(source) ?? 0; this.sourceBytes.delete(source)
      if (this.sources.size === 0) this.setBusy(false)
    }, { once: true })
    try {
      source.start(startAt)
    } catch (error) {
      this.sources.delete(source); this.queuedBytes -= this.sourceBytes.get(source) ?? 0; this.sourceBytes.delete(source)
      try { source.disconnect() } catch { /* The source may already be detached. */ } throw error
    }
    this.scheduledAt = startAt + duration; if (!this.busy) this.firstSampleAt = startAt; onSchedule?.(() => Math.min(duration, Math.max(0, context.currentTime - startAt)), duration)
    if (onStart !== undefined) this.scheduleMarker(context, startAt, revision, onStart); this.setBusy(true)
    if (revision === this.revision && !this.userPaused && context.state === 'running') this.callbacks.onPlaybackStart()
  }
  private scheduleMarker(context: AudioContext, startAt: number, revision: number, onStart: () => void): void {
    let marker: AudioBufferSourceNode | undefined
    try {
      marker = context.createBufferSource(); const scheduled = marker; marker.buffer = context.createBuffer(1, 1, 24000); marker.connect(this.getGain(context)); this.markers.add(marker)
      marker.addEventListener('ended', () => {
        this.markers.delete(scheduled); try { scheduled.disconnect() } catch { /* The cue is already detached. */ } if (revision === this.revision && this.sources.size > 0) onStart()
      }, { once: true })
      marker.start(startAt - marker.buffer.duration)
    } catch {
      if (marker !== undefined) { this.markers.delete(marker); try { marker.disconnect() } catch { /* Ignore cue cleanup failures. */ } }
      // A subtitle cue must never interrupt audio playback.
    }
  }
  private setBusy(busy: boolean): void {
    if (this.busy === busy) return; this.busy = busy
    if (busy) {
      this.clearIdleClose()
      PcmAudioQueue.activeQueues.add(this)
    } else {
      PcmAudioQueue.activeQueues.delete(this)
      if (!this.userPaused && this.sources.size === 0) this.scheduleIdleClose()
    }
    this.callbacks.onBusyChange(busy)
  }
  private getContext(): AudioContext {
    if (this.context !== null && this.context.state === 'closed') {
      this.analyser?.disconnect()
      this.analyser = null
      this.gain?.disconnect()
      this.gain = null
      this.context = null
      this.scheduledAt = 0
      this.firstSampleAt = 0
    }
    if (this.context === null) {
      try { this.context = new AudioContext({ sampleRate: 24000 }) } catch { this.context = new AudioContext() }
    }
    return this.context
  }
  private getGain(context: AudioContext): GainNode {
    if (this.gain === null) {
      this.gain = context.createGain(); this.gain.gain.value = this.userPaused ? 0 : this.volume; this.gain.connect(context.destination)
    }
    return this.gain
  }
}
