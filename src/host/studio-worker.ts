import { closeSync, openSync, readFileSync, writeSync } from 'node:fs'
import { parentPort, workerData } from 'node:worker_threads'
import { TtsProviderError } from './provider-error.js'
import type { RenderJob, RenderMessage, RenderResult } from './studio-render.js'
import { decodeWavMono16, pcmBytes, prepareSegment, timelineEntry, wavHeader } from './wav-stitcher.js'

function render({ lines, output, budget }: RenderJob): RenderResult {
  if (!lines.length) throw new TtsProviderError('text-required', undefined, 400)
  const rate = Math.min(48000, Math.max(16000, ...lines.map(line => line.sampleRate)))
  const timeline: RenderResult['timeline'] = []
  const file = openSync(output, 'wx', 0o600)
  const write = (bytes: Buffer, position: number) => {
    let offset = 0
    while (offset < bytes.length) {
      const n = writeSync(file, bytes, offset, bytes.length - offset, position + offset)
      if (!n) throw new TtsProviderError('studio-storage-write-failed')
      offset += n
    }
  }
  let cursor = 0
  try {
    for (const line of lines) {
      const decoded = decodeWavMono16(readFileSync(line.file), true)
      const { samples, pauseSamples } = prepareSegment(decoded, rate, line.pauseAfterMs, line.speed)
      const next = cursor + samples.length + pauseSamples
      if (44 + next * 2 > budget) throw new TtsProviderError('studio-storage-limit-exceeded', undefined, 507)
      write(pcmBytes(samples), 44 + cursor * 2)
      if (pauseSamples) write(Buffer.alloc(pauseSamples * 2), 44 + (cursor + samples.length) * 2)
      timeline.push(timelineEntry(cursor, samples.length, pauseSamples, rate))
      cursor = next
    }
    write(wavHeader(cursor * 2, rate), 0)
    return { size: 44 + cursor * 2, durationMs: Math.round(cursor / rate * 1000), timeline }
  } finally { closeSync(file) }
}

if (parentPort) {
  let message: RenderMessage
  try { message = render(workerData as RenderJob) }
  catch (error) {
    message = error instanceof TtsProviderError ? { error: error.code, status: error.status } : { error: 'studio-stitch-failed', status: 502 }
  }
  parentPort.postMessage(message)
}
