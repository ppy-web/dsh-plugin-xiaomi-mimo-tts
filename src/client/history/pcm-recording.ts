import { ARCHIVE_STREAM_MAX_PCM_BYTES } from '../../constants.js'
import type { AudioHistory, AudioHistoryInput } from './audio-history.js'

export class PcmRecording {
  private chunks: Uint8Array<ArrayBuffer>[] = []
  private bytes = 0
  private overflow = false
  private readonly maxBytes: number

  constructor(maxBytes = ARCHIVE_STREAM_MAX_PCM_BYTES) {
    this.maxBytes = maxBytes
  }

  hasAudio(): boolean {
    return !this.overflow && this.bytes > 0
  }

  isOverflow(): boolean {
    return this.overflow
  }

  byteLength(): number {
    return this.bytes
  }

  appendBytes(bytes: Uint8Array): void {
    if (this.overflow || bytes.length === 0) return
    this.bytes += bytes.length
    if (this.bytes > this.maxBytes) {
      this.overflow = true
      this.chunks = []
      return
    }
    this.chunks.push(Uint8Array.from(bytes))
  }

  toWav(): Blob | null {
    if (this.overflow || this.bytes === 0 || this.bytes % 2 !== 0) return null
    const header = new ArrayBuffer(44)
    const view = new DataView(header)
    const label = (offset: number, value: string): void => {
      for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index))
    }
    label(0, 'RIFF')
    view.setUint32(4, 36 + this.bytes, true)
    label(8, 'WAVE')
    label(12, 'fmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, 24000, true)
    view.setUint32(28, 48000, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    label(36, 'data')
    view.setUint32(40, this.bytes, true)
    return new Blob([header, ...this.chunks], { type: 'audio/wav' })
  }

  save(history: AudioHistory | undefined, input: Omit<AudioHistoryInput, 'blob' | 'format'>): void {
    const overflowed = this.overflow
    const blob = this.toWav()
    this.chunks = []
    this.bytes = 0
    this.overflow = false
    if (overflowed) {
      void history?.reportSkipped()
      if (input.replyId !== undefined || (input.sessionId !== undefined && input.messageId !== undefined)) {
        void history?.add({ ...input, status: 'partial', format: 'wav' })
      }
      return
    }
    if (blob !== null) {
      void history?.add({ ...input, blob, format: 'wav' })
    }
  }
}
