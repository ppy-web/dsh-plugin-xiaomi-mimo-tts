import { abortable } from './abortable.js'
import { TtsProviderError } from './provider-error.js'

const riff = Buffer.from('RIFF')

export function pcmConsumer(
  signal: AbortSignal, maxBytes: () => number, maxDurationMs: number | undefined,
  consume: (bytes: Uint8Array) => void | Promise<void>, rejectWav = false,
) {
  if (maxDurationMs !== undefined && (!Number.isFinite(maxDurationMs) || maxDurationMs <= 0)) throw new TtsProviderError('invalid-duration-limit', undefined, 400)
  let size = 0
  let pending: Uint8Array = new Uint8Array()
  const forward = async (bytes: Uint8Array): Promise<void> => {
    signal.throwIfAborted()
    await abortable(Promise.resolve(consume(bytes)), signal)
  }
  return {
    async write(chunk: Uint8Array): Promise<void> {
      if (!(chunk instanceof Uint8Array)) throw new TtsProviderError('invalid-audio-format')
      size += chunk.byteLength
      if (size > maxBytes()) throw new TtsProviderError('audio-too-large', undefined, 413)
      if (maxDurationMs && size / 48 > maxDurationMs) throw new TtsProviderError('speech-too-long', undefined, 413)
      if (!chunk.byteLength) return
      const bytes = pending.length ? Buffer.concat([pending, chunk]) : chunk
      if (rejectWav) {
        const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(12, bytes.byteLength))
        if (head.subarray(0, 4).equals(riff.subarray(0, head.length))) {
          if (head.length < 12) { pending = Buffer.from(head); return }
          if (head.toString('ascii', 8, 12) === 'WAVE') throw new TtsProviderError('invalid-audio-format')
        }
        rejectWav = false
      }
      const end = bytes.length - bytes.length % 2
      pending = end === bytes.length ? new Uint8Array() : Uint8Array.of(bytes[end]!)
      if (end) await forward(bytes.subarray(0, end))
    },
    async finish(): Promise<void> {
      signal.throwIfAborted()
      if (!size || size % 2) throw new TtsProviderError('invalid-audio-format')
      if (pending.length) await forward(pending)
    },
  }
}
