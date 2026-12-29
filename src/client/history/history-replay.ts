import type { AudioHistory, AudioHistoryEntry } from './audio-history.js'
import { MusicAudioFocus } from '../playback/music-audio-focus.js'
import { applyMediaVoiceRate } from '../playback/voice-rate.js'

export interface HistoryReplayView {
  entryId: string | null
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error'
  currentTime: number
  duration: number
  error: 'blocked' | 'decode' | 'failed' | null
}

const idle = (): HistoryReplayView => ({ entryId: null, status: 'idle', currentTime: 0, duration: 0, error: null })

type ReplayEntry = Pick<AudioHistoryEntry, 'id' | 'audioUrl' | 'blob' | 'voiceRateApplied' | 'durationMs'>

export function isReplayPlaying(view: HistoryReplayView | null, id: string): boolean {
  return view?.entryId === id && (view.status === 'loading' || view.status === 'playing')
}

export class HistoryReplay {
  private view = idle()
  private listeners = new Set<() => void>()
  private media: HTMLAudioElement | null = null
  private pendingPosition: number | null = null
  private objectUrl: string | null = null
  private cleanup: (() => void) | null = null
  private epoch = 0
  private attempt = 0
  private volume = 1
  private voiceRate = 1
  private voiceRateApplied = false
  private disposed = false
  private offStop: (() => void) | null = null
  private offHistory: (() => void) | null = null
  private readonly musicFocus = new MusicAudioFocus()

  constructor(private readonly history: AudioHistory | null, private beforePlayback: () => boolean | void) {}

  activate(): void {
    if (this.offStop !== null) return
    this.disposed = false
    const history = this.history
    if (!history) return
    this.offStop = history.onStopReplay(() => this.pause())
    this.offHistory = history.subscribe(() => {
      if (this.view.entryId !== null && !history.getSnapshot().entries.some(entry => entry.id === this.view.entryId)) this.stop()
    })
  }

  deactivate(): void {
    this.offStop?.()
    this.offHistory?.()
    this.offStop = null
    this.offHistory = null
    this.stop()
  }

  getSnapshot = (): HistoryReplayView => this.view

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  configure(volume: number, voiceRate: number, beforePlayback: () => boolean | void): void {
    this.volume = volume
    this.voiceRate = voiceRate
    this.beforePlayback = beforePlayback
    if (this.media !== null) {
      this.media.volume = volume
      applyMediaVoiceRate(this.media, this.voiceRateApplied ? 1 : voiceRate)
    }
  }

  toggle = async (entry: ReplayEntry): Promise<void> => {
    if (isReplayPlaying(this.view, entry.id)) this.pause()
    else await this.play(entry)
  }

  playAt = async (entry: ReplayEntry, position: number): Promise<void> => {
    if (!Number.isFinite(position)) return
    const fraction = Math.max(0, Math.min(1, position))
    if (isReplayPlaying(this.view, entry.id)) this.seekToPosition(fraction)
    else await this.play(entry, fraction)
  }

  async play(entry: ReplayEntry, position?: number): Promise<void> {
    if (this.disposed) return
    if (this.beforePlayback() === false) return
    if (this.view.entryId !== entry.id || this.media === null || this.view.status === 'error') {
      this.release()
      const epoch = this.epoch
      try {
        let src: string
        if (entry.audioUrl) {
          src = entry.audioUrl
        } else if (entry.blob && entry.blob.size > 0) {
          this.objectUrl = URL.createObjectURL(entry.blob)
          src = this.objectUrl
        } else {
          throw new Error('archive-audio-unavailable')
        }
        const media = new Audio(src)
        this.media = media
        this.voiceRateApplied = entry.voiceRateApplied === true
        media.preload = 'metadata'
        media.volume = this.volume
        applyMediaVoiceRate(media, this.voiceRateApplied ? 1 : this.voiceRate)
        const valid = (): boolean => !this.disposed && this.media === media && this.epoch === epoch
        const fallbackDuration = entry.durationMs !== undefined && entry.durationMs > 0 ? entry.durationMs / 1000 : 0
        const timing = (): void => {
          if (valid()) {
            const duration = Number.isFinite(media.duration) && media.duration > 0 ? media.duration : fallbackDuration
            if (this.pendingPosition !== null && duration > 0) {
              media.currentTime = this.pendingPosition * duration
              this.pendingPosition = null
            }
            this.publish({ ...this.view, currentTime: Number.isFinite(media.currentTime) ? media.currentTime : 0, duration })
          }
        }
        const ended = (): void => {
          if (!valid()) return
          this.attempt += 1
          this.musicFocus.release()
          this.publish({ ...this.view, status: 'ended', currentTime: this.view.duration })
        }
        const error = (): void => {
          if (!valid()) return
          this.attempt += 1
          this.musicFocus.release()
          this.publish({ ...this.view, status: 'error', error: media.error?.code === 3 || media.error?.code === 4 ? 'decode' : 'failed' })
        }
        for (const event of ['loadedmetadata', 'durationchange', 'timeupdate']) media.addEventListener(event, timing)
        media.addEventListener('ended', ended)
        media.addEventListener('error', error)
        this.cleanup = () => {
          for (const event of ['loadedmetadata', 'durationchange', 'timeupdate']) media.removeEventListener(event, timing)
          media.removeEventListener('ended', ended)
          media.removeEventListener('error', error)
        }
        this.publish({ ...idle(), entryId: entry.id, duration: fallbackDuration })
      } catch {
        this.release()
        this.publish({ ...idle(), entryId: entry.id, status: 'error', error: 'failed' })
        return
      }
    }
    const media = this.media!
    if (position !== undefined) this.seekToPosition(position)
    else if (this.view.status === 'ended') media.currentTime = 0
    const attempt = ++this.attempt
    const epoch = this.epoch
    this.publish({ ...this.view, status: 'loading', error: null })
    try {
      await media.play()
      if (!this.disposed && this.media === media && epoch === this.epoch && attempt === this.attempt) {
        this.musicFocus.acquire()
        this.publish({ ...this.view, status: 'playing' })
      }
    } catch (error) {
      if (!this.disposed && this.media === media && epoch === this.epoch && attempt === this.attempt) {
        this.musicFocus.release()
        this.publish({ ...this.view, status: 'error', error: error instanceof Error && error.name === 'NotAllowedError' ? 'blocked' : 'failed' })
      }
    }
  }

  pause(): void {
    if (this.media === null || (this.view.status !== 'playing' && this.view.status !== 'loading')) return
    this.attempt += 1
    this.media.pause()
    this.musicFocus.release()
    this.publish({ ...this.view, status: 'paused' })
  }

  private seekToPosition(position: number): void {
    // Keep the latest click until the browser knows the clip's actual duration.
    if (this.media && Number.isFinite(this.media.duration) && this.media.duration > 0) {
      this.pendingPosition = null
      const currentTime = position * this.media.duration
      this.media.currentTime = currentTime
      this.publish({ ...this.view, currentTime, duration: this.media.duration })
    } else {
      this.pendingPosition = position
      this.publish({ ...this.view, currentTime: position * this.view.duration })
    }
  }

  seek(seconds: number): void {
    if (this.media === null || this.view.duration <= 0 || !Number.isFinite(seconds)) return
    this.pendingPosition = null
    const currentTime = Math.max(0, Math.min(this.view.duration, seconds))
    this.media.currentTime = currentTime
    this.publish({ ...this.view, currentTime, status: this.view.status === 'ended' ? 'paused' : this.view.status })
  }

  stop(): void {
    this.release()
    this.publish(idle())
  }

  dispose(): void {
    this.disposed = true
    this.deactivate()
    this.listeners.clear()
  }

  private release(): void {
    this.pendingPosition = null
    this.epoch += 1
    this.attempt += 1
    this.musicFocus.release()
    this.cleanup?.()
    this.cleanup = null
    if (this.media !== null) {
      this.media.pause()
      this.media.removeAttribute('src')
      this.media.load()
      this.media = null
    }
    if (this.objectUrl !== null) URL.revokeObjectURL(this.objectUrl)
    this.objectUrl = null
    this.voiceRateApplied = false
  }

  private publish(view: HistoryReplayView): void {
    this.view = view
    for (const listener of this.listeners) listener()
  }
}
