import { TtsProviderError } from '../host/provider-error.js'

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1
export interface DecodedWavMono { sampleRate: number; samples: Int16Array }

export function clampInt16(value: number): number { if (value >= 32767) return 32767; if (value <= -32768) return -32768; return Math.round(value) }
export function inspectWav(buffer: Uint8Array) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  const tag = (offset: number): string => String.fromCharCode(...buffer.subarray(offset, offset + 4))
  if (buffer.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') {
    throw new TtsProviderError('invalid-audio-format', 'Expected a RIFF WAVE buffer.')
  }
  if (view.getUint32(4, true) + 8 > buffer.length) throw new TtsProviderError('invalid-audio-format', 'Truncated WAV file.'); let audioFormat = 0; let channels = 0; let sampleRate = 0
  let bitsPerSample = 0; const dataChunks: Uint8Array[] = []; let offset = 12
  while (offset + 8 <= buffer.byteLength) {
    const chunkId = tag(offset); const chunkSize = view.getUint32(offset + 4, true); const bodyStart = offset + 8; const bodyEnd = bodyStart + chunkSize
    if (bodyEnd > buffer.length) throw new TtsProviderError('invalid-audio-format', 'Truncated WAV chunk.')
    if (chunkId === 'fmt ') {
      if (bodyEnd - bodyStart < 16) throw new TtsProviderError('invalid-audio-format', 'Truncated WAV fmt chunk.'); const rawFormat = view.getUint16(bodyStart, true)
      channels = view.getUint16(bodyStart + 2, true); sampleRate = view.getUint32(bodyStart + 4, true); bitsPerSample = view.getUint16(bodyStart + 14, true)
      if (rawFormat === 0xfffe && bodyEnd - bodyStart >= 40) { audioFormat = view.getUint16(bodyStart + 24, true) } else { audioFormat = rawFormat }
    } else if (chunkId === 'data') { if (bodyEnd > bodyStart) dataChunks.push(buffer.subarray(bodyStart, bodyEnd)) }
    offset = bodyStart + chunkSize + (chunkSize % 2)
  }
  if ((audioFormat !== 1 && audioFormat !== 3) || channels < 1 || channels > 8 || sampleRate < 4000 || sampleRate > 192000) {
    throw new TtsProviderError('invalid-audio-format', 'Unsupported WAV encoding parameters.')
  }
  const bytesPerSample = bitsPerSample / 8
  if (![1, 2, 3, 4].includes(bytesPerSample) || (audioFormat === 3 && bytesPerSample !== 4)) { throw new TtsProviderError('invalid-audio-format', 'Unsupported WAV bit depth.') }
  const size = dataChunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const frameBytes = bytesPerSample * channels
  if (size % frameBytes !== 0) throw new TtsProviderError('invalid-audio-format', 'Incomplete WAV samples.'); const frameCount = size / frameBytes
  if (frameCount <= 0) throw new TtsProviderError('invalid-audio-format', 'WAV data chunk is empty.')
  return { sampleRate, audioFormat, channels, bytesPerSample, frameBytes, frameCount, dataChunks }
}

export function decodeWavMono16(buffer: Uint8Array, borrowSamples = false): DecodedWavMono {
  const format = inspectWav(buffer)
  const { frameBytes, frameCount, dataChunks } = format
  const rawData = dataChunks.length === 1 ? dataChunks[0]! : new Uint8Array(frameBytes * frameCount)
  if (dataChunks.length > 1) {
    let position = 0
    for (const chunk of dataChunks) { rawData.set(chunk, position); position += chunk.byteLength }
  }
  return decodePcmMono16(rawData, format, borrowSamples)
}

export function decodePcmMono16(rawData: Uint8Array,
  { sampleRate, audioFormat, channels, bytesPerSample }: Pick<ReturnType<typeof inspectWav>, 'sampleRate' | 'audioFormat' | 'channels' | 'bytesPerSample'>,
  borrowSamples = false): DecodedWavMono {
  const frameBytes = channels * bytesPerSample
  const frameCount = rawData.byteLength / frameBytes
  const view = new DataView(rawData.buffer, rawData.byteOffset, rawData.byteLength)
  if (IS_LITTLE_ENDIAN && audioFormat === 1 && channels === 1 && bytesPerSample === 2) {
    if (borrowSamples && rawData.byteOffset % 2 === 0) {
      return { sampleRate, samples: new Int16Array(rawData.buffer, rawData.byteOffset, frameCount) }
    }
    const samples = new Int16Array(frameCount)
    new Uint8Array(samples.buffer).set(rawData)
    return { sampleRate, samples }
  }
  const samples = new Int16Array(frameCount)
  for (let frame = 0; frame < frameCount; frame += 1) {
    let sum = 0; const base = frame * frameBytes
    for (let ch = 0; ch < channels; ch += 1) {
      const pos = base + ch * bytesPerSample; let sample = 0
      if (audioFormat === 3) { sample = view.getFloat32(pos, true) * 32767 } else if (bytesPerSample === 1) { sample = (rawData[pos]! - 128) * 256 } else if (bytesPerSample === 2) { sample = view.getInt16(pos, true) } else if (bytesPerSample === 3) {
        const b0 = rawData[pos]!; const b1 = rawData[pos + 1]!; const b2 = rawData[pos + 2]!; const int24 = (b0 | (b1 << 8) | (b2 << 16)) << 8 >> 8; sample = int24 / 256
      } else { sample = view.getInt32(pos, true) / 65536 }
      sum += sample
    }
    samples[frame] = clampInt16(sum / channels)
  }
  return { sampleRate, samples }
}
export function resamplePcm16(samples: Int16Array, fromRate: number, toRate: number): Int16Array {
  if (fromRate === toRate || samples.length === 0) return samples; const targetLength = Math.max(1, Math.round(samples.length * toRate / fromRate)); const out = new Int16Array(targetLength)
  const ratio = fromRate / toRate; const last = samples.length - 1
  for (let i = 0; i < targetLength; i += 1) {
    const srcPos = i * ratio; const left = Math.min(last, Math.floor(srcPos)); const right = Math.min(last, left + 1); const frac = srcPos - left
    out[i] = clampInt16(samples[left]! * (1 - frac) + samples[right]! * frac)
  }
  return out
}
