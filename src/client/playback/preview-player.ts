import { drainPcmResponse } from '../../pcm-stream.js'
import { browserVoice } from '../browser-voice.js'
import { TTS_ROUTE, TTS_STREAM_ROUTE, normalizeVoiceRate, stripBreezeAudioTags, stripInlineAudioTags, stripXiaomiAudioTags } from '../shared.js'
import type { BreezeTtsModel, TtsLocalSpeechMode, TtsLocalVoiceEngine, TtsModel } from '../shared.js'
import { removeEmoteMarkup } from '../../text/markup.js'
import { PcmAudioQueue } from './pcm-audio-queue.js'
import { applyMediaVoiceRate, applySpeechVoiceRate } from './voice-rate.js'
import type { AudioHistory } from '../history/audio-history.js'
import { buildArchiveMetadata } from '../history/archive-metadata.js'
import { PcmRecording } from '../history/pcm-recording.js'
import { duplexMaxTextLength, ttsSelection, supportsDuplexTts, usesCloudVoiceRate } from '../../types/providers.js'
import type { TtsSelection, TtsProvider, DoubaoTtsModel, FishTtsModel } from '../../types/providers.js'
import { externalFallbackText, externalEngine, registeredExternalEngine, speechRequestBody, splitExternalText } from '../engine-state.js'
import { resolveTtsSettings } from '../../utils/settings.js'
import { DuplexPcmStream, DuplexPcmError } from './duplex-pcm.js'
import { fetchMossAudio } from '../moss-service.js'
import { playMossAudio } from './moss-playback.js'
import type { MossAudioHandle } from './moss-playback.js'
import type { ExternalSpeechSelection } from '../../host-api.js'
import { MusicAudioFocus } from './music-audio-focus.js'
import { decodeWavMono16, resamplePcm16 } from '../../utils/wav-mono.js'
import { clampVolume, splitBuiltinSegments, postTtsRoute, readHttpErrorPayload, releaseAudioElement } from './playback-helpers.js'
export type PreviewStatus = 'idle' | 'loading' | 'playing' | 'error'
export type PreviewSource = 'mimo' | 'doubao' | 'fish' | 'breeze' | 'external' | 'local' | null
export type PreviewError = 'api-key-not-configured' | 'api-key-rejected' | 'rate-limited' | 'timeout' | 'local-voice-unavailable' | 'autoplay-blocked' | 'request-failed' | 'save-key-first' | 'voice-required' | 'voice-unavailable' | 'resource-unavailable' | 'stream-buffer-limit'
export interface PreviewView { status: PreviewStatus; source: PreviewSource; error: PreviewError | null }
export interface PreviewRecording { blob: Blob; format: 'mp3' | 'wav'; text: string }
type LastPreview =
  | { recording: PreviewRecording; source: PreviewSource; rate: number }
  | { recording: null; source: 'local'; rate: number; text: string; voice: SpeechSynthesisVoice }
export interface PreviewSettings {
  useExternalProvider?: boolean; acceptExternalProviders?: boolean; externalSelection?: ExternalSpeechSelection | undefined; provider?: TtsProvider; doubaoModel?: DoubaoTtsModel
  doubaoVoice?: string; doubaoV3Voice?: string; doubaoClonedVoice?: string; doubaoInstruction?: string; fishModel?: FishTtsModel; fishVoice?: string; maxTextLength?: number; breezeModel?: BreezeTtsModel; breezeVoice?: string
  breezeInstruction?: string; instruction?: string; model: TtsModel; localSpeechMode: TtsLocalSpeechMode; localVoiceURI: string; localVoiceEngine: TtsLocalVoiceEngine; mossBaseURL: string
  mossVoice: string; voice: string; voiceDesignPrompt: string; voiceVolume: number; voiceRate: number
}
const DUPLEX_PREVIEW_CODES = new Set<string>(['api-key-not-configured', 'api-key-rejected', 'rate-limited', 'voice-required', 'voice-unavailable', 'resource-unavailable', 'stream-buffer-limit'])
function previewExternal(settings: PreviewSettings) {
  if (settings.useExternalProvider === undefined) return externalEngine()
  return settings.useExternalProvider && settings.acceptExternalProviders !== false ? registeredExternalEngine() : null
}
class PreviewPlaybackError extends Error {
  constructor(readonly code: PreviewError, message: string = code) { super(message) }
}
function previewError(error: unknown): PreviewError {
  if (error instanceof DuplexPcmError) { if (error.code === 'tts-timeout') return 'timeout'; if (DUPLEX_PREVIEW_CODES.has(error.code)) return error.code as PreviewError }
  return error instanceof PreviewPlaybackError ? error.code : 'request-failed'
}
async function responseError(response: Response): Promise<PreviewPlaybackError> {
  const { code: upstreamCode, message: bodyMessage } = await readHttpErrorPayload(response); const message = bodyMessage || upstreamCode || `request-${response.status}`
  const code: PreviewError = response.status === 409 && upstreamCode === 'api-key-not-configured' ? 'api-key-not-configured'
    : response.status === 401 || response.status === 403 ? 'api-key-rejected'
      : response.status === 429 ? 'rate-limited' : response.status === 504 || upstreamCode === 'xiaomi-timeout' ? 'timeout' : 'request-failed'
  return new PreviewPlaybackError(code, message)
}
export class PreviewPlayer {
  private readonly musicFocus = new MusicAudioFocus()
  private readonly pcm = new PcmAudioQueue({
    onBusyChange: busy => { this.pcmBusy = busy; if (!busy && !this.playPending) this.musicFocus.release(); this.maybeFinishPcm() },
    onPlaybackStart: () => { this.remoteStarted = true; this.publish('playing') },
  })
  private generation = 0; private request: AbortController | null = null; private audio: HTMLAudioElement | null = null; private audioUrl: string | null = null
  private finishAudio: (() => void) | null = null; private utterance: SpeechSynthesisUtterance | null = null; private finishUtterance: (() => void) | null = null
  private mossHandle: MossAudioHandle | null = null; private requestBusy = false; private pcmBusy = false; private playPending = false; private status: PreviewStatus = 'idle'
  private source: PreviewSource = null; private error: PreviewError | null = null; private volume = 1; private voiceRate = 1
  private lastPreview: LastPreview | null = null
  private remoteStarted = false
  constructor(private readonly onViewChange: (view: PreviewView) => void, private readonly history?: AudioHistory) {}
  getView(): PreviewView { return { status: this.status, source: this.source, error: this.error } }
  getRecording(): PreviewRecording | null { return this.lastPreview?.recording ?? null }
  canReplay(): boolean { return this.lastPreview !== null }
  private remember(preview: LastPreview): void { this.lastPreview = preview; this.onViewChange(this.getView()) }
  async replay(): Promise<void> {
    const last = this.lastPreview
    if (!last) return
    this.history?.stopReplay()
    this.stop()
    const generation = this.generation
    this.publish('loading', last.source)
    try {
      if (last.recording) await this.playBlob(last.recording.blob, generation, last.source, last.rate)
      else await this.speakBrowser(last.text, last.voice, last.rate, generation)
    } catch (error) {
      if (generation === this.generation) this.publish('error', last.source, previewError(error))
    } finally {
      if (generation === this.generation) this.musicFocus.release()
    }
  }
  setVolume(value: number): void {
    this.volume = clampVolume(value); this.pcm.setVolume(this.volume); if (this.audio !== null) this.audio.volume = this.volume
    if (this.utterance !== null) this.utterance.volume = this.volume
  }
  private resetStreamState(): void { this.request = null; this.requestBusy = false; this.pcmBusy = false; this.pcm.stop() }
  async play(text: string, settings: PreviewSettings): Promise<void> {
    this.history?.stopReplay(); this.stop(); this.setVolume(settings.voiceVolume); this.voiceRate = normalizeVoiceRate(settings.voiceRate); this.pcm.setPlaybackRate(this.voiceRate)
    const normalized = removeEmoteMarkup(text).trim(); if (normalized.length === 0) { this.publish('error', null, 'request-failed'); return } const generation = this.generation
    const external = previewExternal(settings)
    const localText = external ? externalFallbackText(normalized, settings.externalSelection, false, external)
      : settings.provider === 'breeze' ? stripBreezeAudioTags(normalized)
        : (settings.provider ?? 'xiaomi') === 'xiaomi' ? stripXiaomiAudioTags(normalized, settings.model === 'mimo-v2.5-tts-voicedesign') : stripInlineAudioTags(normalized)
    this.playPending = true
    try {
      if (settings.localSpeechMode === 'local-first') {
        try { await this.playLocal(localText, settings, generation) } catch { if (generation === this.generation) await this.playRemote(normalized, settings, generation) }
      } else {
        try { await this.playRemote(normalized, settings, generation) } catch (remoteError) {
          if (settings.localSpeechMode !== 'auto' || generation !== this.generation || this.remoteStarted) throw remoteError; this.resetStreamState()
          try { await this.playLocal(localText, settings, generation) } catch { throw remoteError }
        }
      }
      if (generation === this.generation && this.status !== 'playing') this.publish('idle', this.source)
    } catch (error) { if (generation === this.generation) { this.request?.abort(); this.resetStreamState(); this.publish('error', this.source, previewError(error)) } } finally { if (generation === this.generation) { this.playPending = false; if (!this.pcmBusy) this.musicFocus.release() } }
  }
  async playWavRequest(path: string, body: object): Promise<void> {
    this.stop(); const generation = this.generation; const controller = new AbortController(); this.request = controller; this.publish('loading', null)
    try {
      const response = await postTtsRoute(path, body, controller.signal); if (!response.ok) throw await responseError(response); const audio = await response.blob()
      if (generation !== this.generation) return; this.request = null; await this.playBlob(audio, generation, null, 1)
    } catch (error) { if (generation === this.generation) this.publish('error', null, previewError(error)) } finally { if (generation === this.generation) { this.request = null; this.musicFocus.release() } }
  }
  async playBrowserPreview(text: string, settings: Pick<PreviewSettings, 'localVoiceURI' | 'voiceVolume' | 'voiceRate'>): Promise<void> {
    this.stop(); this.setVolume(settings.voiceVolume); this.voiceRate = normalizeVoiceRate(settings.voiceRate); const generation = this.generation
    try {
      await this.playLocal(removeEmoteMarkup(text).trim(), {
        localVoiceURI: settings.localVoiceURI, localVoiceEngine: 'browser', mossBaseURL: '', mossVoice: '', voiceVolume: settings.voiceVolume, voiceRate: settings.voiceRate,
      }, generation)
      if (generation === this.generation) this.publish('idle', 'local')
    } catch (error) { if (generation === this.generation) this.publish('error', 'local', previewError(error)) } finally { if (generation === this.generation) this.musicFocus.release() }
  }
  rejectPreview(source: PreviewSource, reason: 'voice-required' | 'voice-unavailable' | 'save-key-first'): void {
    this.stop()
    this.publish('error', source, reason)
  }
  stop(): void {
    this.remoteStarted = false; this.generation += 1; this.request?.abort(); this.playPending = false; this.resetStreamState(); this.finishAudio?.(); this.finishAudio = null
    if (this.audio !== null) { releaseAudioElement(this.audio, this.audioUrl); this.audio = null; this.audioUrl = null } else if (this.audioUrl !== null) { URL.revokeObjectURL(this.audioUrl); this.audioUrl = null }
    const utterance = this.utterance; this.finishUtterance?.(); this.finishUtterance = null; this.mossHandle?.stop(); this.mossHandle = null
    if (utterance !== null && typeof window !== 'undefined' && window.speechSynthesis !== undefined) { window.speechSynthesis.cancel(); this.utterance = null } this.musicFocus.release()
    this.publish('idle', null)
  }
  async dispose(): Promise<void> { this.lastPreview = null; this.stop(); await this.pcm.dispose() }
  private requestBody(text: string, settings: PreviewSettings, format?: 'mp3' | 'wav'): TtsSelection & { text: string; format?: 'mp3' | 'wav' } {
    return { text, ...ttsSelection({ ...resolveTtsSettings(settings), provider: settings.provider ?? 'xiaomi' }), ...(format === undefined ? {} : { format }) }
  }
  private async playRemote(text: string, settings: PreviewSettings, generation: number): Promise<void> {
    const external = previewExternal(settings)
    const resolved = resolveTtsSettings(settings)
    const selection = ttsSelection(resolved)
    const provider = settings.provider ?? 'xiaomi'
    const source = external ? 'external' : provider === 'xiaomi' ? 'mimo' : provider
    const voiceRateApplied = !external && usesCloudVoiceRate(provider)
    const duplex = !external && supportsDuplexTts(selection.provider, selection.model)
    const streaming = external
      ? settings.externalSelection ? external.models?.find(model => model.id === settings.externalSelection?.model)?.streaming : external.streaming
      : duplex || (provider !== 'breeze' && !(provider === 'xiaomi' && settings.model === 'mimo-v2.5-tts-voicedesign'))
    const segments = external
      ? splitExternalText(text, resolved.maxTextLength, settings.externalSelection, false, external)
      : splitBuiltinSegments(text, selection, resolved.maxTextLength, streaming)
    if (!segments.length) throw new Error('preview-empty')
    const recording = new PcmRecording()
    const controller = new AbortController()
    this.request = controller
    this.requestBusy = true
    this.pcm.setPlaybackRate(voiceRateApplied ? 1 : this.voiceRate)
    const consume = async (bytes: Uint8Array): Promise<void> => {
      if (controller.signal.aborted) return
      recording.appendBytes(bytes)
      await this.pcm.enqueueBytes(bytes)
    }
    this.publish('loading', source)
    const format = !external && !streaming && segments.length === 1 ? 'mp3' : 'wav'
    let blob: Blob | null = null
    try {
      for (const part of segments) {
        controller.signal.throwIfAborted()
        if (duplex) {
          const stream = new DuplexPcmStream(selection, controller.signal, consume, resolved.maxPausedPcmBytes, resolved.requestTimeoutMs, duplexMaxTextLength(selection.provider, resolved.maxTextLength))
          stream.append(part)
          await stream.finish()
          continue
        }
        const body = speechRequestBody(this.requestBody(part, settings, streaming ? undefined : format), settings.externalSelection, external)
        if (streaming) {
          const response = await postTtsRoute(TTS_STREAM_ROUTE, body, controller.signal, 'application/octet-stream, text/event-stream')
          if (!response.ok) throw await responseError(response)
          if (!await drainPcmResponse(response, controller.signal, consume)) throw new Error('preview-stream-audio-empty')
          continue
        }
        this.publish('loading', source)
        const response = await postTtsRoute(TTS_ROUTE, body, controller.signal)
        if (!response.ok) throw await responseError(response)
        const audio = await response.blob()
        controller.signal.throwIfAborted()
        if (segments.length === 1) blob = audio
        else {
          const wav = decodeWavMono16(new Uint8Array(await audio.arrayBuffer()), true)
          const samples = resamplePcm16(wav.samples, wav.sampleRate, 24000)
          recording.appendBytes(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength))
        }
        controller.signal.throwIfAborted()
        await this.playBlob(audio, generation, source, voiceRateApplied ? 1 : this.voiceRate)
      }
      if (generation !== this.generation) return
      blob ??= recording.toWav()
      if (!blob?.size) { void this.history?.reportSkipped(); return }
      this.remember({ recording: { blob, text, format }, source, rate: voiceRateApplied ? 1 : this.voiceRate })
      void this.history?.add({ blob, text, format, source: 'preview', status: 'complete', voiceRateApplied, ...buildArchiveMetadata(external ? undefined : selection, this.voiceRate) })
    } finally {
      controller.abort()
      if (generation === this.generation) { this.request = null; this.requestBusy = false; this.maybeFinishPcm() }
    }
  }
  private async playBlob(blob: Blob, generation: number, source: PreviewSource, voiceRate: number): Promise<void> {
    const url = URL.createObjectURL(blob), audio = new Audio(url); audio.volume = this.volume; applyMediaVoiceRate(audio, voiceRate); this.audioUrl = url; this.audio = audio
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: Error): void => {
        if (settled) return; settled = true; audio.onended = audio.onerror = null; if (this.finishAudio === finish) this.finishAudio = null
        if (this.audio === audio) { this.audio = null; releaseAudioElement(audio, this.audioUrl); this.audioUrl = null }
        if (generation === this.generation) { if (error === undefined) this.publish('idle', source); else this.publish('error', source, previewError(error)) }
        if (error === undefined) resolve(); else reject(error)
      }
      this.finishAudio = finish; audio.onended = () => finish(); audio.onerror = () => finish(new PreviewPlaybackError('request-failed', 'preview-audio-failed'))
      void audio.play().then(() => { if (!settled && generation === this.generation) { this.remoteStarted = true; this.publish('playing', source) } }).catch(() => finish(new PreviewPlaybackError('autoplay-blocked', 'preview-audio-blocked')))
    })
  }
  private playLocal(text: string, settings: Pick<PreviewSettings, 'localVoiceURI' | 'localVoiceEngine' | 'mossBaseURL' | 'mossVoice' | 'voiceVolume' | 'voiceRate'>, generation: number): Promise<void> {
    this.publish('loading', 'local'); if (settings.localVoiceEngine === 'moss') return this.playMossLocal(text, settings, generation)
    const voice = browserVoice(settings.localVoiceURI); if (voice === undefined) return Promise.reject(new PreviewPlaybackError('local-voice-unavailable'))
    return this.speakBrowser(text, voice, this.voiceRate, generation)
  }
  private speakBrowser(text: string, voice: SpeechSynthesisVoice, rate: number, generation: number): Promise<void> {
    if (typeof window === 'undefined' || window.speechSynthesis === undefined) return Promise.reject(new PreviewPlaybackError('local-voice-unavailable'))
    return new Promise<void>((resolve, reject) => {
      const utterance = new SpeechSynthesisUtterance(text); utterance.voice = voice; utterance.lang = voice.lang; utterance.volume = this.volume
      applySpeechVoiceRate(utterance, rate); this.utterance = utterance; let settled = false
      const finish = (error?: Error): void => {
        if (settled) return; settled = true; utterance.onstart = utterance.onend = utterance.onerror = null; if (this.utterance === utterance) this.utterance = null
        if (this.finishUtterance === finish) this.finishUtterance = null
        if (generation === this.generation) { if (error === undefined) this.publish('idle', 'local'); else this.publish('error', 'local', previewError(error)) }
        if (error === undefined) resolve(); else reject(error)
      }
      this.finishUtterance = finish
      utterance.onstart = () => { if (generation === this.generation) this.publish('playing', 'local') }
      utterance.onend = () => {
        if (!settled && generation === this.generation) this.remember({ recording: null, source: 'local', text, voice, rate })
        finish()
      }
      utterance.onerror = event => {
        if (event.error === 'canceled' || event.error === 'interrupted') finish()
        else if (event.error === 'not-allowed') finish(new PreviewPlaybackError('autoplay-blocked', 'local-speech-not-allowed'))
        else finish(new PreviewPlaybackError('request-failed', 'local-speech-failed'))
      }
      window.speechSynthesis.speak(utterance)
    })
  }
  private async playMossLocal(text: string, settings: Pick<PreviewSettings, 'mossBaseURL' | 'mossVoice' | 'voiceVolume' | 'voiceRate'>, generation: number): Promise<void> {
    if (settings.mossBaseURL.trim().length === 0 || settings.mossVoice.trim().length === 0) throw new PreviewPlaybackError('local-voice-unavailable')
    const controller = new AbortController(); this.request = controller; const handleAbort = (): void => { this.mossHandle?.stop() }
    controller.signal.addEventListener('abort', handleAbort, { once: true })
    try {
      const blob = await fetchMossAudio(text, { baseURL: settings.mossBaseURL, voice: settings.mossVoice }, controller.signal)
      if (generation !== this.generation || controller.signal.aborted) return
      const handle = playMossAudio(blob, {
        volume: this.volume, rate: this.voiceRate, timeoutMs: 120_000, onStart: () => { if (generation === this.generation) this.publish('playing', 'local') },
      })
      this.mossHandle = handle
      try {
        await handle.done
        if (generation !== this.generation) return
        if (blob.size > 0) this.remember({ recording: { blob, text, format: 'wav' }, source: 'local', rate: this.voiceRate })
        this.publish('idle', 'local')
      } catch (error) {
        const code = error instanceof Error ? error.message : ''
        throw new PreviewPlaybackError(code === 'autoplay-blocked' ? 'autoplay-blocked' : code === 'local-speech-timeout' ? 'timeout' : 'local-voice-unavailable', code)
      } finally { if (this.mossHandle === handle) this.mossHandle = null }
    } finally { controller.signal.removeEventListener('abort', handleAbort); if (this.request === controller) this.request = null }
  }
  private maybeFinishPcm(): void { if (!this.requestBusy && !this.pcmBusy && (this.status === 'loading' || this.status === 'playing')) this.publish('idle', this.source) }
  private publish(status: PreviewStatus, source: PreviewSource = this.source, error: PreviewError | null = null): void {
    if (status === 'playing') this.musicFocus.acquire(); const nextError = status === 'error' ? error : null
    if (this.status === status && this.source === source && this.error === nextError) return; this.status = status; this.source = source; this.error = nextError
    this.onViewChange(this.getView())
  }
}
