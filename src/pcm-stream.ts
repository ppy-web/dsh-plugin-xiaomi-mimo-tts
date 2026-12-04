import { pcmDeltaFromSse } from './utils/pcm-delta.js'
import { TTS_DESKTOP_WRITE_HEADER, TTS_STREAM_ROUTE } from './constants.js'
import { hostRoute } from './client/host-route.js'
import { SseRecordBuffer } from './utils/sse-records.js'
import type { TtsSelection } from './types/providers.js'
import { speechRequestBody } from './client/engine-state.js'

export type PcmChunkConsumer = (pcmBase64: string) => void | Promise<void>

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
    return
  }
  if (!response.ok) throw new Error(`stream-request-${response.status}`)
  if (response.body === null) throw new Error('stream-response-empty')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const records = new SseRecordBuffer()
  let receivedPcm = false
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
      if (result.done || signal.aborted) break
      await consumeEvents(records.append(decoder.decode(result.value, { stream: true })))
    }
    const trailing = decoder.decode()
    if (!signal.aborted) {
      await consumeEvents(records.append(trailing))
      await consumeEvents(records.finish())
    }
  } finally {
    reader.releaseLock()
  }

  if (!signal.aborted && !receivedPcm) throw new Error('stream-audio-empty')
}
