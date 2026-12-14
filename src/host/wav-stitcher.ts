import { endianness } from 'node:os'
import { TtsProviderError } from './provider-error.js'
const IS_LITTLE_ENDIAN = endianness() === 'LE'
import { clampInt16, decodeWavMono16, resamplePcm16, type DecodedWavMono } from '../utils/wav-mono.js'
export { decodeWavMono16, resamplePcm16, type DecodedWavMono }
export interface WavStitchSegmentInput { wav: Buffer; decoded?: DecodedWavMono; pauseAfterMs: number; speed?: number }
export interface WavStitchTimelineEntry { startMs: number; endMs: number; speechDurationMs: number }
export interface WavStitchResult { wav: Buffer; sampleRate: number; durationMs: number; timeline: WavStitchTimelineEntry[] }
export function stretchPcm16(samples: Int16Array, sampleRate: number, speed: number): Int16Array {
  const rate = Math.min(2, Math.max(0.5, speed)); if (!Number.isFinite(rate) || Math.abs(rate - 1) < 0.02) return samples; const windowSize = Math.max(64, Math.round(sampleRate * 0.02) & ~1)
  const halfWindow = windowSize >> 1; const searchRadius = Math.max(16, Math.round(sampleRate * 0.006)); if (samples.length < windowSize * 2) return samples
  const outLength = Math.max(windowSize, Math.round(samples.length / rate)); const acc = new Float32Array(outLength + windowSize); const norm = new Float32Array(outLength + windowSize)
  const hann = new Float32Array(windowSize); for (let i = 0; i < windowSize; i += 1) { hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (windowSize - 1))) } let outPos = 0
  let expectedInPos = 0; let actualInPos = 0
  while (outPos + windowSize <= acc.length && expectedInPos < samples.length - halfWindow) {
    let bestOffset = Math.min(Math.max(0, Math.round(expectedInPos)), samples.length - windowSize)
    if (outPos > 0) {
      const naturalNext = actualInPos + halfWindow
      if (naturalNext + halfWindow <= samples.length) {
        const minCandidate = Math.max(0, Math.round(expectedInPos) - searchRadius); const maxCandidate = Math.min(samples.length - windowSize, Math.round(expectedInPos) + searchRadius)
        let bestScore = -Infinity; const step = Math.max(1, Math.floor(halfWindow / 32))
        for (let candidate = minCandidate; candidate <= maxCandidate; candidate += 2) {
          let corr = 0; for (let k = 0; k < halfWindow; k += step) { corr += samples[naturalNext + k]! * samples[candidate + k]! }
          if (corr > bestScore) { bestScore = corr; bestOffset = candidate }
        }
      }
    }
    for (let i = 0; i < windowSize; i += 1) { const w = hann[i]!; acc[outPos + i]! += samples[bestOffset + i]! * w; norm[outPos + i]! += w } actualInPos = bestOffset; outPos += halfWindow
    expectedInPos += halfWindow * rate
  }
  const out = new Int16Array(outLength); for (let i = 0; i < outLength; i += 1) { const weight = norm[i]!; out[i] = weight > 1e-4 ? clampInt16(acc[i]! / weight) : 0 } return out
}
export function wavHeader(dataBytes: number, sampleRate: number): Buffer {
  const buffer = Buffer.allocUnsafe(44)
  buffer.write('RIFF', 0, 'ascii'); buffer.writeUInt32LE(36 + dataBytes, 4)
  buffer.write('WAVE', 8, 'ascii'); buffer.write('fmt ', 12, 'ascii'); buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(sampleRate, 24); buffer.writeUInt32LE(sampleRate * 2, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34); buffer.write('data', 36, 'ascii')
  buffer.writeUInt32LE(dataBytes, 40)
  return buffer
}
export function pcmBytes(samples: Int16Array): Buffer {
  const bytes = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)
  return IS_LITTLE_ENDIAN ? bytes : Buffer.from(bytes).swap16()
}
export function encodeWavMono16(samples: Int16Array, sampleRate: number): Buffer {
  return Buffer.concat([wavHeader(samples.byteLength, sampleRate), pcmBytes(samples)])
}
export function prepareSegment(decoded: DecodedWavMono, targetRate: number, pauseAfterMs: number, speed?: number) {
  const resampled = resamplePcm16(decoded.samples, decoded.sampleRate, targetRate)
  return {
    samples: speed === undefined ? resampled : stretchPcm16(resampled, targetRate, speed),
    pauseSamples: Math.max(0, Math.round(targetRate * Math.round(pauseAfterMs) / 1000)),
  }
}

export function timelineEntry(cursor: number, length: number, pause: number, rate: number): WavStitchTimelineEntry {
  const ms = (position: number) => Math.round(position / rate * 1000)
  return { startMs: ms(cursor), endMs: ms(cursor + length + pause), speechDurationMs: ms(cursor + length) - ms(cursor) }
}
export function stitchWavSegments(segments: readonly WavStitchSegmentInput[]): WavStitchResult {
  if (segments.length === 0) throw new TtsProviderError('text-required', 'At least one audio segment is required.', 400)
  const decoded = segments.map(segment => ({ ...(segment.decoded ?? decodeWavMono16(segment.wav)), pauseAfterMs: Math.max(0, Math.round(segment.pauseAfterMs)), speed: segment.speed }))
  const targetRate = Math.min(48000, Math.max(16000, ...decoded.map(item => item.sampleRate)))
  const prepared = decoded.map(item => prepareSegment(item, targetRate, item.pauseAfterMs, item.speed))
  const totalSamples = prepared.reduce((sum, item) => sum + item.samples.length + item.pauseSamples, 0); const merged = new Int16Array(Math.max(1, totalSamples))
  const timeline: WavStitchTimelineEntry[] = []; let cursor = 0
  for (const item of prepared) {
    timeline.push(timelineEntry(cursor, item.samples.length, item.pauseSamples, targetRate))
    merged.set(item.samples, cursor)
    cursor += item.samples.length + item.pauseSamples
  }
  return { wav: encodeWavMono16(merged, targetRate), sampleRate: targetRate, durationMs: Math.round((cursor / targetRate) * 1000), timeline }
}
