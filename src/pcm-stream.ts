import { pcmDeltaFromSse } from './utils/pcm-delta.js'
import { TTS_DESKTOP_WRITE_HEADER, TTS_STREAM_ROUTE } from './constants.js'
import { hostRoute } from './client/host-route.js'
import { SseRecordBuffer } from './utils/sse-records.js'
import type { TtsSelection } from './types/providers.js'
import { speechRequestBody } from './client/engine-state.js'
export type PcmChunkConsumer = (pcm: Uint8Array) => void | Promise<void>
const MAX_SSE_BUFFER_CHARS = 8 * 1024 * 1024
const PCM_BATCH_TARGET_BYTES = 4800
const PCM_READ_PENDING = Symbol('pcm-read-pending')
function concatBytes(parts: Uint8Array[], total: number): Uint8Array {
  if (parts.length === 1) return parts[0]!
  const merged = new Uint8Array(total); let offset = 0
  for (const part of parts) { merged.set(part, offset); offset += part.byteLength }
  return merged
}
function cancelBody(body: { cancel(reason?: unknown): Promise<unknown> } | null | undefined): void {
  if (!body) return; try { void body.cancel().catch(() => {}) } catch { /* Ignore synchronous cancellation errors. */ }
}
export async function drainPcmResponse(
  response: Response,
  signal: AbortSignal,
  consume: PcmChunkConsumer,
  shouldContinue: () => boolean = () => !signal.aborted,
): Promise<boolean> {
  if (response.body === null) throw new Error('stream-response-empty'); const reader = response.body.getReader()
  const isBinary = response.headers?.get?.('content-type')?.toLowerCase().startsWith('application/octet-stream') === true; let receivedPcm = false; let completed = false
  if (signal.aborted) { cancelBody(reader); reader.releaseLock(); return false }
  const abort = (): void => cancelBody(reader)
  signal.addEventListener('abort', abort, { once: true })
  try {
    let parts: Uint8Array[] = []
    let buffered = 0
    const flush = async (): Promise<void> => {
      if (buffered < 2) return
      const merged = concatBytes(parts, buffered)
      const aligned = merged.byteLength - (merged.byteLength & 1)
      parts = aligned < merged.byteLength ? [merged.slice(aligned)] : []
      buffered = parts.length
      await consume(merged.subarray(0, aligned))
      receivedPcm = true
    }
    if (isBinary) {
      let next: ReturnType<typeof reader.read> | undefined
      while (shouldContinue()) {
        const { done, value } = await (next ?? reader.read())
        next = undefined
        if (done) { completed = true; break }
        if (!shouldContinue()) break
        if (value?.byteLength) { parts.push(value); buffered += value.byteLength }
        if (buffered < 2) continue
        if (buffered < PCM_BATCH_TARGET_BYTES) {
          // Batch reads already in the stream's queue. Flush before waiting for network data.
          next = reader.read()
          const ready = await Promise.race([next, PCM_READ_PENDING]).catch(() => PCM_READ_PENDING)
          if (ready !== PCM_READ_PENDING) continue
        }
        if (shouldContinue()) await flush()
      }
      if (shouldContinue()) await flush()
      return receivedPcm
    }

    const decoder = new TextDecoder()
    const records = new SseRecordBuffer()
    let done = false
    const consumeEvents = async (events: string[]): Promise<void> => {
      for (const event of events) {
        if (!shouldContinue()) return
        if (done) throw new Error('stream-after-done')
        if (event === '[DONE]') { done = true; continue }
        const pcm = pcmDeltaFromSse(event)
        if (pcm === null) continue
        const bytes = Uint8Array.from(atob(pcm), char => char.charCodeAt(0))
        parts.push(bytes)
        buffered += bytes.byteLength
        await flush()
      }
    }
    while (shouldContinue()) {
      const result = await reader.read()
      if (result.done) { completed = true; break }
      if (!shouldContinue()) break
      const chunk = decoder.decode(result.value, { stream: true })
      if (records.pendingLength + chunk.length > MAX_SSE_BUFFER_CHARS) throw new Error('stream-buffer-limit')
      await consumeEvents(records.append(chunk))
    }
    if (shouldContinue()) {
      await consumeEvents(records.append(decoder.decode()))
      await consumeEvents(records.finish())
      if (shouldContinue() && (!done || buffered)) throw new Error('stream-incomplete')
    }
    return receivedPcm
  } finally {
    signal.removeEventListener('abort', abort)
    if (!completed) cancelBody(reader)
    reader.releaseLock()
  }
}
export async function streamPcmAudio(text: string, signal: AbortSignal, consume: PcmChunkConsumer, selection?: TtsSelection): Promise<void> {
  if (signal.aborted) return
  const response = await fetch(hostRoute(TTS_STREAM_ROUTE), {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/octet-stream, text/event-stream', [TTS_DESKTOP_WRITE_HEADER]: '1' },
    body: JSON.stringify(speechRequestBody({ text, ...(selection ?? {}) })), signal,
  })
  if (signal.aborted) { cancelBody(response.body); return } if (!response.ok) { cancelBody(response.body); throw new Error(`stream-request-${response.status}`) }
  const receivedPcm = await drainPcmResponse(response, signal, consume); if (!signal.aborted && !receivedPcm) throw new Error('stream-audio-empty')
}
