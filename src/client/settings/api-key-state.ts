import type { LocaleKey } from '../localization.js'

export type ApiKeyStatus = 'loading' | 'missing' | 'recognized' | 'unrecognized' | 'unavailable'
export type ApiKeyViewState = ApiKeyStatus | 'pending-save' | 'pending-invalid'
const PROVIDER_STATUS = {
  loading: 'settings.apiKeyLoading', unavailable: 'settings.apiKeyUnavailable',
  recognized: 'workbench.configured', missing: 'workbench.pendingConfig', unrecognized: 'settings.apiKeyUnsupportedSaved',
  'pending-save': 'settings.apiKeyPendingSave', 'pending-invalid': 'workbench.invalidKey',
} as const satisfies Record<ApiKeyViewState, LocaleKey>

export function providerStatus(enabled: boolean, status: ApiKeyViewState) {
  return {
    ready: enabled && status === 'recognized',
    label: enabled ? PROVIDER_STATUS[status] : 'workbench.disabledState' as const,
  }
}
