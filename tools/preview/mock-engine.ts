import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ExternalSpeechEngineState, SpeechEngineState } from '../../src/host-api.js'
import { resolveTtsSettings } from '../../src/utils/settings.js'
import type { TtsSettings } from '../../src/types/settings.js'
import { engineStateStore } from '../../src/client/engine-state.js'

function externalFixture(mode: string): ExternalSpeechEngineState {
  const adapter = mode === 'adapter'
  return {
    provider: 'external:demo-tone', revision: 1,
    name: adapter ? 'SenseAudio · 预览演示' : '外部测试音（非语音）', ready: mode !== 'unready',
    formats: ['wav'], maxTextLength: 1000, streaming: mode === 'pcm',
    ...(adapter ? { configurable: true, configurationId: 'senseaudio',
      configurations: [{ id: 'senseaudio', name: 'SenseAudio · 预览演示' }, { id: 'backup', name: '备用服务商 · 预览演示' }],
      selection: { model: 'sensenova-tts-2.0', voice: 'female_0033_b', speechInstruction: '' },
      models: ['sensenova-tts-2.0', 'senseaudio-tts-1.5-260319'].map(id => ({ id, name: id, streaming: false, speechInstruction: false,
        voices: [{ id: 'female_0033_b', name: '女声 · 预览演示' }, { id: 'male_0004_a', name: '男声 · 预览演示' }], audioTags: [{ value: '<break time=500>', name: 'Pause' }] })) } : {}),
  }
}

/** Simulate a registered adapter without changing real DSH configuration. */
export class PreviewExternalTakeover {
  private readonly listeners = new Set<() => void>()
  private readonly offSettings: () => void
  private enabled: boolean
  private external: ExternalSpeechEngineState

  constructor(private readonly scope: ConfigForm<TtsSettings>, mode: string | null) {
    this.enabled = Boolean(mode)
    this.external = externalFixture(mode || 'adapter')
    const settings = resolveTtsSettings(scope.getSnapshot().value)
    const external = this.enabled && settings.acceptExternalProviders ? this.external : undefined
    engineStateStore.accept(external ? { ...(settings.useExternalProvider ? external : this.builtin(1)), external } : this.builtin(1))
    this.offSettings = scope.subscribe(this.sync)
  }

  getSnapshot = (): boolean => this.enabled
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  set = (enabled: boolean): void => {
    if (this.enabled === enabled) return
    this.enabled = enabled
    if (enabled) void this.scope.set('useExternalProvider', true)
    this.sync()
    for (const listener of this.listeners) listener()
  }
  dispose(): void {
    this.offSettings()
    this.listeners.clear()
  }

  private builtin(revision: number): SpeechEngineState {
    const settings = resolveTtsSettings(this.scope.getSnapshot().value)
    return { provider: settings.provider, name: settings.provider, revision,
      ready: true, formats: ['mp3', 'wav'], maxTextLength: settings.maxTextLength, streaming: true }
  }

  private sync = (): void => {
    const current = engineStateStore.getSnapshot().engine
    if (!current) return
    if (current.external) this.external = current.external
    else if (current.provider.startsWith('external:')) this.external = current as ExternalSpeechEngineState
    const settings = resolveTtsSettings(this.scope.getSnapshot().value)
    const revision = current.revision + 1
    const external = this.enabled && settings.acceptExternalProviders ? { ...this.external, revision } : undefined
    const next = external && settings.useExternalProvider ? { ...external, external } : { ...this.builtin(revision), ...(external ? { external } : {}) }
    const withoutRevision = (state: SpeechEngineState) => JSON.stringify({ ...state, revision: 0, external: state.external ? { ...state.external, revision: 0 } : undefined })
    if (withoutRevision(current) !== withoutRevision(next)) engineStateStore.accept(next)
  }
}
