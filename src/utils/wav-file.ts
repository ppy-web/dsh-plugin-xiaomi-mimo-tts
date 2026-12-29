import { TtsProviderError } from '../host/provider-error.js'

// The same random-access reader works with a host file handle or slices of a local Blob.
export interface WavFile {
  stat(): Promise<{ size: number }>
  read(buffer: Uint8Array, offset: number, length: number, position: number): Promise<{ bytesRead: number }>
}

interface ParsedWavLayout {
  audioFormat: number
  channels: number
  sampleRate: number
  bytesPerSample: number
  dataChunks: Array<{ offset: number; length: number }>
  totalDataBytes: number
}

export async function readWavLayout(handle: WavFile, maxChunks = Infinity): Promise<ParsedWavLayout> {
  const fileSize = (await handle.stat()).size
  if (fileSize < 44) throw new TtsProviderError('invalid-audio-format', 'Truncated WAV file.', 400)
  const tag = (bytes: Uint8Array, start: number) => String.fromCharCode(...bytes.subarray(start, start + 4))
  const riff = new Uint8Array(12)
  await handle.read(riff, 0, 12, 0)
  if (tag(riff, 0) !== 'RIFF' || tag(riff, 8) !== 'WAVE') {
    throw new TtsProviderError('invalid-audio-format', 'Expected a RIFF WAVE file.', 400)
  }
  let audioFormat = 0
  let channels = 0
  let sampleRate = 0
  let bitsPerSample = 0
  const dataChunks: Array<{ offset: number; length: number }> = []
  let offset = 12
  const chunkHeader = new Uint8Array(8)
  const header = new DataView(chunkHeader.buffer)
  let chunks = 0
  while (offset + 8 <= fileSize) {
    if (++chunks > maxChunks) throw new TtsProviderError('invalid-audio-format', 'Too many WAV chunks.', 400)
    const { bytesRead } = await handle.read(chunkHeader, 0, 8, offset)
    if (bytesRead < 8) throw new TtsProviderError('invalid-audio-format', 'Truncated WAV header.', 400)
    const chunkId = tag(chunkHeader, 0)
    const chunkSize = header.getUint32(4, true)
    const bodyStart = offset + 8
    const bodyEnd = bodyStart + chunkSize
    if (bodyEnd > fileSize) throw new TtsProviderError('invalid-audio-format', 'Truncated WAV chunk.', 400)
    if (chunkId === 'fmt ') {
      if (chunkSize < 16) throw new TtsProviderError('invalid-audio-format', 'Truncated WAV fmt chunk.', 400)
      const fmtLen = Math.min(chunkSize, 40)
      const fmt = new DataView(new ArrayBuffer(fmtLen))
      const read = await handle.read(new Uint8Array(fmt.buffer), 0, fmtLen, bodyStart)
      if (read.bytesRead < fmtLen) throw new TtsProviderError('invalid-audio-format', 'Truncated WAV fmt chunk.', 400)
      const rawFormat = fmt.getUint16(0, true)
      channels = fmt.getUint16(2, true)
      sampleRate = fmt.getUint32(4, true)
      bitsPerSample = fmt.getUint16(14, true)
      audioFormat = rawFormat === 0xfffe && fmtLen >= 26 ? fmt.getUint16(24, true) : rawFormat
    } else if (chunkId === 'data' && chunkSize > 0) {
      dataChunks.push({ offset: bodyStart, length: chunkSize })
    }
    offset = bodyEnd + (chunkSize % 2)
  }
  const bytesPerSample = bitsPerSample / 8
  const totalDataBytes = dataChunks.reduce((sum, item) => sum + item.length, 0)
  const frameBytes = bytesPerSample * channels
  if (
    (audioFormat !== 1 && audioFormat !== 3)
    || channels < 1 || channels > 8
    || sampleRate < 4000 || sampleRate > 192000
    || ![1, 2, 3, 4].includes(bytesPerSample)
    || (audioFormat === 3 && bytesPerSample !== 4)
    || frameBytes <= 0
    || totalDataBytes <= 0
    || totalDataBytes % frameBytes !== 0
  ) {
    throw new TtsProviderError('invalid-audio-format', 'Unsupported WAV parameters.', 400)
  }
  return { audioFormat, channels, sampleRate, bytesPerSample, dataChunks, totalDataBytes }
}
