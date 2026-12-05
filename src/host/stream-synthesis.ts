import type { ResolvedTtsSettings } from '../shared.js'
import { SseRecordBuffer } from '../utils/sse-records.js'
import { streamXiaomi } from './xiaomi.js'
import { streamFish } from './fish.js'
import { streamBreeze, evenPcmChunks } from './breeze.js'
import { synthesizeDoubao } from './doubao.js'
import { PcmQueue } from './pcm-queue.js'
import { cancelResponseBody } from './http.js'
import type { SynthesisRuntime } from './complete-synthesis.js'
import { TtsProviderError } from './provider-error.js'

/** Host integrations use upstream transports directly, without a local HTTP round-trip. */
export async function streamSynthesis(settings: ResolvedTtsSettings, text: string, signal: AbortSignal,
  consume: (bytes: Uint8Array) => void | Promise<void>, runtime: SynthesisRuntime): Promise<void> {
  if (settings.provider === 'doubao') {
    const controller = new AbortController(), combined = AbortSignal.any([signal, controller.signal])
    const queue = new PcmQueue(settings.maxPausedPcmBytes, combined)
    const task = synthesizeDoubao(text, { settings, signal: combined, format: 'pcm',
      ...(runtime.connectDoubao ? { connect: runtime.connectDoubao } : {}), onAudio: bytes => queue.push(bytes) })
    void task.then(() => queue.end(), error => queue.end(error))
    try { for await (const chunk of queue) await consume(chunk); await task }
    finally { controller.abort(); await task.catch(() => {}) }
    return
  }
  if (settings.provider === 'fish' || settings.provider === 'breeze') {
    const response = settings.provider === 'fish'
      ? await streamFish(settings, text, signal)
      : await streamBreeze(settings, text, signal)
    for await (const chunk of evenPcmChunks(response.body!)) await consume(chunk)
    return
  }
  const response = await streamXiaomi(settings, text, signal)
  if (!response.body) throw new TtsProviderError('stream-response-empty')
  await consumeXiaomiSse(response.body, settings.maxPausedPcmBytes, consume, signal)
}

/** Decode one Xiaomi SSE response and release its reader on all paths. */
export async function consumeXiaomiSse(body: { getReader(): {
  read(): Promise<{ done?: boolean; value?: Uint8Array }>
  cancel(reason?: unknown): Promise<unknown>
  releaseLock(): void
} }, maxPcmBytes: number, consume: (bytes: Uint8Array) => void | Promise<void>, signal?: AbortSignal): Promise<void> {
  const reader = body.getReader(), decoder = new TextDecoder()
  const buffer = new SseRecordBuffer()
  let ended = false, received = false
  const records = async (events: string[]) => {
    for (const event of events) {
      signal?.throwIfAborted()
      if (event === '[DONE]') { ended = true; continue }
      if (ended) throw new TtsProviderError('invalid-stream-response')
      let value: { error?: unknown; choices?: { delta?: { audio?: { data?: unknown } } }[] }
      try { value = JSON.parse(event) as { error?: unknown; choices?: { delta?: { audio?: { data?: unknown } } }[] } }
      catch { throw new TtsProviderError('invalid-stream-response') }
      if (value.error) throw new TtsProviderError('tts-upstream-error')
      const audio = value.choices?.[0]?.delta?.audio?.data
      if (typeof audio !== 'string' || !audio) continue
      const bytes = Buffer.from(audio, 'base64')
      if (bytes.toString('base64') !== audio) throw new TtsProviderError('invalid-audio-format')
      received = true; await consume(bytes)
    }
  }
  try {
    if (!Number.isSafeInteger(maxPcmBytes) || maxPcmBytes <= 0) throw new TtsProviderError('stream-buffer-limit')
    for (;;) {
      const item = await reader.read()
      if (item.done) break
      const chunk = decoder.decode(item.value, { stream: true })
      if (buffer.pendingLength + chunk.length > maxPcmBytes * 2) throw new TtsProviderError('stream-buffer-limit')
      await records(buffer.append(chunk))
    }
    await records(buffer.append(decoder.decode()))
    await records(buffer.finish())
    if (!received || !ended) throw new TtsProviderError('stream-incomplete')
  } finally { cancelResponseBody(reader); reader.releaseLock() }
}
