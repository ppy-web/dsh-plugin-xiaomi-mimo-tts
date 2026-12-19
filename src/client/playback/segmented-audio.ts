import { TTS_ROUTE } from '../shared.js'
import { requestCloudAudio } from './cloud-synthesis.js'
import { applyMediaVoiceRate } from './voice-rate.js'
import { speechRequestBody } from '../engine-state.js'
import type { TtsSelection } from '../../types/providers.js'
type SegmentAudioResult = { ok: true; blob: Blob } | { ok: false; error: unknown }
export async function prefetchSegmentAudio(text: string, signal: AbortSignal, selection?: TtsSelection): Promise<SegmentAudioResult> {
  try {
    const body = speechRequestBody({ ...selection, text, format: 'wav' })
    return { ok: true, blob: await requestCloudAudio(TTS_ROUTE, body, signal, response => response.blob()) }
  } catch (error) { return { ok: false, error } }
}
interface SegmentPlaybackOptions {
  signal: AbortSignal; volume: number; voiceRate: number; automatic: boolean; onCreated: (audio: HTMLAudioElement) => void; onReleased: (audio: HTMLAudioElement) => void
  onStarted: (audio: HTMLAudioElement) => void
}
export function playSegmentAudio(blob: Blob, options: SegmentPlaybackOptions): Promise<void> {
  const url = URL.createObjectURL(blob); let audio: HTMLAudioElement
  try { audio = new Audio(url); audio.volume = options.volume; applyMediaVoiceRate(audio, options.voiceRate) } catch (error) { URL.revokeObjectURL(url); return Promise.reject(error) }
  options.onCreated(audio)
  return new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: unknown): void => {
      if (settled) return; settled = true; audio.removeEventListener('ended', ended); audio.removeEventListener('error', failed); options.signal.removeEventListener('abort', aborted)
      audio.pause(); audio.removeAttribute('src'); audio.load(); URL.revokeObjectURL(url); options.onReleased(audio); if (error === undefined) resolve(); else reject(error)
    }
    const ended = (): void => finish(); const failed = (): void => finish(new Error('segment-play-failed'))
    const aborted = (): void => finish(options.signal.reason ?? new DOMException('Playback cancelled', 'AbortError')); audio.addEventListener('ended', ended)
    audio.addEventListener('error', failed); options.signal.addEventListener('abort', aborted, { once: true }); if (options.signal.aborted) { aborted(); return }
    void audio.play().then(() => { if (!settled && !options.signal.aborted) options.onStarted(audio) }).catch(() => finish(new Error(options.automatic ? 'autoplay-blocked' : 'play-failed')))
  })
}
