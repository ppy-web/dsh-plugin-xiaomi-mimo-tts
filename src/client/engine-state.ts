import type { ExternalSpeechEngineState, ExternalSpeechSelection, SpeechEngineState } from '../host-api.js'
import type { ResolvedTtsSettings } from '../types/settings.js'
import { splitProviderText } from '../text/split-provider-text.js'
import { prepareExternalTtsText, supportsRealtimeTts } from './shared.js'
import { TTS_API_KEY_STATUS_EVENT, TTS_ENGINE_EVENTS_ROUTE, TTS_ENGINE_STATE_ROUTE } from '../constants.js'
import { hostRoute } from './host-route.js'
export interface EngineView { status: 'inactive' | 'connecting' | 'ready' | 'unknown'; engine: SpeechEngineState | null }
export class EngineStateStore {
  private view: EngineView = { status: 'inactive', engine: null }; private readonly listeners = new Set<() => void>(); getSnapshot = (): EngineView => this.view
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private publish(status: EngineView['status'], engine = this.view.engine): void {
    if (this.view.status === status && this.view.engine?.revision === engine?.revision) return; this.view = { status, engine }; for (const listener of this.listeners) listener()
  }
  start(acceptCredentials?: (value: unknown) => void): () => void {
    this.publish('connecting'); let disposed = false; let refreshing: AbortController | null = null; const source = new EventSource(`${hostRoute(TTS_ENGINE_EVENTS_ROUTE)}?changes=1`)
    if (acceptCredentials) source.addEventListener(TTS_API_KEY_STATUS_EVENT, event => {
      if (disposed) return; try { acceptCredentials(JSON.parse((event as MessageEvent<string>).data)) } catch { /* Retain the last valid status. */ }
    })
    let retry: ReturnType<typeof setTimeout> | undefined
    const refresh = async (): Promise<void> => {
      clearTimeout(retry)
      refreshing?.abort(); const controller = new AbortController(); refreshing = controller
      try {
        const response = await fetch(hostRoute(TTS_ENGINE_STATE_ROUTE), { signal: controller.signal, cache: 'no-store' }); if (!response.ok) throw new Error('engine-state-unavailable')
        const state = await response.json() as SpeechEngineState; if (!disposed && !controller.signal.aborted) this.accept(state)
      } catch {
        if (disposed || controller.signal.aborted) return
        this.publish('unknown')
        retry = setTimeout(() => { void refresh() }, 2500)
      } finally {
        if (refreshing === controller) refreshing = null
      }
    }
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    const clearReconnectTimer = (): void => { if (reconnectTimer !== null) { clearTimeout(reconnectTimer); reconnectTimer = null } }
    source.onopen = clearReconnectTimer
    source.onmessage = event => {
      if (disposed) return
      clearReconnectTimer()
      try {
        const { revision } = JSON.parse(event.data)
        if (this.view.status === 'ready' && revision === this.view.engine?.revision && !refreshing) return
      } catch { /* Refresh from the authoritative endpoint. */ }
      void refresh()
    }
    source.onerror = () => {
      clearTimeout(retry)
      refreshing?.abort(); if (disposed) return
      const connecting = typeof EventSource !== 'undefined' && typeof EventSource.CONNECTING === 'number' && source.readyState === EventSource.CONNECTING
      if (connecting) {
        if (reconnectTimer === null) { reconnectTimer = setTimeout(() => { reconnectTimer = null; if (!disposed) { acceptCredentials?.(null); this.publish('unknown') } }, 3000) } return
      }
      clearReconnectTimer(); acceptCredentials?.(null); this.publish('unknown')
    }
    return () => { disposed = true; clearTimeout(retry); clearReconnectTimer(); refreshing?.abort(); source.close(); acceptCredentials?.(null); this.publish('inactive', null) }
  }
  accept(state: SpeechEngineState): void {
    if (!state || !Number.isSafeInteger(state.revision) || typeof state.provider !== 'string' || typeof state.ready !== 'boolean' || typeof state.name !== 'string' || !Array.isArray(state.formats) || !state.formats.includes('wav')
      || !Number.isSafeInteger(state.maxTextLength) || state.maxTextLength < 1 || typeof state.streaming !== 'boolean'
      || (state.external !== undefined && (!state.external || typeof state.external.provider !== 'string' || !state.external.provider.startsWith('external:')
        || typeof state.external.name !== 'string' || typeof state.external.ready !== 'boolean' || !Array.isArray(state.external.formats)
        || !state.external.formats.includes('wav') || !Number.isSafeInteger(state.external.maxTextLength) || state.external.maxTextLength < 1
        || typeof state.external.streaming !== 'boolean' || !Number.isSafeInteger(state.external.revision)))) { this.publish('unknown'); return }
    this.publish('ready', state)
  }
}
export const engineStateStore = new EngineStateStore()
export const externalEngine = (): SpeechEngineState | null => { const state = engineStateStore.getSnapshot().engine; return state?.provider.startsWith('external:') ? state : null }
export const registeredExternalEngine = (): ExternalSpeechEngineState | null => {
  const state = engineStateStore.getSnapshot().engine; return state?.external ?? (state?.provider.startsWith('external:') ? state as ExternalSpeechEngineState : null)
}
export function activeEngineKey(): string {
  const state = engineStateStore.getSnapshot().engine
  return JSON.stringify(state && { provider: state.provider, ready: state.ready, selection: state.selection, configurationId: state.configurationId, streaming: state.streaming, maxTextLength: state.maxTextLength })
}
export const engineSupportsRealtime = (settings: ResolvedTtsSettings): boolean => externalEngine()?.streaming ?? supportsRealtimeTts(settings)
function externalAudioTags(selection?: ExternalSpeechSelection, engine = externalEngine()) {
  return engine?.models?.find(model => model.id === (selection?.model ?? engine.selection?.model))?.audioTags ?? []
}
export const externalText = (text: string, selection?: ExternalSpeechSelection, engine = externalEngine()): string => prepareExternalTtsText(text, externalAudioTags(selection, engine).map(tag => tag.value))
export const externalFallbackText = (text: string, selection?: ExternalSpeechSelection, prepared = false, engine = externalEngine()): string => {
  for (const tag of externalAudioTags(selection, engine)) text = text.split(tag.value).join(' '); return prepared ? text.replace(/\s+/gu, ' ').trim() : prepareExternalTtsText(text)
}
export const engineText = (text: string, builtin: () => string): string => externalEngine() ? externalText(text) : builtin()
export const engineMaxTextLength = (fallback = 12000): number => Math.min(engineStateStore.getSnapshot().engine?.maxTextLength ?? fallback, fallback)
export const engineCanRequest = (): boolean => ['inactive', 'ready'].includes(engineStateStore.getSnapshot().status)
export function splitExternalText(text: string, maximum = engineMaxTextLength(), selection?: ExternalSpeechSelection, prepared = false, engine = externalEngine()): string[] {
  const source = prepared ? text : externalText(text, selection, engine)
  const limit = Math.min(maximum, engine?.maxTextLength ?? maximum)
  return splitProviderText(source, limit, externalAudioTags(selection, engine).map(tag => tag.value))
}
export function speechRequestBody(body: { text: string; format?: 'wav' | 'mp3'; [key: string]: unknown }, selection?: ExternalSpeechSelection, explicitExternal?: SpeechEngineState | null): Record<string, unknown> {
  const view = engineStateStore.getSnapshot(); if (!engineCanRequest()) throw new Error('speech-engine-unavailable')
  const engine = explicitExternal === undefined ? externalEngine() : explicitExternal
  if (engine) return { text: body.text, provider: engine.provider, engineRevision: engine.revision,
    ...(selection ? { model: selection.model, voice: selection.voice, speechInstruction: selection.speechInstruction ?? '' } : {}),
    ...(body.format === undefined ? {} : { format: engine.formats.includes(body.format) ? body.format : 'wav' }) }
  return { ...body, ...(view.engine ? { engineRevision: view.engine.revision } : {}) }
}
