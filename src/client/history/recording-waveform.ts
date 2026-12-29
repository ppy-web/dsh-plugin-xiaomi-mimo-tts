import { ARCHIVE_MAX_ENTRIES } from '../../constants.js'
import { WAVEFORM_BARS, readWavWaveform, waveformLevels } from '../../utils/audio-waveform.js'
import type { AudioHistoryEntry } from './audio-history.js'

const MAX_DECODE_BYTES = 2 * 1024 * 1024
const paths = new Map<string, string>()
const localPaths = new WeakMap<Blob, string>()
let decoder: OfflineAudioContext | undefined
let queue = Promise.resolve()

export type WaveformSource = string | Blob
type Recording = Pick<AudioHistoryEntry, 'audioUrl' | 'blob' | 'format' | 'bytes'>

export function waveformSource(recording: Recording): WaveformSource | undefined {
  const { audioUrl, blob, format, bytes } = recording
  if (format === 'mp3') return (blob?.size ?? bytes) <= MAX_DECODE_BYTES ? audioUrl || blob : undefined
  if (!audioUrl) return blob
  return audioUrl + (audioUrl.includes('?') ? '&' : '?') + 'waveform=1'
}

function wavePath(levels: Uint8Array): string {
  let path = ''
  for (let i = 0; i < levels.length; i += 1) {
    const height = 1 + Math.round(13 * levels[i]! / 255)
    path += `M${i * 3 + 1} ${16 - height}v${height * 2}`
  }
  return path
}

export const emptyWavePath = wavePath(new Uint8Array(WAVEFORM_BARS))

async function loadLevels(source: WaveformSource, signal: AbortSignal): Promise<Uint8Array> {
  let data: ArrayBuffer
  if (typeof source === 'string') {
    const response = await fetch(source, { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]), priority: 'low' })
    const compact = response.headers.get('content-type') === 'application/octet-stream'
    const size = Number(response.headers.get('content-length'))
    if (!response.ok || !Number.isSafeInteger(size) || (compact ? size !== WAVEFORM_BARS : size <= 0 || size > MAX_DECODE_BYTES)) {
      await response.body?.cancel()
      throw new Error('waveform-unavailable')
    }
    data = await response.arrayBuffer()
    if (data.byteLength !== size) throw new Error('waveform-size-mismatch')
    if (compact) return new Uint8Array(data)
  } else if (source.type.includes('wav') || source.size > MAX_DECODE_BYTES) {
    return readWavWaveform({
      stat: async () => ({ size: source.size }),
      async read(buffer, offset, length, position) {
        signal.throwIfAborted()
        const part = await source.slice(position, position + length).arrayBuffer()
        buffer.set(new Uint8Array(part), offset)
        return { bytesRead: part.byteLength }
      },
    })
  } else {
    data = await source.arrayBuffer()
  }
  signal.throwIfAborted()
  // Decode compressed clips without opening an audio output.
  decoder ??= new OfflineAudioContext(1, 1, 8000)
  const audio = await decoder.decodeAudioData(data)
  signal.throwIfAborted()
  return waveformLevels(audio.getChannelData(0))
}

export function cachedWavePath(source: WaveformSource): string | undefined {
  return typeof source === 'string' ? paths.get(source) : localPaths.get(source)
}

// Serialize work across both lists and recheck the cache after waiting. A second
// request for the same clip then reuses its SVG path without retaining audio.
export function loadWavePath(source: WaveformSource, signal: AbortSignal): Promise<string> {
  const result = queue.then(async () => {
    signal.throwIfAborted()
    const cached = cachedWavePath(source)
    if (cached) return cached
    const path = wavePath(await loadLevels(source, signal))
    if (typeof source === 'string') {
      if (paths.size >= ARCHIVE_MAX_ENTRIES) paths.delete(paths.keys().next().value!)
      paths.set(source, path)
    } else localPaths.set(source, path)
    return path
  })
  queue = result.then(() => {}, () => {})
  return result
}
