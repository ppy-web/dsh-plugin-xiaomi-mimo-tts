import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SpeechSynthesisService } from '../host-api.js'
import type { QqbotVoice } from '../types/qqbot-voice.js'
import { TTS_VOICES } from '../types/models.js'
import { doubaoVoiceMatchesModel } from '../doubao-voices.js'
import { BREEZE_TTS_MODELS, DOUBAO_TTS_MODELS, FISH_TTS_MODELS } from '../types/providers.js'
import type { QqIdentityReader } from './qqbot-identity.js'
import type { SessionVoiceResolution } from './session-speech.js'
import { QqVoiceStore } from './qqbot-voice-store.js'
import { TtsProviderError } from './provider-error.js'
export interface QqVoiceInput { action: 'list' | 'status' | 'select' | 'reset'; scope?: 'turn' | 'conversation'; voiceId?: string }
export class QqVoices {
  private readonly turns = new WeakMap<Agent, { turn: number; voiceId: string | null }>()
  constructor(
    private readonly store: QqVoiceStore,
    private readonly identity: QqIdentityReader,
    private readonly speech: SpeechSynthesisService,
    private readonly voices: () => readonly QqbotVoice[],
    private readonly admitted: (agent: Agent, turn: number) => boolean,
    private readonly providerAvailable: (provider: QqbotVoice['provider']) => boolean = () => true,
    private readonly modelAvailable: (provider: QqbotVoice['provider'], model: string) => boolean = () => true,
  ) {}
  private async route(agent: Agent, signal: AbortSignal): Promise<string> {
    const route = await this.identity.inspect(agent.id, signal); if (route.kind !== 'qqbot') throw new TtsProviderError('qqbot-identity-unavailable'); return route.identity.key
  }
  private selection(voice: QqbotVoice): SessionVoiceResolution {
    const selection: NonNullable<SessionVoiceResolution['selection']> = { provider: voice.provider, model: voice.model }
    if (voice.provider === 'xiaomi' && voice.model === 'mimo-v2.5-tts-voicedesign') selection.voiceDesignPrompt = voice.voiceDesignPrompt; else selection.voice = voice.voice
    if (voice.provider === 'xiaomi' && voice.model === 'mimo-v2.5-tts' && !TTS_VOICES.includes(voice.voice as typeof TTS_VOICES[number])) return { selection, fallback: true }
    if (voice.provider === 'xiaomi' && !['mimo-v2.5-tts', 'mimo-v2.5-tts-voicedesign'].includes(voice.model)
      || voice.provider === 'doubao' && (!DOUBAO_TTS_MODELS.includes(voice.model as typeof DOUBAO_TTS_MODELS[number]) || !doubaoVoiceMatchesModel(voice.model, voice.voice))
      || voice.provider === 'fish' && !FISH_TTS_MODELS.includes(voice.model as typeof FISH_TTS_MODELS[number])
      || voice.provider === 'breeze' && !BREEZE_TTS_MODELS.includes(voice.model as typeof BREEZE_TTS_MODELS[number])) return { selection, fallback: true }
    if (voice.provider.startsWith('external:')) {
      const state = this.speech.engineState(); const engine = state.external ?? (state.provider.startsWith('external:') ? state : undefined)
      const model = engine?.models?.find(item => item.id === voice.model)
      if (!engine || engine.provider !== voice.provider || !engine.ready || (engine.configurationId ?? '') !== voice.configurationId || !engine.selection || engine.selection.model !== voice.model || !model?.voices.some(item => item.id === voice.voice)) return { selection, fallback: true }
      return { selection, externalInstructions: { supported: model.speechInstruction === true, ...(model.instructions ? { allowed: model.instructions.map(item => item.id) } : {}), clearSaved: engine.selection.model !== voice.model } }
    }
    return this.providerAvailable(voice.provider) && this.modelAvailable(voice.provider, voice.model) ? { selection } : { selection, fallback: true }
  }
  catalog(): Array<Pick<QqbotVoice, 'id' | 'name' | 'provider' | 'model'>> {
    return this.voices().filter(voice => !this.selection(voice).fallback) .map(({ id, name, provider, model }) => ({ id, name, provider, model }))
  }
  async resolve(agent: Agent, turn: number, signal: AbortSignal): Promise<SessionVoiceResolution | undefined> {
    const key = await this.route(agent, signal); const override = this.turns.get(agent); let id: string | null
    try { id = override?.turn === turn ? override.voiceId : await this.store.load(key) } catch (error) { signal.throwIfAborted(); return { fallback: true } } signal.throwIfAborted()
    if (!id) return undefined; const voice = this.voices().find(item => item.id === id); return voice ? this.selection(voice) : { fallback: true }
  }
  async execute(agent: Agent, turn: number, input: QqVoiceInput, signal: AbortSignal): Promise<Record<string, unknown>> {
    if (!input || !['list', 'status', 'select', 'reset'].includes(input.action)) throw new TtsProviderError('qqbot-voice-invalid')
    if (!this.admitted(agent, turn)) throw new TtsProviderError('qqbot-voice-unavailable'); const key = await this.route(agent, signal)
    const validate = async (): Promise<void> => {
      signal.throwIfAborted(); if (!this.admitted(agent, turn) || await this.route(agent, signal) !== key) throw new TtsProviderError('qqbot-identity-unavailable')
    }
    await validate(); const available = this.voices().filter(voice => !this.selection(voice).fallback); if (input.action === 'list') return { voices: this.catalog() }
    if (input.action === 'status') {
      const override = this.turns.get(agent); const id = override?.turn === turn ? override.voiceId : await this.store.load(key); await validate()
      const voice = available.find(item => item.id === id)
      return { voiceId: id, name: voice?.name ?? null, scope: override?.turn === turn ? 'turn' : 'conversation', available: !id || !!voice && !this.selection(voice).fallback }
    }
    if (input.scope !== 'turn' && input.scope !== 'conversation') throw new TtsProviderError('qqbot-voice-invalid'); const id = input.action === 'reset' ? null : input.voiceId
    if (id !== null && (typeof id !== 'string' || !available.some(item => item.id === id))) throw new TtsProviderError('qqbot-voice-not-selected')
    if (input.scope === 'turn') this.turns.set(agent, { turn, voiceId: id }); else { await this.store.save(key, id, signal, validate); this.turns.delete(agent) }
    return { voiceId: id, scope: input.scope, name: available.find(item => item.id === id)?.name ?? null }
  }
  release(agent: Agent): void { this.turns.delete(agent) }
  async dispose(): Promise<void> { await this.store.drain() }
}
