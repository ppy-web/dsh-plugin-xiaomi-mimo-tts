import { TtsProviderError } from '../host/provider-error.js'
import { readWavLayout, type WavFile } from './wav-file.js'
import { decodePcmMono16 } from './wav-mono.js'

export const WAVEFORM_BARS = 64

// RMS per time slice preserves pauses. Compress the dynamic range so quiet
// syllables remain distinguishable without making a silent clip look active.
export function waveformLevels(samples: Int16Array | Float32Array): Uint8Array {
  if (!samples.length) return new Uint8Array(WAVEFORM_BARS)
  const levels = new Float64Array(WAVEFORM_BARS)
  let loudest = 0
  for (let bar = 0; bar < WAVEFORM_BARS; bar += 1) {
    const start = Math.floor(bar * samples.length / WAVEFORM_BARS)
    const size = Math.max(1, Math.floor((bar + 1) * samples.length / WAVEFORM_BARS) - start)
    // Bound main-thread work even for a long, highly compressed MP3.
    const count = Math.min(size, 8192)
    const offset = start + Math.floor((size - count) / 2)
    let energy = 0
    for (let i = offset; i < offset + count; i += 1) energy += samples[i]! ** 2
    const rms = Math.sqrt(energy / count)
    if (Number.isFinite(rms)) {
      levels[bar] = rms
      loudest = Math.max(loudest, rms)
    }
  }
  return Uint8Array.from(levels, value => loudest ? Math.round(255 * Math.sqrt(value / loudest)) : 0)
}

// Read short clips in one pass. For long recordings sample the centre of
// each time slice, with a fixed 512 KiB PCM budget even for studio exports.
const BYTES_PER_BAR = 8192

export async function readWavWaveform(file: WavFile): Promise<Uint8Array> {
  // A damaged file with thousands of empty chunks must not stall the preview queue.
  const layout = await readWavLayout(file, 256)
  const { dataChunks, totalDataBytes, channels, bytesPerSample } = layout
  const frameBytes = channels * bytesPerSample
  const frames = totalDataBytes / frameBytes
  const windowCount = totalDataBytes <= BYTES_PER_BAR * WAVEFORM_BARS ? 1 : WAVEFORM_BARS
  const windowFrames = windowCount === 1 ? frames : Math.floor(BYTES_PER_BAR / frameBytes)
  const windowBytes = windowFrames * frameBytes
  const pcm = new Uint8Array(windowCount * windowBytes)
  let chunkIndex = 0
  let chunkStart = 0
  for (let i = 0; i < windowCount; i += 1) {
    const start = Math.floor((i + 0.5) * frames / windowCount - windowFrames / 2) * frameBytes
    let written = 0
    while (written < windowBytes) {
      const chunk = dataChunks[chunkIndex]!
      const offset = start + written - chunkStart
      if (offset >= chunk.length) {
        chunkStart += chunk.length
        chunkIndex += 1
        continue
      }
      const count = Math.min(windowBytes - written, chunk.length - offset)
      const { bytesRead } = await file.read(pcm, i * windowBytes + written, count, chunk.offset + offset)
      if (!bytesRead) throw new TtsProviderError('invalid-audio-format', 'Truncated WAV samples.', 400)
      written += bytesRead
    }
  }
  return waveformLevels(decodePcmMono16(pcm, layout, true).samples)
}
