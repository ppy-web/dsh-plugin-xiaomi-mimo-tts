import type { Context } from '@deepseek-ai/cordis'
import { encode, getDuration, getWavFileInfo } from 'silk-wasm'
import { BREEZE_MAX_TEXT_LENGTH, prepareExternalTtsText, prepareProviderTtsText, audioTagProvider, resolveTtsSettings } from '../shared.js'
import type { ResolvedTtsSettings } from '../shared.js'
import type { ExternalSpeechProvider, SpeechEngineState, SpeechAudio, SpeechArtifact, SpeechConversationCapability, SpeechDeliveryAdapter, SpeechDeliveryContext, SpeechDeliveryResult, SpeechRequest, SpeechSynthesisService } from '../host-api.js'
import { prepareSpeechRequest, prepareSpeechText, synthesizeCompleteAudio } from './complete-synthesis.js'
import type { SynthesisRuntime } from './complete-synthesis.js'
import { completeAudioLimit, CompleteAudioResponseError, synthesisOptions, validateSynthesisSettings } from './validation.js'
import { supportsDuplexTts, ttsApiKey, ttsSelectionKey, TTS_PROVIDERS } from '../types/providers.js'
import type { TtsProvider } from '../types/providers.js'
import { TtsProviderError, safeProviderError } from './provider-error.js'
import { cleanupSpeechArtifacts, writeSpeechArtifact } from './speech-files.js'
import { filterExposedCapabilities, filterSelectedModels, isBuiltinProviderEnabled, speechCapabilities } from './capabilities.js'
import { ExternalProviders, externalSpeechText, validateExternalAudio } from './external-providers.js'
import type { ExternalSpeechAction, PreparedExternalSpeech } from './external-providers.js'
import { abortable } from './abortable.js'
import { pcmConsumer } from './pcm-consumer.js'
import { streamSynthesis } from './stream-synthesis.js'
import { splitProviderText } from '../text/split-provider-text.js'
import { PcmQueue } from './pcm-queue.js'
import { PassportRecognition } from '../passport/recognition.js'
import { HostSpeechStudioService } from './studio-service.js'
import { StudioDiskStore } from './studio-store.js'
import type { ExternalSpeechConfigurationChange, ExternalSpeechEngineState, PreparedSpeechSynthesis, RegisterExternalProviderOptions, SpeechCapabilities, SpeechProviderId, SpeechSynthesisOptions } from '../host-api.js'
import type { QqbotVoice } from '../types/qqbot-voice.js'
import { isSupportedTtsApiKey } from '../types/settings.js'
import { markSynthesisBeforeDelivery } from './delivery-error.js'
import { AudioRequests } from './audio-requests.js'
import { BuiltinSynthesisConfig, describeExternalSynthesis } from './synthesis-config.js'
declare module '@deepseek-ai/cordis' {
  interface Context {
    qqbotSpeechRules: { current(): { maxAutoCharacters: number; maxDurationMs: number; voices: readonly QqbotVoice[]; providers?: Partial<Record<TtsProvider, boolean>>; models?: Partial<Record<TtsProvider, string>> } }
  }
}
function engineSettings(value: ResolvedTtsSettings) {
  const settings = resolveTtsSettings(value)
  return { selection: ttsSelectionKey(settings), key: ttsApiKey(settings), baseURL: settings.provider === 'xiaomi' ? settings.baseURL : undefined, maxTextLength: settings.maxTextLength }
}
function checkSynthesisFingerprint(request: SpeechRequest, snapshot: PreparedSpeechSynthesis): void {
  if (request.expectedConfigFingerprint !== undefined && request.expectedConfigFingerprint !== snapshot.configFingerprint) {
    throw new TtsProviderError('speech-engine-changed', undefined, 409)
  }
}
export class HostSpeechService implements SpeechSynthesisService {
  private readonly adapters = new Map<string, SpeechDeliveryAdapter>(); private readonly controllers = new Set<AbortController>(); private readonly pending = new Set<Promise<unknown>>()
  private readonly disabledDeliveries = new Set<string>(); private readonly deliveryJobs = new Map<string, Set<AbortController>>(); private readonly automaticDeliveries = new Set<string>()
  private readonly automaticJobs = new Map<string, Set<AbortController>>(); private disposed = false; private readonly external = new ExternalProviders()
  private readonly audioRequests = new AudioRequests(); private readonly defaultJobs = new Set<AbortController>(); private engineConfig: ReturnType<typeof engineSettings>
  private readonly builtinSynthesis = new BuiltinSynthesisConfig()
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
  get engineRevision(): number { return this.external.revision }
  engineState(): SpeechEngineState {
    const settings = resolveTtsSettings(this.current())
    return this.engineStateOf(settings, this.external.state(settings))
  }
  private engineStateOf(settings: ResolvedTtsSettings, external: ExternalSpeechEngineState | undefined, capabilities?: SpeechCapabilities): SpeechEngineState {
    if (external && this.useExternal) return { ...external, external }
    const current = (capabilities ?? speechCapabilities(settings)).providers.find(provider => provider.id === settings.provider)!
    return { provider: settings.provider, revision: this.external.revision, name: settings.provider, ready: current.ready,
      ...(current.unavailableReason ? { unavailableReason: current.unavailableReason } : {}), formats: ['mp3', 'wav'], maxTextLength: current.maxTextLength, streaming: current.models.find(model => model.id === current.selectedModel)?.streaming ?? false,
      selection: { model: current.selectedModel, voice: current.selectedVoice }, ...(external ? { external } : {}) }
  }
  resolveProvider(request: Pick<SpeechRequest, 'provider' | 'engineRevision'>) {
    return this.resolveProviderOf(request, resolveTtsSettings(this.current()))
  }
  private resolveProviderOf(request: Pick<SpeechRequest, 'provider' | 'engineRevision'>, settings: ResolvedTtsSettings) {
    if (this.disposed) throw new TtsProviderError('speech-service-disposed', undefined, 503)
    if (request.provider !== undefined && typeof request.provider !== 'string') throw new TtsProviderError('invalid-provider', undefined, 400)
    if (request.engineRevision !== undefined && (!Number.isSafeInteger(request.engineRevision) || request.engineRevision !== this.external.revision)) throw new TtsProviderError('speech-engine-changed', undefined, 409)
    const id = request.provider ?? this.effectiveProvider(settings)
    if (!TTS_PROVIDERS.includes(id as TtsProvider)) {
      if (typeof id !== 'string' || !id.startsWith('external:')) throw new TtsProviderError('invalid-provider', undefined, 400)
      if (id !== this.external.id) throw new TtsProviderError('external-provider-unavailable', undefined, 409)
    }
    return id
  }
  prepareSynthesis(options: SpeechSynthesisOptions = {}): PreparedSpeechSynthesis {
    const settings = resolveTtsSettings(this.current())
    const provider = this.resolveProviderOf(options, settings)
    const request = { ...options, provider }
    if (provider.startsWith('external:')) return describeExternalSynthesis(this.external.prepare(request, settings), request.format)
    const prepared = this.builtinSynthesis.prepare(settings, request, this.external.revision)
    validateSynthesisSettings(prepared.settings)
    return prepared.snapshot
  }
  async streamPcm(request: SpeechRequest, consume: (bytes: Uint8Array) => void | Promise<void>): Promise<void> { return this.track(this.streamPcmAudio(request, consume)) }
  private async runExternal<T>(request: SpeechRequest, settings: ResolvedTtsSettings, action: ExternalSpeechAction<T>, prepared?: PreparedExternalSpeech): Promise<T> {
    const controller = new AbortController(); const isDefault = request.provider === undefined || request.engineRevision !== undefined && request.provider === this.effectiveProvider(settings)
    if (isDefault) this.defaultJobs.add(controller); const signal = request.signal ? AbortSignal.any([request.signal, controller.signal]) : controller.signal
    try { return await this.external.run({ ...request, signal }, settings, action, prepared) } finally { this.defaultJobs.delete(controller); controller.abort() }
  }
  private async streamPcmAudio(request: SpeechRequest, consume: (bytes: Uint8Array) => void | Promise<void>): Promise<void> {
    if (request.maxDurationMs !== undefined && (!Number.isFinite(request.maxDurationMs) || request.maxDurationMs <= 0)) throw new TtsProviderError('invalid-duration-limit', undefined, 400)
    const selected = this.resolveProvider(request)
    if (!selected.startsWith('external:')) {
      const controller = new AbortController(); const signal = request.signal ? AbortSignal.any([request.signal, controller.signal]) : controller.signal; this.controllers.add(controller)
      if (request.provider === undefined || request.engineRevision !== undefined && selected === this.currentProvider()) this.defaultJobs.add(controller)
      const timer = setTimeout(() => controller.abort(new TtsProviderError('tts-timeout')), this.current().requestTimeoutMs)
      try {
        signal.throwIfAborted(); const prepared = prepareSpeechRequest(this.current(), { ...request, provider: selected })
        const pcm = pcmConsumer(signal, () => this.current().maxWavAudioBytes, request.maxDurationMs, consume)
        await streamSynthesis(prepared.settings, prepared.text, signal, pcm.write, this.runtime)
        await pcm.finish()
      } finally { clearTimeout(timer); controller.abort(); this.controllers.delete(controller); this.defaultJobs.delete(controller) }
      return
    }
    return this.track(this.runExternal(request, this.current(), async (provider, text, signal, { state, options }) => {
      if (!provider.streamPcm) throw new TtsProviderError('streaming-model-unsupported', undefined, 409)
      const model = state.models?.find(model => model.id === (options.model ?? state.selection?.model))
      if (!(model?.streaming ?? state.streaming)) throw new TtsProviderError('streaming-model-unsupported', undefined, 409)
      const pcm = pcmConsumer(signal, () => this.current().maxWavAudioBytes, request.maxDurationMs, consume, true)
      const iterator = provider.streamPcm({ text, signal, ...options })[Symbol.asyncIterator]()
      try {
        while (true) {
          const chunk = await abortable(iterator.next(), signal)
          if (chunk.done) break
          await pcm.write(chunk.value)
        }
        await pcm.finish()
      } finally { void iterator.return?.().catch(() => {}) }
    }))
  }
  private track<T>(task: Promise<T>): Promise<T> { this.pending.add(task); void task.then(() => this.pending.delete(task), () => this.pending.delete(task)); return task }
  private effectiveProvider(settings: ResolvedTtsSettings): SpeechProviderId {
    return (this.useExternal ? this.external.id : undefined) ?? settings.provider
  }
  currentProvider() { return this.effectiveProvider(resolveTtsSettings(this.current())) }
  capabilities() {
    const settings = resolveTtsSettings(this.current())
    const fullCapabilities = speechCapabilities(settings)
    const state = this.external.state(settings)
    const engine = this.engineStateOf(settings, state, fullCapabilities)
    const publicSelection = (selection: NonNullable<SpeechEngineState['selection']>) => ({ model: selection.model, voice: selection.voice })
    const sanitizeExternal = (external: ExternalSpeechEngineState): ExternalSpeechEngineState => ({
      ...external,
      ...(external.selection ? { selection: publicSelection(external.selection) } : {}),
      ...(external.models ? { models: external.ready ? filterSelectedModels(external.models, external.selection?.model ?? '') : [] } : {}),
    })
    const publicEngine: SpeechEngineState = {
      ...(engine.provider.startsWith('external:') ? sanitizeExternal(engine as ExternalSpeechEngineState) : {
        ...engine,
        ...(engine.selection ? { selection: publicSelection(engine.selection) } : {}),
      }),
      ...(engine.external ? { external: sanitizeExternal(engine.external) } : {}),
    }
    const combined: SpeechCapabilities = !state
      ? fullCapabilities
      : {
        ...fullCapabilities,
        provider: engine.provider,
        formats: engine.provider === state.provider ? [...state.formats, 'silk' as const] : fullCapabilities.formats,
        providers: [...fullCapabilities.providers, {
          id: state.provider,
          configured: state.ready,
          ready: state.ready,
          ...(state.unavailableReason ? { unavailableReason: state.unavailableReason } : {}),
          selectedModel: state.selection?.model ?? state.modelName ?? '',
          selectedVoice: state.selection?.voice ?? state.voiceName ?? '',
          maxTextLength: state.maxTextLength,
          models: (state.models ?? []).map(model => ({
            id: model.id,
            voices: model.voices,
            customVoice: false,
            voiceDesign: false,
            speechInstruction: model.speechInstruction === true,
            audioTags: !!model.audioTags?.length,
            voiceRate: false,
            streaming: model.streaming === true,
            duplex: false,
          })),
        }],
      }
    return { ...filterExposedCapabilities(combined, settings), engine: publicEngine }
  }
  supportsAudioTags(): boolean {
    if (this.isExternalActive()) { const state = this.external.state(this.current()); return !!state?.models?.find(model => model.id === state.selection?.model)?.audioTags?.length }
    const settings = this.current(); return !!audioTagProvider(settings)
  }
  synthesize(request: SpeechRequest): Promise<SpeechAudio> { return this.track(this.synthesizeAudio(request)) }
  private validateDurationLimit(request: SpeechRequest, format: PreparedSpeechSynthesis['format']): void {
    if (request.maxDurationMs === undefined) return
    if (!Number.isFinite(request.maxDurationMs) || request.maxDurationMs <= 0) { throw new TtsProviderError('invalid-duration-limit', 'Invalid speech duration limit.', 400) }
    if (format === 'mp3') { throw new TtsProviderError('duration-unavailable', 'Use WAV or SILK when limiting speech duration.', 400) }
  }
  private checkDurationLimit(request: SpeechRequest, durationMs: number | undefined): void {
    if (request.maxDurationMs === undefined) return
    if (durationMs === undefined) { throw new TtsProviderError('duration-unavailable', 'Use WAV or SILK when limiting speech duration.', 400) }
    if (durationMs > request.maxDurationMs) { throw new TtsProviderError('speech-too-long', 'Speech exceeds the duration limit. Select a shorter passage.', 413) }
  }
  private async synthesizeAudio(request: SpeechRequest): Promise<SpeechAudio> {
    if (this.disposed) throw new TtsProviderError('speech-service-disposed')
    if (!request || typeof request !== 'object' || Array.isArray(request)) throw new TtsProviderError('invalid-request', undefined, 400)
    const current = resolveTtsSettings(this.current())
    const selected = this.resolveProviderOf(request, current)
    const selectedRequest = { ...request, provider: selected }
    if (selected.startsWith('external:')) {
      const prepared = this.external.prepare(selectedRequest, current)
      const snapshot = describeExternalSynthesis(prepared, request.format)
      checkSynthesisFingerprint(request, snapshot)
      this.validateDurationLimit(request, snapshot.format)
      const text = externalSpeechText(request, prepared)
      const audio = await this.audioRequests.run(request, text, snapshot, current, sharedSignal =>
        this.runExternal({ ...request, signal: sharedSignal }, current, async (provider, normalized, signal, { options }) => {
          const format = snapshot.format === 'silk' ? 'wav' : snapshot.format
          const result = await provider.synthesize({ text: normalized, format, signal, ...options })
          signal.throwIfAborted()
          if (!result || result.format !== format) throw new TtsProviderError('invalid-audio-format')
          const data = validateExternalAudio(result.data, format, completeAudioLimit(current, format))
          return this.finishAudio(request, snapshot, normalized, data, signal)
        }, prepared))
      this.checkDurationLimit(request, audio.durationMs)
      return audio
    }
    const { settings, snapshot } = this.builtinSynthesis.prepare(current, selectedRequest, this.external.revision)
    checkSynthesisFingerprint(request, snapshot)
    const text = prepareSpeechText(settings, request.text)
    validateSynthesisSettings(settings)
    this.validateDurationLimit(request, snapshot.format)
    const audio = await this.audioRequests.run(request, text, snapshot, settings, signal =>
      this.synthesizeBuiltin({ ...request, signal }, settings, snapshot, text))
    this.checkDurationLimit(request, audio.durationMs)
    return audio
  }
  private async finishAudio(request: SpeechRequest, snapshot: PreparedSpeechSynthesis, text: string, data: Buffer, signal: AbortSignal): Promise<SpeechAudio> {
    const { format, provider } = snapshot
    let durationMs: number | undefined
    if (format !== 'mp3') {
      const info = getWavFileInfo(data)
      const bytes = info.chunkInfo.filter(chunk => chunk.chunkId === 'data').reduce((size, chunk) => size + chunk.dataLength, 0)
      if (!Number.isFinite(info.fmt.bytesPerSec) || info.fmt.bytesPerSec <= 0) throw new TtsProviderError('invalid-audio-format')
      durationMs = bytes / info.fmt.bytesPerSec * 1000
      this.checkDurationLimit(request, durationMs)
    }
    if (format === 'silk') {
      const encoded = await encode(data, 0)
      signal.throwIfAborted()
      data = Buffer.from(encoded.data)
      durationMs = getDuration(encoded.data)
      this.checkDurationLimit(request, durationMs)
    }
    const contentType = format === 'silk' ? 'audio/silk' : format === 'wav' ? 'audio/wav' : 'audio/mpeg'
    return { data, text, provider, format, contentType, ...(durationMs === undefined ? {} : { durationMs }) }
  }
  private async synthesizeBuiltin(request: SpeechRequest, settings: ResolvedTtsSettings, snapshot: PreparedSpeechSynthesis, text: string): Promise<SpeechAudio> {
    const controller = new AbortController()
    const cancel = () => controller.abort(request.signal?.reason)
    request.signal?.throwIfAborted()
    request.signal?.addEventListener('abort', cancel, { once: true })
    this.controllers.add(controller)
    if (request.provider === undefined || request.engineRevision !== undefined) this.defaultJobs.add(controller)
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      if (!supportsDuplexTts(settings.provider)) timeout = setTimeout(() => controller.abort(new TtsProviderError('tts-timeout', 'Synthesis timed out.', 504)), settings.requestTimeoutMs)
      const data = await synthesizeCompleteAudio(settings, text, snapshot.format === 'silk' ? 'wav' : snapshot.format, controller, this.runtime)
      controller.signal.throwIfAborted()
      return await this.finishAudio(request, snapshot, text, data, controller.signal)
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
      const tags = external ? externalTags : audioTagProvider(settings) ? true : []
      let chunks: string[]
      try {
        chunks = request.splitLongText ? splitProviderText(text, limit, tags) : [text]
      } catch {
        throw new TtsProviderError('text-too-long', 'A tag or character exceeds the provider limit.', 413)
      }
      let result: SpeechDeliveryResult | undefined; const providerCapabilities = speechCapabilities(settings).providers.find(provider => provider.id === selected)
      const streaming = external ? external.models?.find(model => model.id === (request.model ?? external.selection?.model))?.streaming ?? external.streaming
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
    this.disposed = true; this.audioRequests.clear(); for (const controller of this.controllers) controller.abort(new TtsProviderError('speech-service-disposed', undefined, 503))
    this.builtinSynthesis.clear()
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
      const settings = resolveTtsSettings(config.current())
      const providers = Object.fromEntries(TTS_PROVIDERS.map(provider => {
        const enabled = isBuiltinProviderEnabled(settings, provider)
        return [provider, enabled && isSupportedTtsApiKey(ttsApiKey({ ...settings, provider }), provider)]
      })) as Record<TtsProvider, boolean>
      const models: Record<TtsProvider, string> = {
        xiaomi: settings.model,
        doubao: settings.doubaoModel,
        fish: settings.fishModel,
        breeze: settings.breezeModel,
      }
      return { maxAutoCharacters: settings.qqbotMaxAutoCharacters ?? 0, maxDurationMs: (settings.qqbotMaxDurationSeconds ?? 0) * 1000, voices: settings.qqbotVoices ?? [], providers, models }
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
