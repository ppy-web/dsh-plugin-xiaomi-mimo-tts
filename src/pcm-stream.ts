import { pcmDeltaFromSse } from './utils/pcm-delta.js'
import { TTS_DESKTOP_WRITE_HEADER, TTS_STREAM_ROUTE } from './constants.js'
import { hostRoute } from './client/host-route.js'
import { SseRecordBuffer } from './utils/sse-records.js'
import type { TtsSelection } from './types/providers.js'
import { speechRequestBody } from './client/engine-state.js'

export type PcmChunkConsumer = (pcmBase64: string) => void | Promise<void>

const MAX_SSE_BUFFER_CHARS = 8 * 1024 * 1024

function cancelBody(body: { cancel(reason?: unknown): Promise<unknown> } | null | undefined): void {
  if (!body) return
  try { void body.cancel().catch(() => {}) } catch { /* Ignore synchronous cancellation errors. */ }
}

/** Request one preset-model PCM16 stream and deliver each decoded SSE audio payload in order. */
export async function streamPcmAudio(text: string, signal: AbortSignal, consume: PcmChunkConsumer, selection?: TtsSelection): Promise<void> {
  if (signal.aborted) {
    return
  }
  const response = await fetch(hostRoute(TTS_STREAM_ROUTE), {
    method: 'POST',
    headers: { 'content-type': 'application/json', [TTS_DESKTOP_WRITE_HEADER]: '1' },
    body: JSON.stringify(speechRequestBody({ text, ...(selection ?? {}) })),
    signal,
  })
  if (signal.aborted) {
    cancelBody(response.body)
    return
  }
  if (!response.ok) {
    cancelBody(response.body)
    throw new Error(`stream-request-${response.status}`)
  }
  if (response.body === null) throw new Error('stream-response-empty')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const records = new SseRecordBuffer()
  let receivedPcm = false
  let completed = false
  const consumeEvents = async (events: string[]): Promise<void> => {
    for (const event of events) {
      if (signal.aborted) return
      const pcm = pcmDeltaFromSse(event)
      if (pcm === null) continue
      await consume(pcm)
      receivedPcm = true
    }
  }

  try {
    while (!signal.aborted) {
      const result = await reader.read()
      if (result.done) { completed = true; break }
      if (signal.aborted) break
      const chunk = decoder.decode(result.value, { stream: true })
      if (records.pendingLength + chunk.length > MAX_SSE_BUFFER_CHARS) throw new Error('stream-buffer-limit')
      await consumeEvents(records.append(chunk))
    }
    const trailing = decoder.decode()
    if (!signal.aborted) {
      if (records.pendingLength + trailing.length > MAX_SSE_BUFFER_CHARS) throw new Error('stream-buffer-limit')
      await consumeEvents(records.append(trailing))
      await consumeEvents(records.finish())
    }
  } finally {
    if (!completed) cancelBody(reader)
    reader.releaseLock()
  }

  if (!signal.aborted && !receivedPcm) throw new Error('stream-audio-empty')
}
