import type { Context } from '@deepseek-ai/cordis'
import { encode, getDuration, getWavFileInfo } from 'silk-wasm'
import { BREEZE_MAX_TEXT_LENGTH, prepareExternalTtsText, prepareProviderTtsText, supportsXiaomiAudioTags, XIAOMI_AUDIO_TAG_PATTERN, resolveTtsSettings, splitBreezeTtsSegments } from '../shared.js'
import type { ResolvedTtsSettings } from '../shared.js'
import type { ExternalSpeechProvider, SpeechEngineState, SpeechAudio, SpeechArtifact, SpeechConversationCapability, SpeechDeliveryAdapter, SpeechDeliveryContext, SpeechDeliveryResult, SpeechRequest, SpeechSynthesisService } from '../host-api.js'
import { prepareSpeechRequest, synthesizeCompleteAudio } from './complete-synthesis.js'
import type { SynthesisRuntime } from './complete-synthesis.js'
import { completeAudioFormat, completeAudioLimit, CompleteAudioResponseError, synthesisOptions } from './validation.js'
import { supportsDuplexTts, ttsApiKey, ttsSelection, ttsSelectionKey, TTS_PROVIDERS } from '../types/providers.js'
import type { TtsProvider } from '../types/providers.js'
import { TtsProviderError, safeProviderError } from './provider-error.js'
import { cleanupSpeechArtifacts, writeSpeechArtifact } from './speech-files.js'
import { speechCapabilities } from './capabilities.js'
import { ExternalProviders, validateExternalAudio } from './external-providers.js'
import { abortable } from './abortable.js'
import { externalRequestOptions } from './external-catalog.js'
import { streamSynthesis } from './stream-synthesis.js'
import { PcmQueue } from './pcm-queue.js'
import { PassportRecognition } from '../passport/recognition.js'
import { HostSpeechStudioService } from './studio-service.js'
import { StudioDiskStore } from './studio-store.js'
import type { ExternalSpeechConfigurationChange, ExternalSpeechEngineState, RegisterExternalProviderOptions, SpeechProviderId } from '../host-api.js'
import type { QqbotVoice } from '../types/qqbot-voice.js'
import { isSupportedTtsApiKey } from '../types/settings.js'
import { markSynthesisBeforeDelivery } from './delivery-error.js'
import { AudioCache, buildAudioCacheKey, credentialFingerprint } from './audio-cache.js'
declare module '@deepseek-ai/cordis' {
  interface Context {
    qqbotSpeechRules: { current(): { maxAutoCharacters: number; maxDurationMs: number; voices: readonly QqbotVoice[]; providers?: Partial<Record<TtsProvider, boolean>> } }
  }
}
function engineSettings(value: ResolvedTtsSettings) {
  const settings = resolveTtsSettings(value)
  return { selection: ttsSelectionKey(settings), key: ttsApiKey(settings), baseURL: settings.provider === 'xiaomi' ? settings.baseURL : undefined, maxTextLength: settings.maxTextLength }
}
export class HostSpeechService implements SpeechSynthesisService {
  private readonly adapters = new Map<string, SpeechDeliveryAdapter>(); private readonly controllers = new Set<AbortController>(); private readonly pending = new Set<Promise<unknown>>()
  private readonly disabledDeliveries = new Set<string>(); private readonly deliveryJobs = new Map<string, Set<AbortController>>(); private readonly automaticDeliveries = new Set<string>()
  private readonly automaticJobs = new Map<string, Set<AbortController>>(); private disposed = false; private readonly external = new ExternalProviders()
  private readonly audioCache = new AudioCache(); private readonly defaultJobs = new Set<AbortController>(); private engineConfig: ReturnType<typeof engineSettings>
  private useExternal: boolean; private activeKey: string
  constructor(private readonly current: () => ResolvedTtsSettings, private readonly runtime: SynthesisRuntime = {}, private readonly onExternalActivated?: () => void) {
    const settings = current(); this.engineConfig = engineSettings(settings); this.useExternal = resolveTtsSettings(settings).useExternalProvider
    this.external.setEnabled(settings.acceptExternalProviders !== false); this.activeKey = this.activeEngineKey()
    this.external.subscribe(() => {
      const next = this.activeEngineKey()
      if (next !== this.activeKey) { this.activeKey = next; for (const controller of this.defaultJobs) controller.abort(new TtsProviderError('speech-engine-changed', undefined, 409)) }
    })
  }
  private isExternalActive(): boolean { return this.useExternal && this.external.id !== undefined }
  private activeEngineKey(): string {
    const state = this.isExternalActive() ? this.external.state(this.current()) : undefined
    return state ? JSON.stringify({ ...state, revision: undefined }) : JSON.stringify(this.engineConfig)
  }
  registerProvider(provider: ExternalSpeechProvider, options?: RegisterExternalProviderOptions): () => void {
    const unregister = this.external.register(provider)
    if (options?.activate !== false && this.current().acceptExternalProviders !== false) {
      const changed = !this.useExternal; this.useExternal = true; if (changed) this.external.changed(undefined, false); this.onExternalActivated?.()
    }
    return unregister
  }
  subscribeEngine = (listener: () => void): (() => void) => this.external.subscribe(listener)
  refreshEngine(settings = this.current()): void {
    const previous = this.engineConfig; const next = this.engineConfig = engineSettings(settings); const wasExternal = this.useExternal
    this.useExternal = resolveTtsSettings(settings).useExternalProvider; if (this.external.setEnabled(settings.acceptExternalProviders !== false)) return
    if (wasExternal !== this.useExternal || previous.maxTextLength !== next.maxTextLength || (!this.isExternalActive()
      && (previous.selection !== next.selection || previous.key !== next.key || previous.baseURL !== next.baseURL))) this.external.changed(undefined, false)
  }
  async configureProvider(request: { provider: SpeechProviderId; engineRevision: number; signal?: AbortSignal } & ExternalSpeechConfigurationChange): Promise<SpeechEngineState> {
    const id = this.resolveProvider(request); if (!id.startsWith('external:')) throw new TtsProviderError('external-option-unsupported', undefined, 400)
    await this.track(this.external.configure(request, this.current(), request.signal)); return this.engineState()
  }
  engineState(): SpeechEngineState {
    const settings = resolveTtsSettings(this.current()); const external = this.external.state(settings); if (external && this.isExternalActive()) return { ...external, external }
    const current = speechCapabilities(settings).providers.find(provider => provider.id === settings.provider)!; const selected = ttsSelection(settings)
    return { provider: settings.provider, revision: this.external.revision, name: settings.provider, ready: current.ready,
      ...(current.unavailableReason ? { unavailableReason: current.unavailableReason } : {}), formats: ['mp3', 'wav'], maxTextLength: current.maxTextLength, streaming: current.models.find(model => model.id === current.selectedModel)?.streaming ?? false,
      selection: { model: selected.model, voice: selected.voice }, ...(external ? { external } : {}) }
  }
  resolveProvider(request: Pick<SpeechRequest, 'provider' | 'engineRevision'>) {
    if (this.disposed) throw new TtsProviderError('speech-service-disposed', undefined, 503)
    if (request.provider !== undefined && typeof request.provider !== 'string') throw new TtsProviderError('invalid-provider', undefined, 400)
    if (request.engineRevision !== undefined && (!Number.isSafeInteger(request.engineRevision) || request.engineRevision !== this.external.revision)) throw new TtsProviderError('speech-engine-changed', undefined, 409)
    const id = request.provider ?? this.currentProvider()
    if (!TTS_PROVIDERS.includes(id as TtsProvider)) {
      if (typeof id !== 'string' || !id.startsWith('external:')) throw new TtsProviderError('invalid-provider', undefined, 400)
      if (id !== this.external.id) throw new TtsProviderError('external-provider-unavailable', undefined, 409)
    }
    return id
  }
  async streamPcm(request: SpeechRequest, consume: (bytes: Uint8Array) => void | Promise<void>): Promise<void> { return this.track(this.streamPcmAudio(request, consume)) }
  private async runExternal<T>(request: SpeechRequest, action: (provider: ExternalSpeechProvider, text: string, signal: AbortSignal, state: ExternalSpeechEngineState) => Promise<T>): Promise<T> {
    const controller = new AbortController(); const isDefault = request.provider === undefined || request.engineRevision !== undefined && request.provider === this.currentProvider()
    if (isDefault) this.defaultJobs.add(controller); const signal = request.signal ? AbortSignal.any([request.signal, controller.signal]) : controller.signal
    try { return await this.external.run({ ...request, signal }, this.current(), action) } finally { this.defaultJobs.delete(controller); controller.abort() }
  }
  private async streamPcmAudio(request: SpeechRequest, consume: (bytes: Uint8Array) => void | Promise<void>): Promise<void> {
    if (request.maxDurationMs !== undefined && (!Number.isFinite(request.maxDurationMs) || request.maxDurationMs <= 0)) throw new TtsProviderError('invalid-duration-limit', undefined, 400)
    const selected = this.resolveProvider(request)
    if (!selected.startsWith('external:')) {
      const controller = new AbortController(); const signal = request.signal ? AbortSignal.any([request.signal, controller.signal]) : controller.signal; this.controllers.add(controller)
      if (request.provider === undefined || request.engineRevision !== undefined && selected === this.currentProvider()) this.defaultJobs.add(controller)
      const timer = setTimeout(() => controller.abort(new TtsProviderError('tts-timeout')), this.current().requestTimeoutMs); let size = 0, carry = Buffer.alloc(0)
      try {
        signal.throwIfAborted(); const prepared = prepareSpeechRequest(this.current(), { ...request, provider: selected })
        await streamSynthesis(prepared.settings, prepared.text, signal, async chunk => {
          size += chunk.length; if (size > this.current().maxWavAudioBytes) throw new TtsProviderError('audio-too-large')
          if (request.maxDurationMs && size / 48 > request.maxDurationMs) throw new TtsProviderError('speech-too-long')
          const bytes = Buffer.concat([carry, chunk]), end = bytes.length - bytes.length % 2; carry = bytes.subarray(end)
          if (end) await abortable(Promise.resolve(consume(bytes.subarray(0, end))), signal)
        }, this.runtime)
        if (!size || carry.length) throw new TtsProviderError('invalid-audio-format'); signal.throwIfAborted()
      } finally { clearTimeout(timer); controller.abort(); this.controllers.delete(controller); this.defaultJobs.delete(controller) }
      return
    }
    return this.track(this.runExternal(request, async (provider, text, signal, state) => {
      if (!provider.streamPcm) throw new TtsProviderError('streaming-model-unsupported', undefined, 409)
      if (!state.streaming) throw new TtsProviderError('streaming-model-unsupported', undefined, 409)
      if (state.models?.find(model => model.id === (request.model ?? state.selection?.model))?.streaming === false) throw new TtsProviderError('streaming-model-unsupported', undefined, 409)
      const iterator = provider.streamPcm({ text, signal, ...externalRequestOptions(request, state) })[Symbol.asyncIterator](); let carry = Buffer.alloc(0); let size = 0
      try {
        while (true) {
          const chunk = await abortable(iterator.next(), signal); if (chunk.done) break; if (!(chunk.value instanceof Uint8Array)) throw new TtsProviderError('invalid-audio-format')
          const bytes = Buffer.concat([carry, chunk.value])
          if (!size && bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE') throw new TtsProviderError('invalid-audio-format')
          size += chunk.value.byteLength; if (request.maxDurationMs && size / 48 > request.maxDurationMs) throw new TtsProviderError('speech-too-long')
          if (size > this.current().maxWavAudioBytes) throw new TtsProviderError('audio-too-large', undefined, 413); const aligned = bytes.length - bytes.length % 2
          carry = bytes.subarray(aligned); if (aligned) await abortable(Promise.resolve(consume(bytes.subarray(0, aligned))), signal)
        }
        if (!size || carry.length) throw new TtsProviderError('invalid-audio-format')
      } finally { void iterator.return?.().catch(() => {}) }
    }))
  }
  private track<T>(task: Promise<T>): Promise<T> { this.pending.add(task); void task.then(() => this.pending.delete(task), () => this.pending.delete(task)); return task }
  currentProvider() { return this.isExternalActive() ? this.external.id! : resolveTtsSettings(this.current()).provider }
  capabilities() {
    const capabilities = speechCapabilities(resolveTtsSettings(this.current())); const state = this.external.state(this.current()); const engine = this.engineState()
    const publicSelection = (selection: NonNullable<SpeechEngineState['selection']>) => ({ model: selection.model, voice: selection.voice })
    const publicEngine = { ...engine, ...(engine.selection ? { selection: publicSelection(engine.selection) } : {}),
      ...(engine.external ? { external: { ...engine.external, ...(engine.external.selection ? { selection: publicSelection(engine.external.selection) } : {}) } } : {}) }
    if (!state) return { ...capabilities, engine: publicEngine }
    return { ...capabilities, engine: publicEngine, provider: this.currentProvider(), formats: this.isExternalActive() ? [...state.formats, 'silk' as const] : capabilities.formats, providers: [...capabilities.providers, {
      id: state.provider, configured: state.ready, ready: state.ready, ...(state.unavailableReason ? { unavailableReason: state.unavailableReason } : {}),
      selectedModel: state.selection?.model ?? state.modelName ?? '', selectedVoice: state.selection?.voice ?? state.voiceName ?? '', maxTextLength: state.maxTextLength,
      models: (state.models ?? []).map(model => ({ id: model.id, voices: model.voices, customVoice: false, voiceDesign: false, speechInstruction: model.speechInstruction === true, audioTags: !!model.audioTags?.length, voiceRate: false, streaming: model.streaming === true, duplex: false })),
    }] }
  }
  supportsAudioTags(): boolean {
    if (this.isExternalActive()) { const state = this.external.state(this.current()); return !!state?.models?.find(model => model.id === state.selection?.model)?.audioTags?.length }
    const settings = this.current(); return settings.provider === 'breeze' || supportsXiaomiAudioTags(settings)
  }
  synthesize(request: SpeechRequest): Promise<SpeechAudio> { return this.track(this.synthesizeAudio(request)) }
  private checkDurationLimit(request: SpeechRequest, durationMs: number | undefined): void {
    if (request.maxDurationMs === undefined) return
    if (!Number.isFinite(request.maxDurationMs) || request.maxDurationMs <= 0) { throw new TtsProviderError('invalid-duration-limit', 'Invalid speech duration limit.', 400) }
    if (durationMs === undefined) { throw new TtsProviderError('duration-unavailable', 'Use WAV or SILK when limiting speech duration.', 400) }
    if (durationMs > request.maxDurationMs) { throw new TtsProviderError('speech-too-long', 'Speech exceeds the duration limit. Select a shorter passage.', 413) }
  }
  private async synthesizeAudio(request: SpeechRequest): Promise<SpeechAudio> {
    if (this.disposed) throw new TtsProviderError('speech-service-disposed')
    if (!request || typeof request !== 'object' || Array.isArray(request)) throw new TtsProviderError('invalid-request', undefined, 400); const selected = this.resolveProvider(request)
    if (selected.startsWith('external:')) return this.runExternal(request, async (provider, text, signal, state) => {
      const format = request.format ?? (state.formats.includes('mp3') ? 'mp3' : 'wav'); const upstreamFormat = format === 'silk' ? 'wav' : format
      if (!state.formats.includes(upstreamFormat)) throw new TtsProviderError('audio-format-unsupported', undefined, 400); const extOpts = externalRequestOptions(request, state)
      const cacheKey = request.bypassCache ? null : buildAudioCacheKey({
        kind: 'ext', provider: provider.id, rev: this.external.revision, cfg: state.configurationId ?? '', model: extOpts.model ?? state.selection?.model ?? '', voice: extOpts.voice ?? state.selection?.voice ?? '',
        instruction: extOpts.speechInstruction ?? state.selection?.speechInstruction ?? '', format, text,
      })
      if (cacheKey !== null) {
        const cached = this.audioCache.get(cacheKey); if (cached !== undefined) { signal.throwIfAborted(); this.checkDurationLimit(request, cached.durationMs); return cached }
      }
      const result = await provider.synthesize({ text, format: upstreamFormat, signal, ...extOpts }); signal.throwIfAborted()
      if (!result || result.format !== upstreamFormat) throw new TtsProviderError('invalid-audio-format')
      const data = validateExternalAudio(result.data, upstreamFormat, completeAudioLimit(this.current(), upstreamFormat)); let durationMs: number | undefined
      if (upstreamFormat === 'wav') {
        const info = getWavFileInfo(data)
        durationMs = info.chunkInfo.filter(chunk => chunk.chunkId === 'data').reduce((size, chunk) => size + chunk.dataLength, 0) / info.fmt.bytesPerSec * 1000
      }
      this.checkDurationLimit(request, durationMs)
      if (format === 'silk') {
        const encoded = await encode(data, 0); signal.throwIfAborted(); const silkDurationMs = getDuration(encoded.data); this.checkDurationLimit(request, silkDurationMs)
        const audio: SpeechAudio = { data: Buffer.from(encoded.data), text, provider: provider.id, format, contentType: 'audio/silk', durationMs: silkDurationMs }
        if (cacheKey !== null) this.audioCache.set(cacheKey, audio); return audio
      }
      const audio: SpeechAudio = { data, text, provider: provider.id, format, contentType: format === 'wav' ? 'audio/wav' : 'audio/mpeg', ...(durationMs === undefined ? {} : { durationMs }) }
      if (cacheKey !== null) this.audioCache.set(cacheKey, audio); return audio
    })
    const controller = new AbortController(); const cancel = () => controller.abort(request.signal?.reason); request.signal?.throwIfAborted()
    request.signal?.addEventListener('abort', cancel, { once: true }); this.controllers.add(controller)
    if (request.provider === undefined || request.engineRevision !== undefined) this.defaultJobs.add(controller); let timeout: ReturnType<typeof setTimeout> | undefined
    let settings = resolveTtsSettings({})
    try {
      settings = resolveTtsSettings(this.current()); const prepared = prepareSpeechRequest(settings, { ...request, provider: selected }); settings = prepared.settings
      const format = request.format ?? completeAudioFormat(settings)
      if (!['mp3', 'wav', 'silk'].includes(format)) throw new TtsProviderError('invalid-audio-format', 'Select MP3, WAV or SILK.', 400)
      const cacheKey = request.bypassCache ? null : buildAudioCacheKey({
        kind: 'builtin', sel: ttsSelectionKey(settings), cred: credentialFingerprint(ttsApiKey(settings)), base: settings.provider === 'xiaomi' ? settings.baseURL : '',
        rate: settings.voiceRate, format, text: prepared.text,
      })
      if (cacheKey !== null) {
        const cached = this.audioCache.get(cacheKey); if (cached !== undefined) { controller.signal.throwIfAborted(); this.checkDurationLimit(request, cached.durationMs); return cached }
      }
      if (!supportsDuplexTts(settings.provider)) timeout = setTimeout(() => controller.abort(new TtsProviderError('tts-timeout', 'Synthesis timed out.', 504)), settings.requestTimeoutMs)
      const data = await synthesizeCompleteAudio(settings, prepared.text, format === 'silk' ? 'wav' : format, controller, this.runtime); controller.signal.throwIfAborted()
      let durationMs: number | undefined
      if (format !== 'mp3') {
        const info = getWavFileInfo(data); const bytes = info.chunkInfo.filter(chunk => chunk.chunkId === 'data').reduce((size, chunk) => size + chunk.dataLength, 0)
        if (!Number.isFinite(info.fmt.bytesPerSec) || info.fmt.bytesPerSec <= 0) throw new TtsProviderError('invalid-audio-format'); durationMs = bytes / info.fmt.bytesPerSec * 1000
      }
      this.checkDurationLimit(request, durationMs)
      if (format === 'silk') {
        const silk = await encode(data, 0); controller.signal.throwIfAborted(); const silkDurationMs = getDuration(silk.data); this.checkDurationLimit(request, silkDurationMs)
        const audio: SpeechAudio = { data: Buffer.from(silk.data), text: prepared.text, provider: settings.provider, format, contentType: 'audio/silk', durationMs: silkDurationMs }
        if (cacheKey !== null) this.audioCache.set(cacheKey, audio); return audio
      }
      const audio: SpeechAudio = { data, text: prepared.text, provider: settings.provider, format, contentType: format === 'wav' ? 'audio/wav' : 'audio/mpeg', ...(durationMs === undefined ? {} : { durationMs }) }
      if (cacheKey !== null) this.audioCache.set(cacheKey, audio); return audio
    } catch (error) {
      if (controller.signal.reason instanceof TtsProviderError && controller.signal.reason.code === 'speech-engine-changed') throw controller.signal.reason
      if (request.signal?.aborted) throw new TtsProviderError('tts-canceled', 'Speech synthesis canceled.', 499)
      if (error instanceof CompleteAudioResponseError) throw new TtsProviderError(error.code)
      if (controller.signal.aborted) throw new TtsProviderError(this.disposed ? 'speech-service-disposed' : 'tts-timeout', 'Speech synthesis stopped.', 504)
      const detail = safeProviderError(error, [settings.apiKey, settings.doubaoApiKey, settings.fishApiKey, settings.breezeApiKey])
      throw new TtsProviderError(detail.error, detail.message, error instanceof TtsProviderError ? error.status : 502)
    } finally { clearTimeout(timeout); request.signal?.removeEventListener('abort', cancel); this.controllers.delete(controller); this.defaultJobs.delete(controller); controller.abort() }
  }
  exportAudio(request: SpeechRequest): Promise<SpeechArtifact> { return this.track(this.exportArtifact(request)) }
  private async exportArtifact(request: SpeechRequest): Promise<SpeechArtifact> {
    const audio = await this.synthesize(request); request.signal?.throwIfAborted(); const artifact = await writeSpeechArtifact(audio)
    if (request.signal?.aborted || this.disposed) { await artifact.remove(); throw new TtsProviderError('tts-canceled') } return artifact
  }
  registerDelivery(adapter: SpeechDeliveryAdapter): () => void {
    if (this.disposed) throw new TtsProviderError('speech-service-disposed')
    if (!adapter.id || adapter.id === 'file' || this.adapters.has(adapter.id)) throw new Error(`Speech delivery already registered or reserved: ${adapter.id}`)
    this.adapters.set(adapter.id, adapter)
    return () => {
      if (this.adapters.get(adapter.id) !== adapter) return; this.adapters.delete(adapter.id); for (const controller of this.deliveryJobs.get(adapter.id) ?? []) controller.abort()
    }
  }
  hasDelivery(id: string): boolean { return !this.disposed && !this.disabledDeliveries.has(id) && (id === 'file' || this.adapters.has(id)) }
  conversationDelivery(id: string): SpeechConversationCapability | undefined {
    const adapter = this.adapters.get(id); if (!adapter?.conversation || !this.hasDelivery(id)) return undefined
    return { format: adapter.format, automatic: this.isAutomaticDeliveryEnabled(id), policy: adapter.conversation }
  }
  setDeliveryEnabled(id: string, enabled: boolean): void {
    if (enabled) this.disabledDeliveries.delete(id); else { this.disabledDeliveries.add(id); for (const controller of this.deliveryJobs.get(id) ?? []) controller.abort() }
  }
  isAutomaticDeliveryEnabled(id: string): boolean { return this.hasDelivery(id) && this.automaticDeliveries.has(id) }
  setAutomaticDeliveryEnabled(id: string, enabled: boolean): void {
    if (enabled) this.automaticDeliveries.add(id); else { this.automaticDeliveries.delete(id); for (const controller of this.automaticJobs.get(id) ?? []) controller.abort() }
  }
  deliver(request: SpeechRequest, id: string, context: SpeechDeliveryContext): Promise<SpeechDeliveryResult> { return this.track(this.deliverAudio(request, id, context)) }
  private async deliverAudio(request: SpeechRequest, id: string, context: SpeechDeliveryContext): Promise<SpeechDeliveryResult> {
    if (!this.hasDelivery(id)) throw new TtsProviderError('speech-delivery-unavailable', `Speech delivery unavailable: ${id}`, 409)
    if (context.automatic && !this.isAutomaticDeliveryEnabled(id)) throw new TtsProviderError('automatic-speech-disabled', 'Automatic speech is disabled.', 409)
    const controller = new AbortController(); this.controllers.add(controller); const jobs = this.deliveryJobs.get(id) ?? new Set<AbortController>(); this.deliveryJobs.set(id, jobs)
    jobs.add(controller); const automaticJobs = this.automaticJobs.get(id) ?? new Set<AbortController>()
    if (context.automatic) { this.automaticJobs.set(id, automaticJobs); automaticJobs.add(controller) }
    const signal = AbortSignal.any([controller.signal, context.signal, ...(request.signal ? [request.signal] : [])])
    const deliveryKey = (): string => {
      if (!request.provider) return this.activeEngineKey()
      if (request.provider.startsWith('external:')) { const state = this.external.state(this.current()); return JSON.stringify(state && { ...state, revision: undefined }) }
      return JSON.stringify(engineSettings(resolveTtsSettings({ ...this.current(), provider: request.provider as TtsProvider })))
    }
    let previousEngine = deliveryKey()
    const offEngine = this.subscribeEngine(() => {
      const next = deliveryKey(); if (next !== previousEngine) controller.abort(new TtsProviderError('speech-engine-changed', undefined, 409)); previousEngine = next
    })
    let synthesizing = false; let dispatchStarted = false
    try {
      if (id === 'file') { const artifact = await this.exportAudio({ ...request, signal }); return { adapter: id, path: artifact.path } } const adapter = this.adapters.get(id)!
      signal.throwIfAborted(); await context.validateRoute?.(signal); await adapter.check?.({ ...context, signal }); signal.throwIfAborted(); synthesizing = true
      const selected = this.resolveProvider(request); const external = selected.startsWith('external:') ? this.external.state(this.current()) : undefined
      const settings = external ? this.current() : synthesisOptions(this.current(), { ...request, provider: selected })
      const externalTags = external?.models?.find(model => model.id === (request.model ?? external.selection?.model))?.audioTags?.map(tag => tag.value) ?? []
      const text = request.splitLongText ? (external ? prepareExternalTtsText(request.text, externalTags) : prepareProviderTtsText(request.text, settings)) : request.text
      if (request.splitLongText && !text) throw new TtsProviderError('text-required', 'Enter text to synthesize.', 400); const configuredLimit = Math.floor(settings.maxTextLength)
      const limit = external ? Math.min(configuredLimit, external.maxTextLength) : settings.provider === 'breeze' ? Math.min(configuredLimit, BREEZE_MAX_TEXT_LENGTH) : configuredLimit
      if (request.splitLongText && (!Number.isFinite(limit) || limit < 1)) throw new TtsProviderError('invalid-text-limit')
      const chunks = request.splitLongText ? (!external && settings.provider === 'breeze' ? splitBreezeTtsSegments(text, limit) : splitDeliveryText(text, limit, !external && supportsXiaomiAudioTags(settings), externalTags)) : [text]
      let result: SpeechDeliveryResult | undefined; const providerCapabilities = speechCapabilities(settings).providers.find(provider => provider.id === selected)
      const streaming = external ? external.streaming && external.models?.find(model => model.id === (request.model ?? external.selection?.model))?.streaming !== false
        : providerCapabilities?.models.find(model => model.id === (request.model ?? providerCapabilities.selectedModel))?.streaming === true
      for (const chunk of chunks) {
        signal.throwIfAborted()
        if (adapter.sendStream && streaming && chunks.length === 1) {
          const queue = new PcmQueue(settings.maxPausedPcmBytes, signal)
          const producing = this.streamPcm({ ...request, provider: selected, engineRevision: this.external.revision, text: chunk, signal }, bytes => queue.write(bytes))
          void producing.then(() => queue.end(), error => queue.end(error)); dispatchStarted = true
          try { result = await adapter.sendStream(queue, { ...context, signal }); await producing } finally { controller.abort(); await producing.catch(() => {}) } continue
        }
        const audio = await this.synthesize({ ...request, provider: selected, engineRevision: this.external.revision, text: chunk, format: adapter.format, signal }); signal.throwIfAborted()
        if (this.disposed || this.adapters.get(id) !== adapter) throw new TtsProviderError('speech-delivery-unavailable'); dispatchStarted = true
        result = await adapter.send(audio, { ...context, signal })
      }
      return result!
    } catch (error) { if (id === 'qqbot' && synthesizing && !dispatchStarted && !signal.aborted) markSynthesisBeforeDelivery(error); throw error } finally {
      offEngine(); jobs.delete(controller); if (!jobs.size) this.deliveryJobs.delete(id)
      if (context.automatic) { automaticJobs.delete(controller); if (!automaticJobs.size) this.automaticJobs.delete(id) } this.controllers.delete(controller); controller.abort()
    }
  }
  async dispose(): Promise<void> {
    this.disposed = true; this.audioCache.clear(); for (const controller of this.controllers) controller.abort(new TtsProviderError('speech-service-disposed', undefined, 503))
    this.external.dispose(); this.adapters.clear(); await Promise.allSettled(this.pending)
  }
}
export default class SpeechHost {
  constructor(ctx: Context, config: { current: () => ResolvedTtsSettings; updates?: (listener: () => void) => (() => void); onExternalActivated?: () => void }) {
    const service = new HostSpeechService(config.current, {}, config.onExternalActivated); ctx.provide('speechSynthesis', service)
    const profileBase = (ctx.get('profileContext') as { dir?: string } | undefined)?.dir ?? ctx.get('loader')?.config.baseUrl
    const store = profileBase ? StudioDiskStore.forProfile(profileBase) : new StudioDiskStore()
    const studio = new HostSpeechStudioService(service, config.current, store, undefined, message => ctx.logger.warn(message)); ctx.provide('speechStudio', studio)
    const recognition = new PassportRecognition(config.current); ctx.provide('passportRecognition', recognition)
    ctx.provide('qqbotSpeechRules', { current: () => {
      const settings = config.current()
      const providers = Object.fromEntries(TTS_PROVIDERS.map(provider => {
        const enabled = provider === 'xiaomi' || provider === 'doubao' && settings.doubaoEnabled || provider === 'fish' && settings.fishEnabled || provider === 'breeze' && settings.breezeEnabled
        return [provider, !!enabled && isSupportedTtsApiKey(ttsApiKey({ ...settings, provider }), provider)]
      })) as Record<TtsProvider, boolean>
      return { maxAutoCharacters: settings.qqbotMaxAutoCharacters ?? 0, maxDurationMs: (settings.qqbotMaxDurationSeconds ?? 0) * 1000, voices: settings.qqbotVoices ?? [], providers }
    } })
    const update = () => {
      const settings = config.current(); service.setAutomaticDeliveryEnabled('qqbot', settings.qqbotEnabled === true); service.refreshEngine(settings); recognition.refresh()
    }
    update(); if (config.updates) ctx.effect(() => config.updates!(update)); const clean = () => cleanupSpeechArtifacts().catch(() => ctx.logger.warn('Speech audio cleanup failed.'))
    ctx.effect(() => {
      void clean(); const timer = setInterval(() => { void clean() }, 60 * 60 * 1000); timer.unref()
      return async () => { clearInterval(timer); recognition.dispose(); await studio.dispose(); await service.dispose() }
    })
  }
}
function splitDeliveryText(text: string, limit: number, preserveTags = false, externalTags: string[] = []): string[] {
  if (!text) throw new TtsProviderError('text-required', 'Enter text to synthesize.', 400)
  const tags: { index: number; 0: string }[] = preserveTags ? [...text.matchAll(XIAOMI_AUDIO_TAG_PATTERN)] : []
  for (const value of externalTags) { let start = 0; while (value && (start = text.indexOf(value, start)) >= 0) { tags.push({ index: start, 0: value }); start += value.length } }
  const chunks: string[] = []; let offset = 0
  while (offset < text.length) {
    let end = Math.min(offset + limit, text.length)
    if (end < text.length) {
      const candidate = text.slice(offset, end); const boundaries = [...candidate.matchAll(/[.!?;,\s]/gu)]; const boundary = boundaries.at(-1)
      if (boundary && boundary.index >= candidate.length / 2) end = offset + boundary.index + boundary[0].length; if (end > offset + 1 && /[\uD800-\uDBFF]/u.test(text[end - 1]!)) end--
    }
    const tag = tags.find(tag => end > tag.index && end < tag.index + tag[0].length)
    if (tag) { if (tag.index === offset) throw new TtsProviderError('text-too-long', 'Audio tag exceeds the configured limit.', 413); end = tag.index } chunks.push(text.slice(offset, end))
    offset = end
  }
  return chunks
}
