import { abortable } from './abortable.js'
import { TtsProviderError } from './provider-error.js'
import { Fifo } from '../utils/fifo.js'

/** Callback producers fail rather than allocate beyond the configured budget. */
export class PcmQueue implements AsyncIterable<Uint8Array> {
  private readonly chunks = new Fifo<Uint8Array>()
  private size = 0
  private done = false
  private failed = false
  private error: unknown
  private wake = Promise.withResolvers<void>()
  private space = Promise.withResolvers<void>()
  constructor(private readonly limit: number, private readonly signal: AbortSignal) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new TtsProviderError('stream-buffer-limit')
  }
  push(bytes: Uint8Array): void {
    this.signal.throwIfAborted()
    if (this.done) throw new TtsProviderError('stream-closed')
    if (this.size + bytes.length > this.limit) throw new TtsProviderError('stream-buffer-limit')
    if (!bytes.length) return
    this.chunks.push(Buffer.from(bytes)); this.size += bytes.length; this.wake.resolve()
  }
  end(error?: unknown): void {
    if (this.done) return
    this.done = true
    this.failed = arguments.length > 0
    this.error = error
    this.wake.resolve(); this.space.resolve()
  }
  async write(bytes: Uint8Array): Promise<void> {
    const alignPcm16 = this.limit >= 2 && bytes.length % 2 === 0
    for (let offset = 0; ;) {
      this.signal.throwIfAborted()
      if (this.done) throw new TtsProviderError('stream-closed')
      if (offset === bytes.length) return
      const available = this.limit - this.size
      const remaining = bytes.length - offset
      if (available <= 0 || (alignPcm16 && offset % 2 === 0 && available < 2 && remaining >= 2 && this.size > 0)) {
        await abortable(this.space.promise, this.signal)
        continue
      }
      let length = Math.min(remaining, available)
      if (alignPcm16 && offset % 2 === 0 && length < remaining && length >= 2 && length % 2 === 1) length -= 1
      if (length <= 0) throw new TtsProviderError('stream-buffer-limit')
      this.push(bytes.subarray(offset, offset + length)); offset += length
    }
  }
  async *[Symbol.asyncIterator](): AsyncGenerator<Uint8Array> {
    try {
      for (;;) {
        this.signal.throwIfAborted()
        if (this.failed) throw this.error
        const chunk = this.chunks.shift()
        if (chunk) { this.size -= chunk.length; this.space.resolve(); this.space = Promise.withResolvers<void>(); yield chunk; continue }
        if (this.done) return
        await abortable(this.wake.promise, this.signal)
        this.wake = Promise.withResolvers<void>()
      }
    } finally { this.done = true; this.chunks.clear(); this.size = 0; this.space.resolve() }
  }
}
