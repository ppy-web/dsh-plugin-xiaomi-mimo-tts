import { pcmDeltaFromSse } from './utils/pcm-delta.js'
import { TTS_DESKTOP_WRITE_HEADER, TTS_STREAM_ROUTE } from './constants.js'
import { hostRoute } from './client/host-route.js'
import { SseRecordBuffer } from './utils/sse-records.js'
import type { TtsSelection } from './types/providers.js'
import { speechRequestBody } from './client/engine-state.js'
export type PcmChunkConsumer = (pcmBase64: string) => void | Promise<void>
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
function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'); let binary = ''; const chunk = 0x8000
  for (let i = 0; i < bytes.byteLength; i += chunk) { binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.byteLength))) } return btoa(binary)
}
export async function drainPcmResponse(
  response: Response,
  signal: AbortSignal,
  consume: PcmChunkConsumer,
  shouldContinue: () => boolean = () => !signal.aborted,
): Promise<boolean> {
  if (response.body === null) throw new Error('stream-response-empty'); const reader = response.body.getReader()
  const isBinary = response.headers?.get?.('content-type')?.toLowerCase().startsWith('application/octet-stream') === true; let receivedPcm = false; let completed = false
  if (isBinary) {
    let parts: Uint8Array[] = []
    let buffered = 0
    const flush = async (): Promise<void> => {
      if (buffered < 2) return
      const merged = concatBytes(parts, buffered)
      const aligned = merged.byteLength - (merged.byteLength & 1)
      parts = aligned < merged.byteLength ? [merged.slice(aligned)] : []
      buffered = parts.length
      await consume(bytesToBase64(merged.subarray(0, aligned)))
      receivedPcm = true
    }
    try {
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
    } finally { if (!completed) cancelBody(reader); reader.releaseLock() }
    return receivedPcm
  }
  const decoder = new TextDecoder(); const records = new SseRecordBuffer()
  const consumeEvents = async (events: string[]): Promise<void> => {
    for (const event of events) { if (!shouldContinue()) return; const pcm = pcmDeltaFromSse(event); if (pcm === null) continue; await consume(pcm); receivedPcm = true }
  }
  try {
    while (shouldContinue()) {
      const result = await reader.read(); if (result.done) { completed = true; break } if (!shouldContinue()) break; const chunk = decoder.decode(result.value, { stream: true })
      if (records.pendingLength + chunk.length > MAX_SSE_BUFFER_CHARS) throw new Error('stream-buffer-limit'); await consumeEvents(records.append(chunk))
    }
    const trailing = decoder.decode()
    if (shouldContinue()) {
      if (records.pendingLength + trailing.length > MAX_SSE_BUFFER_CHARS) throw new Error('stream-buffer-limit'); await consumeEvents(records.append(trailing))
      await consumeEvents(records.finish())
    }
  } finally { if (!completed) cancelBody(reader); reader.releaseLock() }
  return receivedPcm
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
