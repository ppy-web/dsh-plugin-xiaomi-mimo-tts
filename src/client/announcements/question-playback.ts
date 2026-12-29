import type { ResolvedTtsSettings } from '../shared.js'
import type { PreviewPlayer } from '../playback/preview-player.js'
import type { Announcement } from './types.js'
import { isSpeechBusy, type SpeechActivity } from './speech-activity.js'

export class QuestionTitlePlayback {
  private player: PreviewPlayer | undefined
  private release: (() => void) | null = null
  private readonly unregister: () => void
  private loading = false

  constructor(
    private readonly activity: SpeechActivity,
    private readonly settings: () => ResolvedTtsSettings,
    private readonly pcmBusy: () => boolean,
  ) {
    this.unregister = activity.register(() => this.loading || isSpeechBusy(this.player?.getView().status ?? 'idle'), () => this.stop())
  }

  play(event: Announcement): void {
    const settings = this.settings()
    if (event.signal?.aborted || !settings.autoPlay || !settings.announcementSources.includes('question-titles') || this.activity.isBusy() || this.pcmBusy()) return
    this.stop()
    const stop = () => this.stop()
    event.signal?.addEventListener('abort', stop, { once: true })
    const release = () => event.signal?.removeEventListener('abort', stop)
    this.release = release
    if (this.player) {
      void this.player.play(event.text, settings)
      return
    }

    // Reserve the speech slot during the first download. An interruption invalidates this request.
    this.loading = true
    void import('../playback/preview-player.js').then(({ PreviewPlayer }) => {
      if (this.release !== release) return
      this.loading = false
      if (this.pcmBusy() || this.activity.isBusy()) {
        this.stop()
        return
      }
      this.player = new PreviewPlayer(() => {})
      void this.player.play(event.text, this.settings())
    }).catch(() => {
      if (this.release === release) this.stop()
    })
  }

  stop(): void {
    this.release?.()
    this.release = null
    this.loading = false
    this.player?.stop()
  }

  setVolume(value: number): void {
    this.player?.setVolume(value)
  }

  async dispose(): Promise<void> {
    this.stop()
    this.unregister()
    await this.player?.dispose()
  }
}
