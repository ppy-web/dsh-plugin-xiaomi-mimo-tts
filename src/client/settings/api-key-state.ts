export type ApiKeyStatus = 'loading' | 'missing' | 'recognized' | 'unrecognized' | 'unavailable'
export type ApiKeyViewState = ApiKeyStatus | 'pending-save' | 'pending-invalid'
export function resolveApiKeyViewState(
  draft: string,
  draftRecognized: boolean,
  savedStatus: ApiKeyStatus,
  change: 'set' | undefined,
): ApiKeyViewState { if (change === 'set' && draft.trim().length > 0) { return draftRecognized ? 'pending-save' : 'pending-invalid' } return savedStatus }
