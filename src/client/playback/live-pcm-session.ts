import { makeReplyArchiveId } from '../shared.js'
import { streamPcmAudio } from '../../pcm-stream.js'
import type { PcmAudioQueue } from './pcm-audio-queue.js'
import type { LiveMessageIdentity } from './types.js'
import type { AudioHistory } from '../history/audio-history.js'
import { buildArchiveMetadata, type ArchiveMetadata } from '../history/archive-metadata.js'
import { PcmRecording } from '../history/pcm-recording.js'
import { DuplexPcmStream } from './duplex-pcm.js'
import { usesCloudVoiceRate } from '../../types/providers.js'
import type { TtsSelection } from '../../types/providers.js'
import { externalEngine } from '../engine-state.js'
import { readingCaptionText } from './reading-captions.js'
import type { ReadingCaptions } from './reading-captions.js'
import { Fifo } from '../../utils/fifo.js'
import { trackPcmProgress } from './stream-progress.js'
import { splitSelectionSegments } from './playback-helpers.js'

interface DuplexJob { length: number; text: string[]; finished: boolean; stream: DuplexPcmStream | null; batch: DuplexRecording; updateCaption?: () => void; audioComplete?: boolean }

interface DuplexRecording extends ArchiveMetadata {
  text: string[]
  pcm: PcmRecording
  sessionId: string | null
  messageId: string | null
  pending: number
  finished: boolean
  saveReady: boolean
  finalized: boolean
}

interface ReplyStreamRecording extends ArchiveMetadata {
  sessionId: string | null
  messageId: string | null
  replyId?: string
  text: string[]
  fullText?: string
  pcm: PcmRecording
  voiceRateApplied: boolean
  readyToComplete: boolean
  finalized: boolean
}

interface PcmSessionOptions {
  owner: object
  audio: PcmAudioQueue
  captions: ReadingCaptions | undefined
  history: AudioHistory | undefined
  settings(): {
    selection: TtsSelection
    voiceRate: number
    maxPcmBytes: number
    timeoutMs: number
    duplexTextLimit: number
  }
  identity(): { sessionId: string | null; messageId: string | null; live: boolean }
  isCurrent(): boolean
  onStarted(): void
  onBusyChange(busy: boolean): void
  onError(error: unknown): void
  startCaption(show: () => void): void
}

// One instance owns the PCM work for one queue generation. Late frames and
// captions from a replaced stream must never reach the next playback.
export class LivePcmSession {
  private readonly duplexAbort = new AbortController()
  private readonly duplexJobs = new Fifo<DuplexJob>()
  private duplexStep: DuplexJob | null = null
  private duplexRunning = false
  private duplexRecording: DuplexRecording | null = null
  private replyRecording: ReplyStreamRecording | null = null

  constructor(private readonly options: PcmSessionOptions) {}

  private isCurrentStream(signal: AbortSignal): boolean {
    return !signal.aborted && this.options.isCurrent()
  }

  stop(): void {
    this.finalizeReplyRecording('partial')
    if (this.duplexRecording) this.finalizeDuplexRecording(this.duplexRecording, 'partial')
    this.duplexJobs.clear()
    this.duplexAbort.abort()
  }

  advance(busy: boolean): void {
    if (this.replyRecording !== null && !this.replyRecording.finalized) {
      this.finalizeReplyRecording(this.replyRecording.readyToComplete && !busy ? 'complete' : 'partial')
    }
    this.duplexStep = null
    this.duplexRecording = null
  }

  finishSegment(final: LiveMessageIdentity, busy: boolean): void {
    if (this.duplexRecording !== null) this.duplexRecording.messageId = final.messageId
    this.finishDuplexStep()
    if (this.replyRecording !== null) {
      this.replyRecording.messageId = final.messageId
      if (this.replyRecording.sessionId !== null) {
        this.replyRecording.replyId = makeReplyArchiveId(this.replyRecording.sessionId, final.messageId)
      }
      if (!this.replyRecording.fullText && this.replyRecording.text.length === 0 && final.text) {
        this.replyRecording.fullText = final.text
      }
      this.replyRecording.readyToComplete = true
      if (!busy) {
        this.finalizeReplyRecording('complete')
      }
    }
  }

  finalizeReady(): void {
    if (this.replyRecording?.readyToComplete) this.finalizeReplyRecording('complete')
  }

  createReplyRecording(fullText?: string): ReplyStreamRecording {
    const { selection, voiceRate } = this.options.settings()
    const metadata = buildArchiveMetadata(selection, voiceRate)
    const { sessionId, messageId } = this.options.identity()
    const replyId = sessionId !== null && messageId !== null ? makeReplyArchiveId(sessionId, messageId) : undefined
    const recording: ReplyStreamRecording = {
      sessionId,
      messageId,
      ...(replyId !== undefined ? { replyId } : {}),
      text: [],
      ...(fullText !== undefined ? { fullText } : {}),
      pcm: new PcmRecording(),
      voiceRateApplied: !externalEngine() && usesCloudVoiceRate(selection.provider),
      ...metadata,
      readyToComplete: false,
      finalized: false,
    }
    this.replyRecording = recording
    return recording
  }

  private finalizeReplyRecording(status: 'complete' | 'partial'): void {
    const rec = this.replyRecording
    if (rec === null || rec.finalized) return
    rec.finalized = true
    this.replyRecording = null
    if (!rec.pcm.hasAudio() && !rec.pcm.isOverflow()) return
    const text = (rec.fullText ?? rec.text.join('')).trim() || rec.text.join('')
    const effectiveStatus = rec.pcm.isOverflow() ? 'partial' : status
    const replyId = rec.replyId ?? (rec.sessionId !== null && rec.messageId !== null ? makeReplyArchiveId(rec.sessionId, rec.messageId) : undefined)
    rec.pcm.save(this.options.history, {
      ...(replyId !== undefined ? { id: replyId, replyId } : {}),
      text,
      source: 'conversation',
      status: effectiveStatus,
      voiceRateApplied: rec.voiceRateApplied,
      ...(rec.sessionId === null ? {} : { sessionId: rec.sessionId }),
      ...(rec.messageId === null ? {} : { messageId: rec.messageId }),
      ...(rec.configFingerprint === undefined ? {} : { configFingerprint: rec.configFingerprint }),
      ...(rec.configLabel === undefined ? {} : { configLabel: rec.configLabel }),
      ...(rec.engine === undefined ? {} : { engine: rec.engine }),
    })
  }

  async stream(sentence: string, signal: AbortSignal): Promise<void> {
    if (!this.isCurrentStream(signal)) return
    const recording = this.replyRecording ?? this.createReplyRecording()
    const { sessionId } = this.options.identity()
    const { selection, voiceRate } = this.options.settings()
    if (!recording.fullText) recording.text.push(sentence)
    const caption = readingCaptionText(sentence, selection)
    const captionRate = externalEngine() || !usesCloudVoiceRate(selection.provider) ? this.options.audio.getPlaybackRate() : voiceRate
    const progress = this.options.captions && trackPcmProgress()
    let complete = false, firstChunk = true
    try {
      await streamPcmAudio(sentence, signal, async pcm => {
        if (!this.isCurrentStream(signal)) return
        this.options.onStarted()
        recording.pcm.appendBytes(pcm)
        const onStart = firstChunk && progress ? () => this.options.startCaption(() => {
          if (this.isCurrentStream(signal)) this.options.captions?.show(this.options.owner, sessionId, caption, {
            analyser: () => this.options.audio.getAnalyser(), rate: captionRate, elapsed: progress.elapsed, duration: () => complete ? progress.duration() : Number.NaN,
          })
        }) : undefined
        firstChunk = false
        await this.options.audio.enqueueBytes(pcm, onStart, progress?.addChunk)
      }, selection)
      complete = true
    } catch (error) {
      if (this.isCurrentStream(signal)) throw error
    }
  }

  enqueueDuplex(text: string): void {
    if (this.duplexRecording?.finished || !text.trim()) return
    const { sessionId, messageId, live } = this.options.identity()
    const { selection, voiceRate, duplexTextLimit } = this.options.settings()
    const batch = this.duplexRecording ??= {
      sessionId,
      messageId: live ? null : messageId,
      text: [],
      pcm: new PcmRecording(),
      pending: 0,
      finished: false,
      saveReady: false,
      finalized: false,
      ...buildArchiveMetadata(selection, voiceRate),
    }
    try {
      for (const part of splitSelectionSegments(text, selection, duplexTextLimit, true)) {
        if (this.duplexStep && this.duplexStep.length + part.length > duplexTextLimit) {
          this.duplexStep.finished = true
          void this.duplexStep.stream?.finish().catch(() => {})
          this.duplexStep = null
        }
        if (!this.duplexStep) {
          this.duplexStep = { length: 0, text: [], finished: false, stream: null, batch }
          batch.pending += 1
          this.duplexJobs.push(this.duplexStep)
        }
        this.duplexStep.text.push(part)
        this.duplexStep.length += part.length
        batch.text.push(part)
        this.duplexStep.stream?.append(part)
        this.duplexStep.updateCaption?.()
      }
    } catch (error) {
      this.options.onError(error)
      return
    }
    if (!this.duplexRunning && this.duplexJobs.length) void this.runDuplexJobs()
  }

  finishDuplexStep(saveReady = true): void {
    const job = this.duplexStep
    this.duplexStep = null
    if (job && !job.finished) {
      job.finished = true
      void job.stream?.finish().catch(() => {})
    }
    const batch = this.duplexRecording
    if (!batch) return
    batch.finished = true
    batch.saveReady ||= saveReady
    this.saveDuplexRecording(batch)
  }

  private saveDuplexRecording(batch: DuplexRecording): void {
    if (!batch.saveReady || batch.pending || batch.finalized) return
    batch.saveReady = false
    this.finalizeDuplexRecording(batch, 'complete')
  }

  private finalizeDuplexRecording(batch: DuplexRecording, status: 'complete' | 'partial'): void {
    if (batch.finalized) return
    batch.finalized = true
    if (!batch.pcm.hasAudio() && !batch.pcm.isOverflow()) return
    const replyId = batch.sessionId !== null && batch.messageId !== null ? makeReplyArchiveId(batch.sessionId, batch.messageId) : undefined
    batch.pcm.save(this.options.history, {
      ...(replyId !== undefined ? { id: replyId, replyId } : {}),
      text: batch.text.join(''),
      source: 'conversation',
      status: batch.pcm.isOverflow() ? 'partial' : status,
      voiceRateApplied: usesCloudVoiceRate(this.options.settings().selection.provider),
      ...(batch.sessionId === null ? {} : { sessionId: batch.sessionId }),
      ...(batch.messageId === null ? {} : { messageId: batch.messageId }),
      ...(batch.configFingerprint === undefined ? {} : { configFingerprint: batch.configFingerprint }),
      ...(batch.configLabel === undefined ? {} : { configLabel: batch.configLabel }),
      ...(batch.engine === undefined ? {} : { engine: batch.engine }),
    })
  }

  private async runDuplexJobs(): Promise<void> {
    this.duplexRunning = true
    const signal = this.duplexAbort.signal
    this.options.onBusyChange(true)
    try {
      while (this.duplexJobs.length && this.isCurrentStream(signal)) {
        const job = this.duplexJobs.peek()!, captionSource = {}
        const { selection, maxPcmBytes, timeoutMs, duplexTextLimit } = this.options.settings()
        const rate = 'voiceRate' in selection ? selection.voiceRate ?? 1 : this.options.audio.getPlaybackRate()
        const progress = this.options.captions && trackPcmProgress()
        let firstChunk = true, captionStarted = false, shownCaption = ''
        const caption = () => readingCaptionText(job.text.join(''), this.options.settings().selection)
        const showDuplexCaption = (text: string) => this.options.captions?.show(this.options.owner, job.batch.sessionId, text, {
          source: captionSource, analyser: () => this.options.audio.getAnalyser(), rate, elapsed: progress!.elapsed, duration: () => job.audioComplete ? progress!.duration() : Number.NaN,
        })
        job.updateCaption = () => {
          if (!captionStarted) return
          const next = caption()
          if (!next) return
          if (!shownCaption) showDuplexCaption(next)
          else this.options.captions?.update(this.options.owner, captionSource, next)
          shownCaption = next
        }
        job.stream = new DuplexPcmStream(selection, signal, async bytes => {
          if (!this.isCurrentStream(signal)) return
          this.options.onStarted()
          job.batch.pcm.appendBytes(bytes)
          const onStart = firstChunk && progress ? () => this.options.startCaption(() => {
            if (!this.isCurrentStream(signal)) return
            captionStarted = true
            shownCaption = caption()
            if (shownCaption) showDuplexCaption(shownCaption)
          }) : undefined
          firstChunk = false
          await this.options.audio.enqueueBytes(bytes, onStart, progress?.addChunk)
        }, maxPcmBytes, timeoutMs, duplexTextLimit)
        for (const text of job.text) job.stream.append(text)
        if (job.finished) void job.stream.finish().catch(() => {})
        await job.stream.done
        if (!this.isCurrentStream(signal)) return
        job.audioComplete = true
        job.batch.pending -= 1
        this.saveDuplexRecording(job.batch)
        if (!this.isCurrentStream(signal) || this.duplexJobs.peek() !== job) return
        this.duplexJobs.shift()
      }
    } catch (error) {
      if (this.isCurrentStream(signal)) this.options.onError(error)
    } finally {
      if (this.options.isCurrent()) {
        this.duplexRunning = false
        this.options.onBusyChange(false)
      }
    }
  }
}
