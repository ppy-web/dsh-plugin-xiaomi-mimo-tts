import { useCallback, useSyncExternalStore } from 'react'
import type { SelectableTtsProvider, TtsProvider } from '../../types/providers.js'
import type { ApiKeyStatus } from '../settings/api-key-state.js'
import { apiKeyStatusStore } from '../settings/api-key-status-store.js'
import { useEngineState } from '../use-engine-state.js'
import { engineStateStore, registeredExternalEngine } from '../engine-state.js'
export function invalidateApiKeyStatus(): void { if (!apiKeyStatusStore.hasHostStatuses()) apiKeyStatusStore.invalidate() }
export function useApiKeyStatus(active: boolean, provider: SelectableTtsProvider): ApiKeyStatus {
  const engine = useEngineState(); const external = provider === 'external' ? registeredExternalEngine() : null; active = active && provider !== 'external'
  const subscribe = useCallback((listener: () => void) => active ? apiKeyStatusStore.subscribe(provider as TtsProvider, listener) : () => {}, [active, provider])
  const getSnapshot = useCallback(() => active ? apiKeyStatusStore.getSnapshot(provider as TtsProvider) : 'loading', [active, provider])
  const status = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return provider === 'external' ? engine.status !== 'ready' || !external ? 'unavailable' : external.ready ? 'recognized' : 'missing' : status
}
export function useApiKeySupported(active: boolean, provider: SelectableTtsProvider = 'xiaomi'): boolean | null {
  const status = useApiKeyStatus(active, provider)
  // Engine and credential events arrive independently. A ready engine for
  // this provider takes precedence over a stale negative credential snapshot.
  const view = engineStateStore.getSnapshot()
  if (active && view.status === 'ready' && view.engine?.provider === provider && view.engine.ready) return true
  return status === 'loading' || status === 'unavailable' ? null : status === 'recognized'
}
