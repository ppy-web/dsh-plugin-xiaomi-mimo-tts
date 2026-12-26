import { Service, type Context } from '@deepseek-ai/cordis'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { XiaomiMimoTtsService } from '../../client-api.js'
import { prepareProviderTtsText, resolveTtsSettings } from '../shared.js'
import type { TtsSettings } from '../shared.js'
import { streamPcmAudio } from '../../pcm-stream.js'
import { PcmAudioQueue } from './pcm-audio-queue.js'
import type { AudioHistory } from '../history/audio-history.js'
import { buildArchiveMetadata } from '../history/archive-metadata.js'
import { PcmRecording } from '../history/pcm-recording.js'
import { duplexMaxTextLength, supportsDuplexTts, ttsSelection, usesCloudVoiceRate } from '../../types/providers.js'
import { DuplexPcmStream } from './duplex-pcm.js'
import type { SnapshotSource } from '../plugin-activity.js'
import { engineCanRequest, engineMaxTextLength, engineText, externalEngine, splitExternalText } from '../engine-state.js'
import { playSegmentAudio, prefetchSegmentAudio } from './segmented-audio.js'
import { MusicAudioFocus } from './music-audio-focus.js'
import { splitBuiltinSegments } from './playback-helpers.js'
export class XiaomiMimoTtsPcmService extends Service implements XiaomiMimoTtsService {
  private readonly musicFocus = new MusicAudioFocus()
  private readonly audio = new PcmAudioQueue({ onBusyChange: (busy) => { this.audioBusy = busy; this.refreshActivity() }, onPlaybackStart: () => this.musicFocus.acquire() })
  private request: AbortController | null = null; private generation = 0; private disposed = false; private audioBusy = false; private media: HTMLAudioElement | null = null
  private volume = 1; private externalGeneration: number | null = null; private priorityGeneration: number | null = null; private priorityBusy = false
  private readonly priorityListeners = new Set<() => void>()
  readonly priorityActivity: SnapshotSource<boolean> = {
    getSnapshot: () => this.priorityBusy, subscribe: listener => { this.priorityListeners.add(listener); return () => { this.priorityListeners.delete(listener) } },
  }
  private refreshActivity(): void {
    const busy = this.isBusy(); if (!busy) this.musicFocus.release(); const priorityBusy = this.priorityGeneration === this.generation && busy; if (priorityBusy === this.priorityBusy) return
    this.priorityBusy = priorityBusy; for (const listener of this.priorityListeners) listener()
  }
  isBusy = (): boolean => this.request !== null || this.audioBusy
  tryPlay(text: string, isBusy: () => boolean, interrupt?: () => void): (() => void) | null {
    if (this.isBusy() && this.priorityGeneration === this.generation) return null; if (interrupt === undefined && (this.isBusy() || isBusy())) return null; const previous = this.generation
    this.start(text, false, interrupt); if (this.generation === previous) return null; const generation = this.generation; if (interrupt !== undefined) this.priorityGeneration = generation
    this.refreshActivity(); return () => { if (this.generation === generation) this.stop() }
  }
  constructor(
    ctx: Context,
    private readonly settings: ConfigForm<TtsSettings>,
    private readonly interruptConversationPlayback: () => void,
    private readonly history?: AudioHistory,
    private readonly canPlay: () => boolean = () => true,
  ) { super(ctx, 'xiaomiMimoTts') }
  play(text: string): void {
    try {
      if (this.isBusy() && this.priorityGeneration === this.generation) return; const previous = this.generation; this.start(text)
      if (previous !== this.generation) this.externalGeneration = this.generation
    } catch (error) { this.ctx.logger.warn(`xiaomi-mimo-tts: optional playback settings unavailable: ${String(error)}`) }
  }
  getPcmPlaybackSource(): AudioNode | null { return PcmAudioQueue.getPlaybackSource() }
  stopExternal(): void { if (this.externalGeneration === this.generation) this.stop() }
  private start(text: string, interruptConversation = true, beforePlayback?: () => void): void {
    try {
      if (this.disposed || !this.canPlay() || !engineCanRequest() || typeof text !== 'string') { return } const snapshot = this.settings.getSnapshot()
      if (snapshot.status !== 'ready') { return } const settings = resolveTtsSettings(snapshot.value)
      if (interruptConversation && !settings.linkedPlayback) return
      const normalized = engineText(text, () => prepareProviderTtsText(text, settings)).trim(); if (normalized.length === 0) { return } this.stop(); this.history?.stopReplay()
      beforePlayback?.(); if (interruptConversation) this.interruptConversationPlayback(); this.audio.setMaxPausedPcmBytes(settings.maxPausedPcmBytes); this.setVolume(settings.voiceVolume)
      this.audio.setPlaybackRate(externalEngine() || !usesCloudVoiceRate(settings.provider) ? settings.voiceRate : 1); const generation = this.generation
      const controller = new AbortController(); this.request = controller; const recording = new PcmRecording()
      const consume = async (bytes: Uint8Array): Promise<void> => {
        if (this.disposed || controller.signal.aborted || generation !== this.generation) return; recording.appendBytes(bytes); await this.audio.enqueueBytes(bytes)
      }
      const synthesize = async (): Promise<void> => {
        const external = externalEngine()
        if (external?.streaming) {
          for (const segment of splitExternalText(normalized, engineMaxTextLength(settings.maxTextLength))) {
            await streamPcmAudio(segment, controller.signal, consume)
          }
          return
        }
        if (external || (settings.provider === 'xiaomi' && settings.model === 'mimo-v2.5-tts-voicedesign')) {
          const segments = external ? splitExternalText(normalized, engineMaxTextLength(settings.maxTextLength)) : splitBuiltinSegments(normalized, ttsSelection(settings), settings.maxTextLength)
          const selection = external ? undefined : ttsSelection(settings)
          const metadata = buildArchiveMetadata(selection, settings.voiceRate)
          if (segments.length === 1) {
            controller.signal.throwIfAborted(); const result = await prefetchSegmentAudio(segments[0]!, controller.signal, selection); if (!result.ok) throw result.error
            controller.signal.throwIfAborted(); void this.history?.add({ blob: result.blob, text: normalized, format: 'wav', source: 'service', status: 'complete', voiceRateApplied: false, ...metadata })
            await playSegmentAudio(result.blob, { signal: controller.signal, volume: this.volume, voiceRate: settings.voiceRate, automatic: false, onCreated: audio => { this.media = audio },
              onReleased: audio => { if (this.media === audio) this.media = null }, onStarted: () => this.musicFocus.acquire(),
            })
            return
          }
          let sessionPromise: ReturnType<AudioHistory['beginMultipart']> | null = null
          const uploads: Promise<unknown>[] = []
          let uploadedCount = 0
          try {
            for (let index = 0; index < segments.length; index += 1) {
              controller.signal.throwIfAborted(); const result = await prefetchSegmentAudio(segments[index]!, controller.signal, selection); if (!result.ok) throw result.error
              controller.signal.throwIfAborted()
              if (this.history) {
                sessionPromise ??= this.history.beginMultipart({ text: normalized, source: 'service', voiceRateApplied: false, ...metadata })
                uploadedCount += 1
                uploads.push(sessionPromise.then(session => session?.uploadPart(index, result.blob)).catch(() => false))
              }
              await playSegmentAudio(result.blob, { signal: controller.signal, volume: this.volume, voiceRate: settings.voiceRate, automatic: false, onCreated: audio => { this.media = audio },
                onReleased: audio => { if (this.media === audio) this.media = null }, onStarted: () => this.musicFocus.acquire(),
              })
            }
            if (sessionPromise && uploadedCount > 0) {
              void sessionPromise.then(async session => { if (!session) return; await Promise.allSettled(uploads); await session.finalize('complete', normalized) }).catch(() => {})
            }
          } catch (error) {
            if (sessionPromise && uploadedCount > 0) {
              void sessionPromise.then(async session => { if (!session) return; await Promise.allSettled(uploads); await session.finalize('partial', normalized) }).catch(() => {})
            }
            throw error
          }
          return
        }
        const selection = ttsSelection(settings)
        const duplex = supportsDuplexTts(selection.provider, selection.model)
        const duplexLimit = duplexMaxTextLength(selection.provider, settings.maxTextLength)
        for (const part of splitBuiltinSegments(normalized, selection, settings.maxTextLength, true)) {
          controller.signal.throwIfAborted()
          if (duplex) {
            const stream = new DuplexPcmStream(selection, controller.signal, consume, settings.maxPausedPcmBytes, settings.requestTimeoutMs, duplexLimit)
            stream.append(part)
            await stream.finish()
            continue
          }
          await streamPcmAudio(part, controller.signal, consume, selection)
        }
      }
      void synthesize().then(() => {
        if (!this.disposed && !controller.signal.aborted && generation === this.generation) {
          const selection = externalEngine() ? undefined : ttsSelection(settings)
          recording.save(this.history, {
            text: normalized, source: 'service', status: 'complete', voiceRateApplied: !externalEngine() && usesCloudVoiceRate(settings.provider),
            ...buildArchiveMetadata(selection, settings.voiceRate),
          })
        }
      }).catch((error: unknown) => {
        if (this.disposed || controller.signal.aborted || generation !== this.generation) return
        this.ctx.logger.warn(`xiaomi-mimo-tts: optional PCM playback failed: ${error instanceof Error ? error.message : String(error)}`); this.audio.stop()
      }).finally(() => { if (this.request === controller) this.request = null; this.refreshActivity() })
    } catch (error) { this.ctx.logger.warn(`xiaomi-mimo-tts: optional PCM playback could not start: ${error instanceof Error ? error.message : String(error)}`) }
  }
  stop(): void {
    try { this.generation += 1; this.priorityGeneration = null; this.request?.abort(); this.request = null; this.audio.stop(); this.refreshActivity() } catch (error) { this.ctx.logger.warn(`xiaomi-mimo-tts: optional PCM playback could not stop cleanly: ${error instanceof Error ? error.message : String(error)}`) }
  }
  setVolume(value: number): void {
    this.volume = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1; this.audio.setVolume(this.volume); if (this.media) this.media.volume = this.volume
  }
  async dispose(): Promise<void> { if (this.disposed) return; this.disposed = true; this.stop(); await this.audio.dispose() }
}
