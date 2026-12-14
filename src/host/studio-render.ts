import { Worker } from 'node:worker_threads'
import { TtsProviderError } from './provider-error.js'
import type { WavStitchTimelineEntry } from './wav-stitcher.js'

export interface RenderLine { file: string; sampleRate: number; pauseAfterMs: number; speed: number }
export interface RenderJob { lines: RenderLine[]; output: string; budget: number }
export interface RenderResult { timeline: WavStitchTimelineEntry[]; durationMs: number; size: number }
export type RenderMessage = RenderResult | { error: string; status: number }

export async function renderStudioAudio(job: RenderJob, signal: AbortSignal): Promise<RenderResult> {
  signal.throwIfAborted()
  const worker = new Worker(new URL(import.meta.resolve('./studio-worker.js')), { workerData: job })
  const stop = () => { void worker.terminate() }
  signal.addEventListener('abort', stop, { once: true })
  try {
    let result: RenderMessage | undefined
    let failed = false
    worker.on('error', () => { failed = true })
    worker.on('message', (value: RenderMessage) => { result = value })
    // Wait for exit even on abort so all file handles are closed before cleanup on Windows.
    const code = await new Promise<number>(resolve => worker.once('exit', resolve))
    signal.throwIfAborted()
    if (failed || code || !result) throw new TtsProviderError('studio-stitch-failed')
    if ('error' in result) throw new TtsProviderError(result.error, undefined, result.status)
    return result
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
