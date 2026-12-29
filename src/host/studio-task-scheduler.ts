import { TTS_PROVIDERS, usesCloudVoiceRate } from '../shared.js'
import type { StudioTask, StudioTaskLine } from '../shared.js'
import { TtsProviderError } from './provider-error.js'
import { studioLineCacheKey } from './studio-store.js'
import { inspectWav } from '../utils/wav-mono.js'
import type { StudioState } from './studio-state.js'

export function studioPlaybackRate(line: StudioTaskLine): number { return TTS_PROVIDERS.some(provider => provider === line.provider && usesCloudVoiceRate(provider)) ? 1 : line.voiceRate }

interface StudioRun { taskId: string; controller: AbortController; stop?: 'pause' | 'cancel'; finished: Promise<void>; finish: () => void }

export class StudioTaskScheduler {
  private worker: Promise<void> | null = null
  active: StudioRun | undefined

  constructor(
    private readonly state: StudioState,
    private readonly synthesizeLineWav: (line: StudioTaskLine, signal: AbortSignal) => Promise<Buffer>,
    private readonly validateExternalLine: (line: StudioTaskLine) => void,
  ) {}

  stopRun(run: StudioRun, mode: 'pause' | 'cancel'): void {
    if (run.stop === 'cancel') return
    run.stop = mode
    run.controller.abort(new TtsProviderError(mode === 'pause' ? 'studio-task-paused' : 'studio-task-canceled'))
  }

  stop(): Promise<void> | null {
    if (this.active) this.stopRun(this.active, 'pause')
    return this.worker
  }

  kickWorker(): void {
    if (this.worker !== null || this.state.disposed) return
    this.worker = this.runWorkerLoop().then(
      () => {
        this.worker = null
        if (this.state.tasks.some(task => task.status === 'queued')) this.kickWorker()
      },
      () => {
        this.worker = null
        this.state.warn('Studio worker stopped unexpectedly.')
      },
    )
  }

  private async runWorkerLoop(): Promise<void> {
    while (!this.state.disposed) {
      const run = await this.state.serialize(async () => {
        if (this.state.disposed) return
        const task = this.state.tasks.findLast(item => item.status === 'queued')
        if (!task) return
        const { promise, resolve } = Promise.withResolvers<void>()
        const run: StudioRun = { taskId: task.id, controller: new AbortController(), finished: promise, finish: resolve }
        this.active = run
        return { run, task: structuredClone(task) }
      })
      if (!run) return
      try { await this.processTask(run.task, run.run) } finally {
        this.active = undefined
        run.run.finish()
      }
    }
  }

  private async processTask(task: StudioTask, run: StudioRun): Promise<void> {
    const { signal } = run.controller
    let failedLine: StudioTaskLine | undefined
    let stagedOutput = false
    let lastPersistAt = 0
    let pendingPersist = false
    const publishTaskState = (lineIndex?: number): Promise<void> => this.state.serialize(async () => {
      const now = Date.now()
      task.updatedAt = now
      if (lineIndex === undefined || now - lastPersistAt >= 250) {
        pendingPersist = false
        lastPersistAt = now
        await this.state.commitTask(task)
        return
      }
      // Line metadata is immutable during recording. Only copy the row that changed.
      pendingPersist = true
      const lines = this.state.findTask(task.id).lines.slice()
      lines[lineIndex] = { ...task.lines[lineIndex]! }
      this.state.tasks = this.state.tasks.map(item => item.id === task.id ? { ...task, lines } : item)
      this.state.emit(task.id)
    })
    try {
      signal.throwIfAborted()
      task.status = 'running'
      await publishTaskState()
      const total = task.lines.length
      const sampleRates = new Array<number>(total)
      const hasMoss = task.lines.some(line => line.provider === 'moss')
      const concurrency = hasMoss ? 1 : Math.min(4, Math.max(1, total))
      let cursor = 0
      let firstError: unknown = null
      const worker = async (): Promise<void> => {
        for (;;) {
          if (signal.aborted || firstError !== null) return
          const index = cursor
          if (index >= total) return
          cursor += 1
          const line = task.lines[index]!
          try {
            signal.throwIfAborted()
            if (line.provider.startsWith('external:')) this.validateExternalLine(line)
            const key = studioLineCacheKey(line)
            let wav = await this.state.store.readLineCache(task.id, index, key)
            let rate: number | undefined
            if (wav) { try { rate = inspectWav(wav).sampleRate } catch {
              await this.state.store.clearLineCache(task.id, index)
              wav = null
            } }
            signal.throwIfAborted()
            if (!wav) {
              line.status = 'running'
              await publishTaskState(index)
              signal.throwIfAborted()
              await this.state.store.verifyLock()
              signal.throwIfAborted()
              wav = await this.synthesizeLineWav(line, signal)
              signal.throwIfAborted()
              rate = inspectWav(wav).sampleRate
              await this.state.store.writeLineCache(task.id, index, key, wav)
              await this.state.updateStorage(task.id)
            }
            sampleRates[index] = rate!
            if (line.status !== 'completed') {
              line.status = 'completed'
              delete line.errorCode
              task.completedLines = task.lines.filter(item => item.status === 'completed').length
              await publishTaskState(index)
            }
          } catch (error) {
            if (firstError === null) {
              firstError = error
              failedLine = line
              run.controller.abort(error)
            }
            if (!run.stop && line.status !== 'completed') {
              const code = error instanceof TtsProviderError ? error.code : 'speech-synthesis-failed'
              line.status = 'failed'
              line.errorCode = code
            }
            return
          }
        }
      }
      await Promise.all(Array.from({ length: concurrency }, () => worker()))
      if (firstError !== null) throw firstError
      if (pendingPersist) await publishTaskState()
      signal.throwIfAborted()
      const stitched = await this.state.store.writeTaskOutput(task.id, task.lines.map((line, index) => ({
        key: studioLineCacheKey(line), sampleRate: sampleRates[index]!, pauseAfterMs: line.pauseAfterMs, speed: studioPlaybackRate(line),
      })), signal)
      stagedOutput = true
      await this.state.serialize(async () => {
        signal.throwIfAborted()
        const now = Date.now()
        const archive: StudioTask = {
          ...task, status: 'completed', completedLines: task.lines.length, failedLines: 0, durationMs: stitched.durationMs, audioSize: stitched.size, completedAt: now,
          updatedAt: now,
          lines: task.lines.map((line, index) => {
            const { startMs, endMs, speechDurationMs } = stitched.timeline[index]!
            return { ...line, startMs, endMs, durationMs: speechDurationMs }
          }),
        }
        await this.state.commitTask(archive)
        stagedOutput = false
        await this.state.cleanFiles(() => this.state.store.clearLineCache(task.id), task.id)
      })
    } catch (error) {
      await this.state.serialize(async () => {
        if (stagedOutput) await this.state.cleanFiles(() => this.state.store.removeTaskOutput(task.id), task.id)
        const stop = run.stop
        const code = error instanceof TtsProviderError ? error.code : failedLine ? 'speech-synthesis-failed' : 'studio-stitch-failed'
        for (const line of task.lines) { if (line.status === 'running') {
          line.status = stop ? 'pending' : 'failed'
          if (stop) delete line.errorCode
          else line.errorCode = code
        } }
        if (failedLine && failedLine.status !== 'completed') {
          failedLine.status = stop ? 'pending' : 'failed'
          if (stop) delete failedLine.errorCode
          else failedLine.errorCode = code
        }
        task.status = stop === 'cancel' ? 'canceled' : stop === 'pause' ? 'paused' : 'failed'
        if (stop) delete task.errorCode
        else task.errorCode = code
        task.completedLines = task.lines.filter(line => line.status === 'completed').length
        task.failedLines = task.lines.filter(line => line.status === 'failed').length
        task.updatedAt = Date.now()
        try {
          await this.state.commitTask(task)
          if (stop === 'cancel') await this.state.cleanFiles(() => this.state.store.deleteTaskFiles(task.id), task.id)
        } catch (persistenceError) {
          task.status = 'failed'
          task.errorCode = persistenceError instanceof TtsProviderError ? persistenceError.code : 'studio-storage-write-failed'
          this.state.tasks = this.state.tasks.map(item => item.id === task.id ? task : item)
          this.state.emit(task.id)
          this.state.warn('Studio could not persist the task result.')
        }
      })
    }
  }
}
