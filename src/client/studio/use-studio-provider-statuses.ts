import { useCallback, useSyncExternalStore } from 'react'
import { TTS_PROVIDERS } from '../../types/providers.js'
import type { TtsProvider } from '../../types/providers.js'
import type { StudioRole, StudioRoleProvider } from '../../types/studio.js'
import type { ApiKeyStatus } from '../settings/api-key-state.js'
import { apiKeyStatusStore } from '../settings/api-key-status-store.js'
import { registeredExternalEngine } from '../engine-state.js'
import { useEngineState } from '../use-engine-state.js'

export type StudioProviderKeyMap = Record<TtsProvider, ApiKeyStatus>

export interface StudioProviderAvailability {
  available: boolean
  reasonKey: 'studio.roles.apiKeyMissing' | 'studio.roles.apiKeyUnrecognized' | 'studio.roles.keyStatusLoading'
    | 'studio.roles.keyStatusUnavailable' | 'studio.roles.mossDisabled' | 'studio.roles.externalUnavailable'
    | null
}

export interface StudioRoleAvailability {
  available: boolean
  reasonKey: StudioProviderAvailability['reasonKey'] | 'studio.roles.disabled'
}

function useSingleKeyStatus(active: boolean, provider: TtsProvider): ApiKeyStatus {
  const subscribe = useCallback(
    (listener: () => void) => (active ? apiKeyStatusStore.subscribe(provider, listener) : () => {}),
    [active, provider],
  )
  const getSnapshot = useCallback(
    () => (active ? apiKeyStatusStore.getSnapshot(provider) : 'loading'),
    [active, provider],
  )
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** Observe API key recognition status for the built-in cloud TTS providers simultaneously. */
export function useStudioProviderKeyStatuses(active = true): StudioProviderKeyMap {
  useEngineState()
  const xiaomi = useSingleKeyStatus(active, 'xiaomi')
  const doubao = useSingleKeyStatus(active, 'doubao')
  const fish = useSingleKeyStatus(active, 'fish')
  const breeze = useSingleKeyStatus(active, 'breeze')
  return { xiaomi, doubao, fish, breeze }
}

/** Determine whether a Studio role's voice engine is ready to use, or disabled due to missing API key / engine. */
export function resolveStudioProviderAvailability(
  provider: StudioRoleProvider,
  keyStatuses: StudioProviderKeyMap,
  mossEnabled: boolean,
): StudioProviderAvailability {
  if (provider === 'moss') {
    return mossEnabled
      ? { available: true, reasonKey: null }
      : { available: false, reasonKey: 'studio.roles.mossDisabled' }
  }
  if (provider.startsWith('external:')) {
    const ext = registeredExternalEngine()
    return ext && ext.provider === provider && ext.ready
      ? { available: true, reasonKey: null }
      : { available: false, reasonKey: 'studio.roles.externalUnavailable' }
  }
  if (TTS_PROVIDERS.includes(provider as TtsProvider)) {
    const status = keyStatuses[provider as TtsProvider]
    if (status === 'missing') {
      return {
        available: false,
        reasonKey: 'studio.roles.apiKeyMissing',
      }
    }
    if (status === 'unrecognized') return { available: false, reasonKey: 'studio.roles.apiKeyUnrecognized' }
    if (status === 'loading') return { available: false, reasonKey: 'studio.roles.keyStatusLoading' }
    if (status === 'unavailable') return { available: false, reasonKey: 'studio.roles.keyStatusUnavailable' }
    return { available: true, reasonKey: null }
  }
  return { available: false, reasonKey: 'studio.roles.apiKeyMissing' }
}

export function resolveStudioRoleAvailability(
  role: StudioRole,
  keyStatuses: StudioProviderKeyMap,
  mossEnabled: boolean,
): StudioRoleAvailability {
  if (role.provider.startsWith('external:')) {
    const external = registeredExternalEngine()
    if (!external || (external.configurationId !== undefined && role.configurationId !== external.configurationId)
      || (external.models && !external.models.some(model => model.id === role.model && model.voices.some(voice => voice.id === role.voice)))) {
      return { available: false, reasonKey: 'studio.roles.externalUnavailable' }
    }
  }
  return role.enabled === false
    ? { available: false, reasonKey: 'studio.roles.disabled' }
    : resolveStudioProviderAvailability(role.provider, keyStatuses, mossEnabled)
}
