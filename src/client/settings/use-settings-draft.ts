import { availableTtsProviders, TTS_PROVIDERS, type SelectableTtsProvider, type TtsProvider } from '../../types/providers.js'
import { useExternalSelection } from './external-selection.js'
import { useEffect, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { isSupportedTtsApiKey, resolveTtsSettings, type TtsSettings } from '../shared.js'
import { saveSettingsDraft, validateSettingsDraft, EDITABLE_SETTING_FIELDS, SaveSettingsError } from './save-settings.js'
import { EMPTY_DRAFT, conflictingDraftFields, draftFieldDirty, editDraft, hasLayerField, hasPendingOpenApiToken, hasPendingProviderKey, isApiKeyField, pruneDraftEdits, type DraftSettings } from './draft.js'
import { useOpenApiTokenStatus } from './api-key-status-store.js'
import { useEngineState } from '../use-engine-state.js'
import { registeredExternalEngine } from '../engine-state.js'
import { invalidateApiKeyStatus, useApiKeyStatus } from '../conversation/api-key-status.js'
import type { LocaleKey, Translate } from '../localization.js'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { PreviewPlayer } from '../playback/preview-player.js'
import { isRecord, resolvedSettingsSnapshot, useSettingsSlice } from './scope.js'
import { CALL_FIELDS, type CallField } from './call-fields.js'
import { withSidebarLoading } from './sidebar-loading.js'
import type { SnapshotSource } from '../plugin-activity.js'
import type { DraftChanges, EditableSettingField, SettingField } from './types.js'

export function shouldOpenFeatureGuide(field: EditableSettingField, previous: boolean, next: unknown): boolean { return field === 'showFeatureGuide' && previous === false && next === true }

const layerSettings = (value: unknown): TtsSettings | undefined => isRecord(value) ? value as TtsSettings : undefined
export function pickSettings<K extends EditableSettingField>(settings: DraftSettings, fields: readonly K[]): Pick<DraftSettings, K> {
  return Object.fromEntries(fields.map(field => [field, settings[field]])) as Pick<DraftSettings, K>
}
function selectCardSettings(snapshot: ConfigFormSnapshot<TtsSettings>) {
  const values = pickSettings(resolvedSettingsSnapshot(snapshot), EDITABLE_SETTING_FIELDS)
  return { ...values, status: snapshot.status, writable: snapshot.writable, overrides: EDITABLE_SETTING_FIELDS.filter(field => hasLayerField(snapshot.user, field)) }
}

const API_KEY_VIEW_KEYS: Record<string, LocaleKey> = {
  loading: 'settings.apiKeyLoading', missing: 'settings.apiKeyMissing', unrecognized: 'settings.apiKeyUnsupportedSaved', unavailable: 'settings.apiKeyUnavailable', 'pending-save': 'settings.apiKeyPendingSave',
}

interface SettingsDraftOptions {
  scope: ConfigForm<TtsSettings>
  t: Translate
  previewPlayer: PreviewPlayer
  pluginChanges: SnapshotSource<boolean>
  onSidebarChange: ((mounted: boolean) => void) | undefined
  onDirtyChange: (dirty: boolean) => void
  discardRef: RefObject<(() => void) | null>
}

export function useSettingsDraft(options: SettingsDraftOptions) {
  const { scope, t, previewPlayer, pluginChanges, onSidebarChange, onDirtyChange, discardRef } = options
  useEngineState()
  const registeredExternal = registeredExternalEngine()
  const externalDraft = useExternalSelection(registeredExternal)
  const snapshot = useSettingsSlice(scope, selectCardSettings)
  const changing = useSyncExternalStore(pluginChanges.subscribe, pluginChanges.getSnapshot, pluginChanges.getSnapshot)
  const writable = snapshot.writable && !changing
  const [edits, setEdits] = useState(EMPTY_DRAFT)
  const { changes, keys: apiKeys } = edits
  const draft = useMemo(() => ({ ...snapshot, ...edits.values }), [snapshot, edits.values])
  const externalAvailable = registeredExternal !== null && draft.acceptExternalProviders
  const effectiveProvider: SelectableTtsProvider = externalAvailable && draft.useExternalProvider ? 'external' : draft.provider
  const external = effectiveProvider === 'external' ? registeredExternal : null
  const { provider, doubaoEnabled, fishEnabled, breezeEnabled, mossEnabled, localVoiceEngine } = draft
  // The credential being edited is independent of the voice selected for playback.
  const [configuring, setConfiguring] = useState<TtsProvider | null>(null)
  const keyProvider = configuring ?? provider
  const apiKey = apiKeys[keyProvider]
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  const [saveError, setSaveError] = useState<'api-key-rejected' | 'host-rejected' | 'unknown' | null>(null)
  const saveInFlight = useRef(false)
  const [callConflict, setCallConflict] = useState<{ field: CallField; mine: unknown; saved: unknown } | null>(null)
  const apiKeyStatus = useApiKeyStatus(snapshot.status === 'ready' && !changing, keyProvider)
  const openApiStatus = useOpenApiTokenStatus(snapshot.status === 'ready' && !changing)
  const [lastSavedOpenApiToken, setLastSavedOpenApiToken] = useState('')
  const hasOverride = (field: EditableSettingField): boolean => snapshot.overrides.includes(field)
  const fieldOverridden = (field: EditableSettingField): boolean => {
    const c = changes[field]
    return c ? c.kind === 'set' : hasOverride(field)
  }
  const raw = scope.getSnapshot().value
  const fieldDirty = (field: EditableSettingField): boolean => draftFieldDirty(changes[field], draft[field], raw?.[field] ?? snapshot[field], hasOverride(field))
  const pendingKeys: Partial<Record<TtsProvider, 'pending-save' | 'pending-invalid'>> = {}
  for (const id of TTS_PROVIDERS) {
    if (hasPendingProviderKey(changes, apiKeys, id)) pendingKeys[id] = isSupportedTtsApiKey(apiKeys[id], id) ? 'pending-save' : 'pending-invalid'
  }
  const apiKeyDirty = Object.keys(pendingKeys).length > 0
  const openApiToken = edits.openApiToken ?? '', openApiPendingClear = changes.openApiToken?.kind === 'clear'
  const openApiDirty = hasPendingOpenApiToken(changes, edits.openApiToken, openApiStatus === 'recognized')
  const dirty = (Object.keys(changes) as SettingField[]).some(f => f !== 'openApiToken' && !isApiKeyField(f) && fieldDirty(f)) || apiKeyDirty || openApiDirty || externalDraft.dirty
  useEffect(() => { onDirtyChange(dirty) }, [dirty, onDirtyChange])
  const validationError = external ? null : validateSettingsDraft(draft)
  const apiKeyViewState = pendingKeys[keyProvider] ?? apiKeyStatus
  const apiKeyMessage = t(apiKeyViewState === 'recognized'
    ? (keyProvider === 'doubao' ? 'settings.doubaoKeyConfigured' : 'settings.apiKeyRecognized')
    : (API_KEY_VIEW_KEYS[apiKeyViewState] ?? 'settings.apiKeyUnsupported'))
  const apiKeyInvalid = apiKeyViewState === 'pending-invalid' || apiKeyViewState === 'unrecognized'

  useEffect(() => {
    if (state !== 'saved' || dirty) return
    const timer = setTimeout(() => { setState(current => current === 'saved' ? 'idle' : current) }, 2400)
    return () => { clearTimeout(timer) }
  }, [state, dirty])

  const clearSaveMessage = (): void => {
    setState(c => c === 'saving' ? c : 'idle')
    setSaveError(null)
  }
  const edit = (values: Partial<DraftSettings>, kind: 'set' | 'clear' = 'set'): void => {
    const host = scope.getSnapshot(), accepted = resolvedSettingsSnapshot(host)
    const saving = saveInFlight.current
    setEdits(current => editDraft(current, values, kind, { accepted: field => field.startsWith('voiceCall') ? accepted[field] : host.value?.[field] ?? accepted[field], overridden: field => hasLayerField(host.user, field) }, saving))
    clearSaveMessage()
  }
  const resetField = (field: EditableSettingField): void => {
    previewPlayer.stop()
    const base = resolveTtsSettings(layerSettings(scope.getSnapshot().base))
    const next = field === 'provider' && !availableTtsProviders(doubaoEnabled, fishEnabled, breezeEnabled).includes(base.provider) ? 'xiaomi'
      : field === 'localVoiceEngine' && !mossEnabled ? 'browser' : base[field]
    edit({ [field]: next }, 'clear')
    if (field === 'mossEnabled' && !base.mossEnabled && localVoiceEngine === 'moss') edit({ localVoiceEngine: 'browser' })
  }
  const discard = (): void => {
    externalDraft.discard()
    setEdits(EMPTY_DRAFT)
    previewPlayer.stop()
    setCallConflict(null)
    clearSaveMessage()
  }
  useImperativeHandle(discardRef, () => discard)
  const save = async (sidebar?: boolean): Promise<void> => {
    if (!writable || pluginChanges.getSnapshot() || saveInFlight.current) return
    const current = resolvedSettingsSnapshot(scope.getSnapshot())
    const [field] = conflictingDraftFields(edits, CALL_FIELDS, key => current[key], key => draft[key])
    if (field) {
      setCallConflict({ field, mine: draft[field], saved: current[field] })
      return
    }
    saveInFlight.current = true
    setState('saving')
    setSaveError(null)
    try {
      const commit = async (): Promise<void> => {
        const nextDraft = sidebar === undefined ? draft : { ...draft, showInSidebar: sidebar }
        const nextChanges: DraftChanges = sidebar === undefined ? changes : { ...changes, showInSidebar: { kind: 'set' } }
        await externalDraft.save()
        await saveSettingsDraft(scope, nextDraft, nextChanges, apiKeys, external !== null, openApiToken, edits.baselines)
        if (nextChanges.openApiToken?.kind === 'set' && openApiToken.trim()) setLastSavedOpenApiToken(openApiToken.trim())
        else if (nextChanges.openApiToken?.kind === 'clear') setLastSavedOpenApiToken('')
        if (apiKeyDirty && previewPlayer.getView().status === 'error') previewPlayer.stop()
        if (apiKeyDirty || openApiDirty) invalidateApiKeyStatus()
        setEdits(current => pruneDraftEdits(current, changes))
        setState('saved')
        if (sidebar !== undefined) onSidebarChange?.(sidebar)
      }
      if (sidebar === undefined) await commit()
      else await withSidebarLoading(sidebar, t, commit)
    } catch (error) {
      const latest = resolvedSettingsSnapshot(scope.getSnapshot())
      const [conflict] = conflictingDraftFields(edits, CALL_FIELDS, key => latest[key], key => draft[key])
      if (conflict) {
        setCallConflict({ field: conflict, mine: draft[conflict], saved: latest[conflict] })
        setState('idle')
        return
      }
      const code = error instanceof SaveSettingsError ? error.code : null
      setSaveError(code === 'api-key-rejected' || code === 'host-rejected' ? code : 'unknown')
      setState('failed')
    } finally { saveInFlight.current = false }
  }

  return {
    snapshot, changing, writable, draft, changes, apiKeys, externalDraft, effectiveProvider, externalAvailable, registeredExternal, external,
    configuring, setConfiguring, keyProvider, apiKey, pendingKeys, apiKeyMessage, apiKeyStatus, apiKeyViewState, apiKeyInvalid,
    openApiStatus, openApiToken, openApiPendingClear, lastSavedOpenApiToken, setLastSavedOpenApiToken,
    state, saveError, dirty, validationError, fieldOverridden, callConflict, setCallConflict,
    edit, setEdits, resetField, save, discard, clearSaveMessage,
  }
}
