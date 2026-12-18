import { availableTtsProviders, TTS_PROVIDERS, TTS_PROVIDER_SWITCH, type SelectableTtsProvider } from '../../types/providers.js'
import type { StudioRoleProvider } from '../../types/studio.js'
import { useExternalSelection } from './external-selection.js'
import { memo, useCallback, useDeferredValue, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement, type RefObject } from 'react'
import { Button, Modal, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { RiSwitchFill } from '../icons.js'
import { DOUBAO_VOICE_PRESETS, TTS_VOICE_DESIGN_PRESETS, fishVoiceLabel, breezeVoiceLabel, getSoundEffectsModeFlags, isSupportedTtsApiKey, resolveSoundEffectsScope, resolveTtsSettings, type TtsSettings, type SoundEffectsScope } from '../shared.js'
import { saveSettingsDraft, validateSettingsDraft, EDITABLE_SETTING_FIELDS, SaveSettingsError } from './save-settings.js'
import { API_KEY_BY_PROVIDER, API_KEY_STATE, EMPTY_DRAFT, conflictingDraftFields, draftFieldDirty, editApiKeyDraft, editDraft, editOpenApiTokenDraft, hasLayerField, hasPendingOpenApiToken, hasPendingProviderKey, isApiKeyField, pruneDraftEdits, type ApiKeyField, type DraftSettings } from './draft.js'
import { useOpenApiTokenStatus } from './api-key-status-store.js'
import type { OpenApiSettingsProps } from './open-api-settings.js'
import { useEngineState } from '../use-engine-state.js'
import { activeEngineKey, engineStateStore, registeredExternalEngine } from '../engine-state.js'
import { invalidateApiKeyStatus, useApiKeyStatus } from '../conversation/api-key-status.js'
import type { LocaleKey, Translate } from '../localization.js'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import { PreviewPlayer, type PreviewView } from '../playback/preview-player.js'
import { isRecord, resolvedSettingsSnapshot, settingsSliceEqual, settingsValueEqual, useSettingsSlice, useSettingsTranslation } from './scope.js'
import type { SoundEffectsController } from '../sound-effects/types.js'
import { ApiKeyModule } from './api-key-module.js'
import { resolveApiKeyViewState } from './api-key-state.js'
import { AvatarStyleContext } from './controls/voice-avatar.js'
import { DETAIL_FIELDS, DetailsModule } from './details-module.js'
import { BROADCAST_FIELDS, PreviewModule, type PreviewVoiceSummary } from './preview-module.js'
import { CALL_FIELDS, CALL_FIELD_LABELS, type CallField } from './call-preferences.js'
import { subscribeCallSettings } from './open-call-settings.js'
import { speechInstructionLabel } from './controls/speech-instruction-picker.js'
import { formatVoiceRate } from './voice-reading-options.js'
import { StudioModule } from './studio-module.js'
import { HistoryModule } from './history-module.js'
import { PERSONALIZATION_FIELDS, SoundEffectsPanel } from './sound-effects-module.js'
import { SidebarSettings } from './sidebar-settings.js'
import { withSidebarLoading } from './sidebar-loading.js'
import { SwitchModule } from './switch-module.js'
import { readMinimalMode, subscribeMinimalMode, writeMinimalMode } from './minimal-mode.js'
import { IDLE_PLUGIN_CHANGES, type SnapshotSource } from '../plugin-activity.js'
import type { DraftChanges, EditableSettingField, SettingField } from './types.js'
import type { AudioHistory } from '../history/audio-history.js'
import type { ActivationGuideProps } from './activation-guide.js'
import { lazyPanel } from '../lazy-panel.js'
import { unrestrictedAudioFocus, type AudioFocus } from '../playback/tab-audio-focus.js'
import { isSpeechBusy, type SpeechActivity } from '../announcements/speech-activity.js'
import { SettingsSearchContext } from './settings-search-context.js'
import { searchSettings } from './settings-search.js'
import { WORKBENCH_CLIENT_STYLES } from '../style/workbench.js'
import { useClientStyle } from '../style/inject.js'
import { studioWorkspaceStore, useStudioOpenTab } from '../studio/studio-workspace-store.js'
import { isStudioProgressVisible, StudioProcessingSound } from './studio-processing-sound.js'
export { isStudioProgressVisible, collectNewlyCompletedStudioTaskIds } from './studio-processing-sound.js'
import type { ComponentSettingsAccess, ComponentSettingsId } from './component-settings-types.js'
import type { ComponentSettingsContentProps } from './component-settings-content.js'
const AudioHistoryPage = lazyPanel(() => import('../history/audio-history-page.js').then(m => m.AudioHistoryPage))
const StudioPage = lazyPanel(() => import('../studio/studio-page.js').then(m => m.StudioPage))
const ActivationGuide = lazyPanel<ActivationGuideProps>(() => import('./activation-guide.js').then(m => m.ActivationGuide), { silentLoading: true })
const ComponentSettingsContent = lazyPanel<ComponentSettingsContentProps>(() => import('./component-settings-content.js').then(m => m.ComponentSettingsContent))
export function shouldOpenFeatureGuide(field: EditableSettingField, previous: boolean, next: unknown): boolean { return field === 'showFeatureGuide' && previous === false && next === true }
export interface SettingsHeaderSlot {
  search?: { query: string; onQueryChange: (query: string) => void } | undefined
  controls?: ReactElement | undefined
}
export interface SettingsCardProps {
  view: 'summary' | 'page'; renderHeader?: (slot?: SettingsHeaderSlot) => ReactElement | null; onSidebarChange?: ((mounted: boolean) => void) | undefined
  onOpenProviderSettings?: ((bundle: string) => void) | undefined; onWriteWithDsh?: (() => Promise<boolean> | boolean | void) | undefined; scope: ConfigForm<TtsSettings>; t: Translate; localeRevision?: SnapshotSource<number> | undefined; controller: SoundEffectsController; beforePreview?: (() => void) | undefined; beforeHistoryPlayback?: (() => void) | undefined; changes?: SnapshotSource<boolean> | undefined; history?: AudioHistory | undefined; audioFocus?: AudioFocus | undefined; speechActivity?: SpeechActivity | undefined
  componentSettings?: ComponentSettingsAccess | undefined
  maintenance?: boolean
}
const layerSettings = (value: unknown): TtsSettings | undefined => isRecord(value) ? value as TtsSettings : undefined
const VOICE_FIELDS = new Set<EditableSettingField>(['doubaoModel', 'doubaoVoice', 'doubaoClonedVoice', 'fishModel', 'fishVoice', 'breezeVoice', 'breezeInstruction', 'model', 'voice', 'doubaoInstruction', 'instruction'])
function pickSettings<K extends EditableSettingField>(settings: DraftSettings, fields: readonly K[]): Pick<DraftSettings, K> {
  return Object.fromEntries(fields.map(field => [field, settings[field]])) as Pick<DraftSettings, K>
}
function selectCardSettings(snapshot: ConfigFormSnapshot<TtsSettings>) {
  const values = pickSettings(resolvedSettingsSnapshot(snapshot), EDITABLE_SETTING_FIELDS)
  return { ...values, status: snapshot.status, writable: snapshot.writable, overrides: EDITABLE_SETTING_FIELDS.filter(field => hasLayerField(snapshot.user, field)) }
}
function useSettingsActions<T extends Record<string, (...args: never[]) => unknown>>(actions: T): T {
  const current = useRef(actions)
  const useCommitEffect = typeof window !== 'undefined' && typeof document !== 'undefined' && typeof document.createElement === 'function' ? useLayoutEffect : useEffect
  useCommitEffect(() => { current.current = actions }, [actions])
  return useMemo(() => Object.fromEntries(Object.keys(current.current).map(name => [name, (...args: never[]) => current.current[name]?.(...args)])) as T, [])
}
function compareModuleProps<T extends { draft: Partial<DraftSettings>; overrides: readonly SettingField[] }>(
  { draft: prev, overrides: prevOv, ...prevRest }: T,
  { draft: next, overrides: nextOv, ...nextRest }: T,
): boolean { return settingsSliceEqual(prev, next) && settingsValueEqual(prevOv, nextOv) && settingsSliceEqual(prevRest, nextRest) }
const SettingsSwitches = memo(SwitchModule)
const SettingsApiKey = memo(ApiKeyModule)
const SettingsDetails = memo(DetailsModule, compareModuleProps)
const SettingsBroadcast = memo(PreviewModule, compareModuleProps)
const SettingsStudio = memo(StudioModule)
const SettingsHistory = memo(HistoryModule)
const SettingsSounds = memo(SoundEffectsPanel, (
  { overrides: prevOv = [], ...prevRest }: Parameters<typeof SoundEffectsPanel>[0],
  { overrides: nextOv = [], ...nextRest }: Parameters<typeof SoundEffectsPanel>[0],
) => settingsValueEqual(prevOv, nextOv) && settingsSliceEqual(prevRest, nextRest))
const API_KEY_VIEW_KEYS: Record<string, LocaleKey> = {
  loading: 'settings.apiKeyLoading', missing: 'settings.apiKeyMissing', unrecognized: 'settings.apiKeyUnsupportedSaved', unavailable: 'settings.apiKeyUnavailable', 'pending-save': 'settings.apiKeyPendingSave',
}
export function SettingsCard(props: SettingsCardProps): ReactElement | null { return props.view === 'summary' ? <>{props.t('settings.description')}</> : <SettingsPageContainer {...props} /> }
type ComponentSettingsExit = 'close' | 'manage' | 'host-asr'

function SettingsPageContainer(props: SettingsCardProps): ReactElement {
  const t = useSettingsTranslation(props.t, props.localeRevision)
  const [component, setComponent] = useState<ComponentSettingsId | null>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const discardWorkbench = useRef<(() => void) | null>(null)
  const [workbenchDirty, setWorkbenchDirty] = useState(false); const [componentDirty, setComponentDirty] = useState(false)
  const [pendingLeave, setPendingLeave] = useState<ComponentSettingsExit | null>(null)
  const openComponent = useCallback((next: ComponentSettingsId): void => {
    const trigger = document.activeElement
    returnFocus.current = trigger instanceof HTMLElement ? trigger : null
    setComponent(next)
  }, [])
  useLayoutEffect(() => {
    if (component !== null) return
    // Confirming a discard unmounts both dialogs, so restore focus after both cleanups.
    returnFocus.current?.focus({ preventScroll: true })
    returnFocus.current = null
  }, [component])
  const leave = (target: ComponentSettingsExit): void => {
    if (target !== 'close') {
      returnFocus.current = null
      if (workbenchDirty) discardWorkbench.current?.()
    }
    setPendingLeave(null); setComponent(null); setComponentDirty(false)
    if (target === 'manage') props.componentSettings?.openPluginSettings()
    else if (target === 'host-asr') props.componentSettings?.openHostAsrSettings()
  }
  const requestLeave = (target: ComponentSettingsExit): void => {
    if (componentDirty || (target !== 'close' && workbenchDirty)) setPendingLeave(target)
    else leave(target)
  }
  return <>
    <SettingsPage {...props} discardRef={discardWorkbench} onDirtyChange={setWorkbenchDirty} onOpenComponentSettings={props.componentSettings ? openComponent : undefined} />
    {component && props.componentSettings ? <Modal
      open
      title={t(component === 'qqbot' ? 'settings.qqbotComponent' : 'settings.passportComponent')}
      closeLabel={t('settings.closeComponentSettings')}
      onClose={() => requestLeave('close')}
      className="xmimo-ui-scope xmimo-tts-component-modal"
      contentClassName="xmimo-tts-component-modal-content"
      footer={<Button type="button" variant="outline" size="sm" onClick={() => requestLeave('manage')}>{t('settings.manageComponents')}</Button>}
    >
      <div className="xmimo-tts-component-form">
        {workbenchDirty ? <p className="xmimo-tts-component-note">{t('settings.componentSavedValues')}</p> : null}
        <ComponentSettingsContent component={component} access={props.componentSettings} scope={props.scope} t={t}
          changes={props.changes} localeRevision={props.localeRevision} onDirtyChange={setComponentDirty}
          onOpenHostAsrSettings={() => requestLeave('host-asr')} />
      </div>
    </Modal> : null}
    {pendingLeave ? <Modal open tone="warning" backdropBlur={false} title={t('settings.leaveUnsavedTitle')}
      description={t(pendingLeave === 'close' ? 'settings.closeComponentUnsavedHint' : 'settings.leaveUnsavedHint')}
      closeLabel={t('settings.keepEditing')} onClose={() => setPendingLeave(null)} footer={<>
        <Button type="button" variant="outline" data-modal-autofocus onClick={() => setPendingLeave(null)}>{t('settings.keepEditing')}</Button>
        <Button type="button" variant="outline" onClick={() => leave(pendingLeave)}>{t(pendingLeave === 'close' ? 'settings.closeComponentUnsavedConfirm' : 'settings.leaveUnsavedConfirm')}</Button>
      </>} /> : null}
  </>
}
const SettingsPage = memo(function SettingsPage({ scope, t: translate, localeRevision, controller, history, speechActivity, beforePreview, beforeHistoryPlayback, renderHeader, onSidebarChange, onOpenProviderSettings, onOpenComponentSettings, onDirtyChange, discardRef, onWriteWithDsh, maintenance, changes: pluginChanges = IDLE_PLUGIN_CHANGES, audioFocus = unrestrictedAudioFocus }: Omit<SettingsCardProps, 'view'> & { onOpenComponentSettings?: ((component: ComponentSettingsId) => void) | undefined; onDirtyChange: (dirty: boolean) => void; discardRef: RefObject<(() => void) | null> }): ReactElement | null {
  const t = useSettingsTranslation(translate, localeRevision); useClientStyle('workbench', WORKBENCH_CLIENT_STYLES); useEngineState(); const registeredExternal = registeredExternalEngine()
  const externalDraft = useExternalSelection(registeredExternal); const snapshot = useSettingsSlice(scope, selectCardSettings)
  const changing = useSyncExternalStore(pluginChanges.subscribe, pluginChanges.getSnapshot, pluginChanges.getSnapshot); const writable = snapshot.writable && !changing
  const [edits, setEdits] = useState(EMPTY_DRAFT); const { changes, keys: apiKeys } = edits
  const draft = useMemo(() => ({ ...snapshot, ...edits.values }), [snapshot, edits.values])
  const externalAvailable = registeredExternal !== null && draft.acceptExternalProviders
  const effectiveProvider: SelectableTtsProvider = externalAvailable && draft.useExternalProvider ? 'external' : draft.provider
  const external = effectiveProvider === 'external' ? registeredExternal : null
  const { voiceCallEnabled, autoPlay, soundEnabled, voiceVolume, voiceRate, soundVolume, soundPack, taskSounds, clickSounds,
    mossEnabled, localVoiceEngine, model, provider, doubaoEnabled, fishEnabled, breezeEnabled,
    avatarStyle, showHoloCards, showAvatarStyle, showReadingCaptions, showAudioResponse, audioResponseStyle, customizeReadAloudWave, readAloudWaveStyle, readAloudWaveRainbow } = draft
  const effectiveAvatarStyle = showAvatarStyle ? avatarStyle : 'default'; const [studioSetupProvider, setStudioSetupProvider] = useState<StudioRoleProvider | null>(null)
  const setupKeyProvider = TTS_PROVIDERS.find(item => item === studioSetupProvider); const keyProvider = setupKeyProvider ?? provider
  const apiKey = apiKeys[keyProvider], apiKeyField = API_KEY_BY_PROVIDER[keyProvider]; const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  const [saveError, setSaveError] = useState<'api-key-rejected' | 'host-rejected' | 'unknown' | null>(null); const saveInFlight = useRef(false)
  const [openPanel, setOpenPanel] = useState<'mixer' | 'sound' | 'broadcast' | 'studio' | 'history' | null>(null)
  const togglePanel = (panel: NonNullable<typeof openPanel>): void => setOpenPanel(current => current === panel ? null : panel); const [query, setQuery] = useState('')
  const [callConflict, setCallConflict] = useState<{ field: CallField; mine: unknown; saved: unknown } | null>(null)
  const [callSettingsRequest, setCallSettingsRequest] = useState(0)
  useEffect(() => subscribeCallSettings(scope, () => {
    studioWorkspaceStore.setOpenTab(null); setHistoryOpen(false); setQuery(''); setOpenPanel('broadcast'); setCallSettingsRequest(value => value + 1)
  }), [scope])
  const deferredQuery = useDeferredValue(query); const externalName = external?.name, doubaoClone = draft.doubaoModel === 'seed-icl-2.0'
  const minimalMode = useSyncExternalStore(subscribeMinimalMode, readMinimalMode, () => false)
  const search = useMemo(() => renderHeader ? searchSettings(deferredQuery, t, {
    provider, externalName, voiceDesign: model === 'mimo-v2.5-tts-voicedesign', doubaoClone, voiceCallEnabled, soundEnabled, mossEnabled, mossSelected: mossEnabled && localVoiceEngine === 'moss', minimal: minimalMode, maintenance: maintenance === true,
  }) : null, [renderHeader, deferredQuery, t, provider, externalName, model, doubaoClone, voiceCallEnabled, soundEnabled, mossEnabled, localVoiceEngine, minimalMode, maintenance])
  const [previewText, setPreviewText] = useState(() => t('settings.previewDefaultText'))
  const [previewView, setPreviewView] = useState<PreviewView>({ status: 'idle', source: null, error: null })
  const [previewPlayer] = useState(() => new PreviewPlayer(setPreviewView, history))
  useEffect(() => {
    let previous = activeEngineKey(), previousProvider = engineStateStore.getSnapshot().engine?.provider
    const externalKey = (): string => {
      const engine = registeredExternalEngine()
      return JSON.stringify(engine && { provider: engine.provider, ready: engine.ready, selection: engine.selection, configurationId: engine.configurationId, streaming: engine.streaming, maxTextLength: engine.maxTextLength })
    }
    let previousExternal = externalKey()
    return engineStateStore.subscribe(() => {
      const next = activeEngineKey(), nextExternal = externalKey(), source = previewPlayer.getView().source
      if (source === 'external' ? nextExternal !== previousExternal : source && source !== 'local' && !previousProvider?.startsWith('external:') && next !== previous) previewPlayer.stop()
      previous = next; previousExternal = nextExternal; previousProvider = engineStateStore.getSnapshot().engine?.provider
    })
  }, [previewPlayer])
  useEffect(() => speechActivity?.register(() => isSpeechBusy(previewPlayer.getView().status), () => previewPlayer.stop()), [speechActivity, previewPlayer])
  useEffect(() => audioFocus.subscribe(() => { if (!audioFocus.canPlay()) previewPlayer.stop() }), [audioFocus, previewPlayer])
  const apiKeyStatus = useApiKeyStatus(snapshot.status === 'ready' && !changing, keyProvider); const openApiStatus = useOpenApiTokenStatus(snapshot.status === 'ready' && !changing)
  const [lastSavedOpenApiToken, setLastSavedOpenApiToken] = useState(''); const [historyOpen, setHistoryOpen] = useState(false); const studioTab = useStudioOpenTab()
  const studioKeyRef = useRef<HTMLInputElement>(null), studioSetupReturnRef = useRef<HTMLButtonElement>(null); const [guideOpen, setGuideOpen] = useState(false)
  const historyLinkRef = useRef<HTMLButtonElement>(null), historyWasOpen = useRef(false); const hasOverride = (field: EditableSettingField): boolean => snapshot.overrides.includes(field)
  const fieldOverridden = (field: EditableSettingField): boolean => { const c = changes[field]; return c ? c.kind === 'set' : hasOverride(field) }; const raw = scope.getSnapshot().value
  const fieldDirty = (field: EditableSettingField): boolean => draftFieldDirty(changes[field], draft[field], raw?.[field] ?? snapshot[field], hasOverride(field))
  const apiKeyDirty = (Object.keys(API_KEY_STATE) as ApiKeyField[]).some(f => changes[f]?.kind === 'set' && apiKeys[API_KEY_STATE[f]].trim().length > 0)
  const openApiToken = edits.openApiToken ?? '', openApiPendingClear = changes.openApiToken?.kind === 'clear'
  const openApiDirty = hasPendingOpenApiToken(changes, edits.openApiToken, openApiStatus === 'recognized')
  const dirty = (Object.keys(changes) as SettingField[]).some(f => f !== 'openApiToken' && !isApiKeyField(f) && fieldDirty(f)) || apiKeyDirty || openApiDirty || externalDraft.dirty
  useEffect(() => { onDirtyChange(dirty) }, [dirty, onDirtyChange])
  const validationError = external ? null : validateSettingsDraft(draft)
  const apiKeyViewState = resolveApiKeyViewState(apiKey, isSupportedTtsApiKey(apiKey, keyProvider), apiKeyStatus, apiKeyField ? changes[apiKeyField]?.kind : undefined)
  const apiKeyMessage = t(apiKeyViewState === 'recognized'
    ? (keyProvider === 'doubao' ? 'settings.doubaoKeyConfigured' : 'settings.apiKeyRecognized')
    : (API_KEY_VIEW_KEYS[apiKeyViewState] ?? 'settings.apiKeyUnsupported'))
  const apiKeyInvalid = apiKeyViewState === 'pending-invalid' || apiKeyViewState === 'unrecognized'; useEffect(() => () => { void previewPlayer.dispose() }, [previewPlayer])
  useEffect(() => { controller.update({ enabled: soundEnabled, volume: soundVolume, pack: soundPack, taskSounds, clickSounds }) }, [clickSounds, controller, soundEnabled, soundPack, soundVolume, taskSounds])
  useEffect(() => () => {
    const a = resolvedSettingsSnapshot(scope.getSnapshot())
    controller.update({ enabled: a.soundEnabled, volume: a.soundVolume, pack: a.soundPack, taskSounds: a.taskSounds, clickSounds: a.clickSounds })
  }, [controller, scope])
  useEffect(() => { previewPlayer.setVolume(voiceVolume) }, [previewPlayer, voiceVolume])
  useEffect(() => { if (!historyOpen && historyWasOpen.current) historyLinkRef.current?.focus({ preventScroll: true }); historyWasOpen.current = historyOpen }, [historyOpen])
  useEffect(() => {
    if (state !== 'saved' || dirty) return
    const timer = setTimeout(() => { setState(current => current === 'saved' ? 'idle' : current) }, 2400)
    return () => { clearTimeout(timer) }
  }, [state, dirty])
  useEffect(() => {
    if (studioTab !== null || studioSetupProvider === null) return; const returnButton = studioSetupReturnRef.current
    const mossSwitch = studioSetupProvider === 'moss' ? returnButton?.parentElement?.querySelector<HTMLButtonElement>('[data-studio-moss-setting] [role="switch"]') : null ;(setupKeyProvider && !external ? studioKeyRef.current : mossSwitch ?? returnButton)?.focus()
  }, [studioTab, studioSetupProvider, setupKeyProvider, external])
  const clearSaveMessage = (): void => { setState(c => c === 'saving' ? c : 'idle'); setSaveError(null) }
  const edit = (values: Partial<DraftSettings>, kind: 'set' | 'clear' = 'set'): void => {
    const host = scope.getSnapshot(), accepted = resolvedSettingsSnapshot(host)
    const saving = saveInFlight.current
    setEdits(current => editDraft(current, values, kind, { accepted: field => field.startsWith('voiceCall') ? accepted[field] : host.value?.[field] ?? accepted[field], overridden: field => hasLayerField(host.user, field) }, saving))
    clearSaveMessage()
  }
  const resetField = (field: EditableSettingField): void => {
    previewPlayer.stop(); const base = resolveTtsSettings(layerSettings(scope.getSnapshot().base))
    const next = field === 'provider' && !availableTtsProviders(doubaoEnabled, fishEnabled, breezeEnabled).includes(base.provider) ? 'xiaomi'
      : field === 'localVoiceEngine' && !mossEnabled ? 'browser' : base[field]
    edit({ [field]: next }, 'clear'); if (field === 'mossEnabled' && !base.mossEnabled && localVoiceEngine === 'moss') edit({ localVoiceEngine: 'browser' })
  }
  const discard = (): void => { externalDraft.discard(); setEdits(EMPTY_DRAFT); previewPlayer.stop(); setCallConflict(null); clearSaveMessage() }
  useImperativeHandle(discardRef, () => discard)
  const save = async (sidebar?: boolean): Promise<void> => {
    if (!writable || pluginChanges.getSnapshot() || saveInFlight.current) return
    const current = resolvedSettingsSnapshot(scope.getSnapshot())
    const [field] = conflictingDraftFields(edits, CALL_FIELDS, key => current[key], key => draft[key])
    if (field) { setCallConflict({ field, mine: draft[field], saved: current[field] }); return }
    saveInFlight.current = true; setState('saving'); setSaveError(null)
    try {
      const commit = async (): Promise<void> => {
        const nextDraft = sidebar === undefined ? draft : { ...draft, showInSidebar: sidebar }
        const nextChanges: DraftChanges = sidebar === undefined ? changes : { ...changes, showInSidebar: { kind: 'set' } }; await externalDraft.save()
        await saveSettingsDraft(scope, nextDraft, nextChanges, apiKeys, external !== null, openApiToken, edits.baselines)
        if (nextChanges.openApiToken?.kind === 'set' && openApiToken.trim()) setLastSavedOpenApiToken(openApiToken.trim())
        else if (nextChanges.openApiToken?.kind === 'clear') setLastSavedOpenApiToken('')
        if (apiKeyDirty || openApiDirty) invalidateApiKeyStatus(); setEdits(current => pruneDraftEdits(current, changes)); setState('saved')
        if (sidebar !== undefined) onSidebarChange?.(sidebar)
      }
      if (sidebar === undefined) await commit(); else await withSidebarLoading(sidebar, t, commit)
    } catch (error) {
      const latest = resolvedSettingsSnapshot(scope.getSnapshot())
      const [conflict] = conflictingDraftFields(edits, CALL_FIELDS, key => latest[key], key => draft[key])
      if (conflict) { setCallConflict({ field: conflict, mine: draft[conflict], saved: latest[conflict] }); setState('idle'); return }
      const code = error instanceof SaveSettingsError ? error.code : null; setSaveError(code === 'api-key-rejected' || code === 'host-rejected' ? code : 'unknown'); setState('failed')
    } finally { saveInFlight.current = false }
  }
  const claimPlayback = (): boolean => {
    if (pluginChanges.getSnapshot()) return false; audioFocus.claim(); if (!audioFocus.canPlay()) return false; previewPlayer.stop(); beforeHistoryPlayback?.(); return true
  }
  const togglePreview = (text: string): void => {
    audioFocus.claim(); if (!audioFocus.canPlay()) return; if (previewView.status === 'loading' || previewView.status === 'playing') { previewPlayer.stop(); return }
    if (validationError !== null || (!external && hasPendingProviderKey(changes, apiKeys, provider))) {
      previewPlayer.stop(); setPreviewView({ status: 'error', source: provider === 'xiaomi' ? 'mimo' : provider, error: validationError !== null ? 'voice-required' : 'save-key-first' })
      return
    }
    beforePreview?.(); void previewPlayer.play(text, { ...resolvedSettingsSnapshot(scope.getSnapshot()), ...draft, ...(external ? { externalSelection: externalDraft.value } : {}) })
  }
  const change = <K extends EditableSettingField>(field: K, value: DraftSettings[K]): void => edit({ [field]: value })
  const actions = useSettingsActions({
    resetField,
    changeProvider(next: SelectableTtsProvider) {
      if (soundEnabled && clickSounds) controller.play('select'); previewPlayer.stop()
      edit(next === 'external' ? { useExternalProvider: true } : registeredExternal ? { provider: next, useExternalProvider: false } : { provider: next })
    },
    changeVoiceCallEnabled(next: boolean) {
      if (soundEnabled && clickSounds && audioFocus.canPlay()) controller.play(next ? 'toggle-on' : 'toggle-off'); change('voiceCallEnabled', next)
    },
    changeAutoPlay(next: boolean) {
      if (soundEnabled && clickSounds && audioFocus.canPlay()) controller.play(next ? 'toggle-on' : 'toggle-off'); change('autoPlay', next)
    },
    changeSoundScope(nextScope: SoundEffectsScope) {
      const { taskSounds: nt, clickSounds: nc } = getSoundEffectsModeFlags(nextScope)
      controller.update({ enabled: soundEnabled, taskSounds: nt, clickSounds: nc, volume: soundVolume, pack: soundPack }); edit({ taskSounds: nt, clickSounds: nc })
    },
    changeSoundEnabled(next: boolean) {
      const { taskSounds: nt, clickSounds: nc } = getSoundEffectsModeFlags(resolveSoundEffectsScope(taskSounds, clickSounds))
      if (!next && soundEnabled && clickSounds) controller.play('toggle-off'); controller.update({ enabled: next, taskSounds: nt, clickSounds: nc, volume: soundVolume, pack: soundPack })
      if (next && nc) controller.play('toggle-on'); edit({ soundEnabled: next, taskSounds: nt, clickSounds: nc })
    },
    changeApiKey(next: string) { setEdits(c => editApiKeyDraft(c, keyProvider, next)); clearSaveMessage() },
    changeOpenApiToken(next: string) { setEdits(c => editOpenApiTokenDraft(c, next, 'set')); clearSaveMessage() },
    clearOpenApiToken() { setEdits(c => editOpenApiTokenDraft(c, '', 'clear')); clearSaveMessage() },
    changeExternal(next: Parameters<typeof externalDraft.change>[0]) { previewPlayer.stop(); externalDraft.change(next); clearSaveMessage() },
    update<K extends EditableSettingField>(field: K, next: DraftSettings[K]) {
      if (VOICE_FIELDS.has(field)) previewPlayer.stop(); if (shouldOpenFeatureGuide(field, draft.showFeatureGuide, next)) setGuideOpen(true); change(field, next)
    },
    changeVoiceDesignPrompt(next: string) { edit({ voiceDesignPrompt: next, voiceDesignCustomPrompt: next }) },
    changeMossVoice(voiceId: string, voiceName: string) { edit({ mossVoice: voiceId, mossVoiceName: voiceName }) },
    changeMossEnabled(next: boolean) { previewPlayer.stop(); edit(!next && localVoiceEngine === 'moss' ? { mossEnabled: next, localVoiceEngine: 'browser' } : { mossEnabled: next }) },
    changeProviderEnabled(target: keyof typeof TTS_PROVIDER_SWITCH, next: boolean) { previewPlayer.stop(); edit({ [TTS_PROVIDER_SWITCH[target]]: next, ...(!next && provider === target ? { provider: 'xiaomi' } : {}) }) },
    toggleMixer() { togglePanel('mixer') }, toggleSound() { togglePanel('sound') }, toggleBroadcast() { togglePanel('broadcast') }, toggleStudio() { togglePanel('studio') }, toggleHistory() { togglePanel('history') },
    claimPlayback,
    openHistory() { previewPlayer.stop(); setHistoryOpen(true) },
    openStudio(tab?: 'scripts' | 'roles' | 'tasks') { previewPlayer.stop(); setStudioSetupProvider(null); studioWorkspaceStore.setOpenTab(tab ?? 'scripts') },
    openComponentSettings(component: ComponentSettingsId) { previewPlayer.stop(); onOpenComponentSettings?.(component) },
    togglePreview() { togglePreview(previewText) }, changePreviewText(next: string) { previewPlayer.stop(); setPreviewText(next) },
    previewVoiceVolume(next: number) { previewPlayer.setVolume(next) }, cancelVoiceVolume() { previewPlayer.setVolume(voiceVolume) },
    endVoiceVolume(next: number) { if (audioFocus.canPlay()) controller.previewVolume(next) }, endVoiceRate(next: number) { controller.play('success', { playbackRate: next }) },
    toggleMinimalMode() { const next = !minimalMode; writeMinimalMode(next); if (next) previewPlayer.stop() }, changeVoiceVolume(v: number) { change('voiceVolume', v) }, changeVoiceRate(v: number) { change('voiceRate', v) }, changeSoundVolume(v: number) { change('soundVolume', v) }, changeSoundPack(v: DraftSettings['soundPack']) { change('soundPack', v) },
    changeShowHoloCards(v: boolean) { change('showHoloCards', v) }, changeShowAvatarStyle(v: boolean) { change('showAvatarStyle', v) },
    changeAvatarStyle(v: DraftSettings['avatarStyle']) { change('avatarStyle', v) }, changeShowReadingCaptions(v: boolean) { change('showReadingCaptions', v) },
    changeShowAudioResponse(v: boolean) { change('showAudioResponse', v) }, changeAudioResponseStyle(v: DraftSettings['audioResponseStyle']) { change('audioResponseStyle', v) },
    changeCustomizeReadAloudWave(v: boolean) { change('customizeReadAloudWave', v) }, changeReadAloudWaveStyle(v: DraftSettings['readAloudWaveStyle']) { change('readAloudWaveStyle', v) },
    changeReadAloudWaveRainbow(v: boolean) { change('readAloudWaveRainbow', v) },
    changeAcceptExternalProviders(v: boolean) { edit(v ? { acceptExternalProviders: true } : { acceptExternalProviders: false, useExternalProvider: false }) },
    changeQqbotEnabled(v: boolean) { change('qqbotEnabled', v) }, changeAnnouncementSources(v: DraftSettings['announcementSources']) { change('announcementSources', v) },
    resetAnnouncementSources() { resetField('announcementSources') },
    resetMaintenanceDraft() { discard(); setLastSavedOpenApiToken(''); invalidateApiKeyStatus() },
  })
  const openApiSettings = useMemo<OpenApiSettingsProps>(() => ({
    t, writable, status: openApiStatus, value: openApiToken, pendingClear: openApiPendingClear, lastSavedToken: lastSavedOpenApiToken, onChange: actions.changeOpenApiToken, onClear: actions.clearOpenApiToken,
  }), [t, writable, openApiStatus, openApiToken, openApiPendingClear, lastSavedOpenApiToken, actions])
  const maintenanceControls = useMemo(() => maintenance ? { disabled: !writable || state === 'saving', onReset: actions.resetMaintenanceDraft, history } : undefined, [maintenance, writable, state, actions, history])
  const previewVoiceSummary = useMemo<PreviewVoiceSummary>(() => {
    const rateLabel = formatVoiceRate(voiceRate)
    if (external) {
      const selectedModelId = externalDraft.value?.model ?? external.selection?.model; const selectedVoiceId = externalDraft.value?.voice ?? external.selection?.voice
      const activeModel = external.models?.find(item => item.id === selectedModelId)
      const voiceLabel = activeModel?.voices.find(item => item.id === selectedVoiceId)?.name ?? selectedVoiceId ?? external.voiceName ?? external.name
      const activeInstruction = externalDraft.value?.speechInstruction ?? external.selection?.speechInstruction ?? ''
      const instructionLabel = activeModel?.speechInstruction && activeInstruction.trim()
        ? activeModel.instructions?.find(item => item.id === activeInstruction)?.name ?? t('settings.speechInstructionCustom') : null
      return {
        voiceLabel, providerLabel: external.name, avatar: selectedVoiceId ? { provider: external.provider, id: selectedVoiceId, model: selectedModelId } : undefined, instructionLabel, instructionTitle: activeInstruction.trim() || undefined, rateLabel,
      }
    }
    if (draft.localSpeechMode === 'local-first') {
      if (mossEnabled && localVoiceEngine === 'moss') {
        return { voiceLabel: draft.mossVoiceName || draft.mossVoice || t('settings.mossVoice'), providerLabel: t('settings.localVoiceEngineMoss'), avatar: draft.mossVoice ? { provider: 'moss', id: draft.mossVoice } : undefined, rateLabel }
      }
      return { voiceLabel: draft.localVoiceURI || t('settings.localVoice'), providerLabel: t('settings.localVoiceEngineBrowser'), avatar: draft.localVoiceURI ? { provider: 'browser', id: draft.localVoiceURI } : undefined, rateLabel }
    }
    const providerLabel = t(provider === 'doubao' ? 'settings.providerDoubao' : provider === 'fish' ? 'settings.providerFish' : provider === 'breeze' ? 'settings.providerBreeze' : 'settings.providerXiaomi')
    const voiceDesignPreset = TTS_VOICE_DESIGN_PRESETS.find(item => item.prompt === draft.voiceDesignPrompt)
    const voiceLabel = provider === 'doubao'
      ? (doubaoClone ? draft.doubaoClonedVoice || t('settings.doubaoVoiceId') : DOUBAO_VOICE_PRESETS.find(item => item.value === draft.doubaoVoice)?.name ?? draft.doubaoVoice)
      : provider === 'fish' ? (draft.fishVoice.trim() ? fishVoiceLabel(draft.fishVoice) : t('settings.fishDefaultVoice'))
        : provider === 'breeze' ? breezeVoiceLabel(draft.breezeVoice) : model === 'mimo-v2.5-tts-voicedesign' ? voiceDesignPreset?.label ?? t('settings.customVoiceOption') : draft.voice
    const avatarId = provider === 'doubao' ? (doubaoClone ? draft.doubaoClonedVoice : draft.doubaoVoice)
      : provider === 'fish' ? draft.fishVoice : provider === 'breeze' ? draft.breezeVoice
        : model === 'mimo-v2.5-tts-voicedesign' ? (voiceDesignPreset?.label ?? draft.voiceDesignPrompt) : draft.voice
    const supportsInstruction = (provider !== 'doubao' || !doubaoClone) && provider !== 'fish'
    const activeInstruction = provider === 'breeze' ? draft.breezeInstruction : provider === 'doubao' ? draft.doubaoInstruction : draft.instruction
    return {
      voiceLabel, providerLabel, rateLabel,
      avatar: avatarId.trim() ? { provider, id: avatarId, model: provider === 'xiaomi' ? model : provider === 'doubao' ? draft.doubaoModel : provider === 'fish' ? draft.fishModel : undefined } : undefined,
      instructionLabel: supportsInstruction ? speechInstructionLabel(provider, activeInstruction, t) : null,
      instructionTitle: supportsInstruction && activeInstruction.trim() ? activeInstruction.trim() : undefined,
    }
  }, [doubaoClone, draft, external, externalDraft.value, localVoiceEngine, model, mossEnabled, provider, t, voiceRate])
  if (snapshot.status === 'unavailable') return renderHeader?.() ?? null
  const studioProgressVisible = isStudioProgressVisible({
    changing, studioTab, historyOpen: Boolean(historyOpen && history), openPanel, minimalMode, searchActive: search !== null, searchShowsStudio: Boolean(search?.groups.has('studio') && search?.visible.has('studio')),
  })
  if (studioTab !== null) return <AvatarStyleContext.Provider value={effectiveAvatarStyle}>
    <StudioProcessingSound controller={controller} enabled={soundEnabled && taskSounds} visible={studioProgressVisible} audioFocus={audioFocus} />{renderHeader?.()}
    {changing ? <p className="xmimo-ui-scope xmimo-tts-plugin-status" role="status">{t('plugin.changing')}</p> : <StudioPage
      t={t} volume={voiceVolume} settings={{ ...resolvedSettingsSnapshot(scope.getSnapshot()), ...draft }}
      savedMossEnabled={snapshot.mossEnabled} savedDirectorModeEnabled={snapshot.directorModeEnabled}
      sampleText={previewText} tab={studioTab} onTabChange={next => studioWorkspaceStore.setOpenTab(next)}
      onWriteWithDsh={onWriteWithDsh} speechActivity={speechActivity} beforePlayback={claimPlayback}
      onBack={() => studioWorkspaceStore.setOpenTab(null)}
      onConfigureProvider={target => {
        if (target === registeredExternal?.provider && registeredExternal.managementBundle && onOpenProviderSettings) { onOpenProviderSettings(registeredExternal.managementBundle); return }
        setStudioSetupProvider(target); setQuery(''); setOpenPanel(target === 'moss' ? 'broadcast' : null); studioWorkspaceStore.setOpenTab(null, true)
      }}
    />}
  </AvatarStyleContext.Provider>
  if (historyOpen && history) return <>{renderHeader?.()}
    {changing ? <p className="xmimo-ui-scope xmimo-tts-plugin-status" role="status">{t('plugin.changing')}</p>
      : <AudioHistoryPage history={history} t={t} volume={voiceVolume} voiceRate={voiceRate} minimalMode={minimalMode} speechActivity={speechActivity} beforePlayback={claimPlayback} onBack={() => setHistoryOpen(false)} />}
  </>
  const modeTip = t(minimalMode ? 'settings.minimalModeSwitchClassic' : 'settings.minimalModeSwitchMinimal')
  const modeAriaLabel = `${t('settings.minimalMode')}: ${t(minimalMode ? 'settings.minimalModeOn' : 'settings.minimalModeOff')}`
  const sidebarDisabled = !writable || state === 'saving' || validationError !== null
  const headerControls = renderHeader ? <>
    <SidebarSettings
      t={t} value={snapshot.showInSidebar} disabled={sidebarDisabled}
      matched={Boolean(search?.visible.has('sidebar'))}
      onToggle={() => { void save(!snapshot.showInSidebar) }}
    />
    <Tooltip label={modeTip} side="bottom" align="end" portal>
      <button
        type="button"
        className="xmimo-voice-reading-action xmimo-tts-mode-toggle"
        aria-pressed={minimalMode}
        aria-label={modeAriaLabel}
        data-search-match={search?.visible.has('minimalMode') ? 'true' : undefined}
        onClick={actions.toggleMinimalMode}
      >
        <RiSwitchFill size={16} aria-hidden="true" focusable="false" />
      </button>
    </Tooltip>
  </> : undefined
  const showSaveActions = dirty || state === 'saving' || state === 'failed' || validationError !== null
  const showSaveDock = showSaveActions || (state === 'saved' && !dirty) || !snapshot.writable
  const saveDockTone = validationError !== null || state === 'failed'
    ? 'danger'
    : state === 'saving'
      ? 'pending'
      : state === 'saved' && !dirty
        ? 'success'
        : dirty
          ? 'warning'
          : 'neutral'
  const saveDockMessage = !snapshot.writable
    ? t('settings.readOnly')
    : validationError !== null
      ? t('settings.doubaoVoiceRequired')
      : state === 'failed'
        ? t(saveError === 'api-key-rejected' ? 'settings.apiKeyUnsupported' : saveError === 'host-rejected' ? 'settings.saveRejected' : 'settings.failed')
        : state === 'saving'
          ? t('settings.saving')
          : state === 'saved' && !dirty
            ? t('settings.saved')
            : t('settings.unsavedHint')
  return <AvatarStyleContext.Provider value={effectiveAvatarStyle}>
    <StudioProcessingSound controller={controller} enabled={soundEnabled && taskSounds} visible={studioProgressVisible} audioFocus={audioFocus} />{renderHeader?.({ search: { query, onQueryChange: setQuery }, controls: headerControls })}
    <SettingsSearchContext.Provider value={search}>
      <div data-settings-search={search !== null ? '' : undefined} className={minimalMode ? 'xmimo-tts-card xmimo-tts-card-open xmimo-ui-scope xmimo-tts-card-minimal' : 'xmimo-tts-card xmimo-tts-card-open xmimo-ui-scope'}>
        {changing ? <p className="xmimo-tts-plugin-status" role="status">{t('plugin.changing')}</p> : null}
        <div className="xmimo-tts-card-body xmimo-ui-stack">
          {renderHeader ? <div role="status" className="xmimo-tts-search-status">{search?.visible.size === 0 ? t('settings.searchEmpty') : null}</div> : null}
          {search?.unavailable.length ? <ul className="xmimo-tts-search-unavailable">
            {search.unavailable.map(item => <li key={item.id}><strong>{item.label}</strong><span>{t(item.message)}</span></li>)}
          </ul> : null}
          <SettingsSwitches
            doubaoEnabled={doubaoEnabled} fishEnabled={fishEnabled} breezeEnabled={breezeEnabled} t={t} provider={effectiveProvider}
            externalAvailable={externalAvailable} externalName={registeredExternal?.name} voiceCallEnabled={voiceCallEnabled} autoPlay={autoPlay}
            soundEnabled={soundEnabled} showHoloCards={showHoloCards} minimal={minimalMode} writable={writable}
            onProviderChange={actions.changeProvider} onVoiceCallEnabledChange={actions.changeVoiceCallEnabled}
            onAutoPlayChange={actions.changeAutoPlay} onSoundEnabledChange={actions.changeSoundEnabled}
          />
          {studioSetupProvider ? <Button ref={studioSetupReturnRef} type="button" variant="outline" size="sm" onClick={() => { setStudioSetupProvider(null); studioWorkspaceStore.setOpenTab('scripts') }}>
            {t('studio.recording.returnToScript')}
          </Button> : null}
          <SettingsApiKey
            external={external} onOpenProviderSettings={onOpenProviderSettings} t={t} provider={keyProvider} inputRef={studioKeyRef}
            value={apiKey} message={apiKeyMessage} status={apiKeyViewState} invalid={apiKeyInvalid} missing={apiKeyStatus === 'missing'}
            writable={writable} minimal={minimalMode} onChange={actions.changeApiKey}
          />
          <SettingsDetails
            external={external} draft={pickSettings(draft, DETAIL_FIELDS)} externalSelection={externalDraft.value} onExternalSelectionChange={actions.changeExternal}
            t={t} open={openPanel === 'mixer'} minimal={minimalMode} writable={writable} overrides={DETAIL_FIELDS.filter(fieldOverridden)}
            resetField={actions.resetField} onChange={actions.update} onToggle={actions.toggleMixer}
            onVoiceVolumeChange={actions.changeVoiceVolume} onVoiceVolumePreview={actions.previewVoiceVolume}
            onVoiceVolumeCancel={actions.cancelVoiceVolume} onVoiceVolumeInteractionEnd={actions.endVoiceVolume}
            onVoiceRateChange={actions.changeVoiceRate} onVoiceRateInteractionEnd={actions.endVoiceRate}
            onVoiceDesignPromptChange={actions.changeVoiceDesignPrompt} onMossVoiceChange={actions.changeMossVoice}
          />
          <SettingsBroadcast
            external={external} t={t} writable={writable} draft={pickSettings(draft, BROADCAST_FIELDS)} externalSelection={externalDraft.value}
            overrides={BROADCAST_FIELDS.filter(fieldOverridden)} onSettingChange={actions.update} resetField={actions.resetField}
            enabled={!changing} open={openPanel === 'broadcast'} onToggleOpen={actions.toggleBroadcast} callSettingsRequest={callSettingsRequest}
            status={previewView.status} source={previewView.source} error={previewView.error} text={previewText}
            audioTagProvider={provider === 'breeze' ? 'breeze' : provider === 'xiaomi' && model === 'mimo-v2.5-tts' ? 'xiaomi' : undefined}
            onToggle={actions.togglePreview} onTextChange={actions.changePreviewText} recording={previewPlayer.getRecording()}
            onSourcesChange={actions.changeAnnouncementSources} onSourcesReset={actions.resetAnnouncementSources}
            onQqbotChange={actions.changeQqbotEnabled} onAcceptExternalProvidersChange={actions.changeAcceptExternalProviders}
            onMossEnabledChange={actions.changeMossEnabled} onProviderEnabledChange={actions.changeProviderEnabled}
            openApi={openApiSettings} maintenance={maintenanceControls} voiceSummary={previewVoiceSummary} onOpenComponentSettings={onOpenComponentSettings ? actions.openComponentSettings : undefined}
          />
          {!minimalMode || search?.visible.has('studio') ? <SettingsStudio
            t={t} open={openPanel === 'studio'} volume={voiceVolume} onToggleOpen={actions.toggleStudio}
            onPreloadStudio={StudioPage.preload} beforePlayback={actions.claimPlayback}
            onOpenStudio={actions.openStudio}
          /> : null}
          {!minimalMode || soundEnabled || search?.visible.has('avatarStyle') || search?.visible.has('settings.readingCaptions') || search?.visible.has('settings.audioResponse') || search?.visible.has('settings.readAloudWave') || search?.visible.has('settings.readAloudWaveRainbow') ? <SettingsSounds
            t={t} controller={controller} enabled={soundEnabled} volume={soundVolume} pack={soundPack}
            taskSounds={taskSounds} clickSounds={clickSounds} showHoloCards={showHoloCards} showAvatarStyle={showAvatarStyle}
            avatarStyle={avatarStyle} showReadingCaptions={showReadingCaptions} showAudioResponse={showAudioResponse}
            audioResponseStyle={audioResponseStyle} customizeReadAloudWave={customizeReadAloudWave} readAloudWaveStyle={readAloudWaveStyle} readAloudWaveRainbow={readAloudWaveRainbow} overrides={PERSONALIZATION_FIELDS.filter(fieldOverridden)}
            writable={writable} minimal={minimalMode} provider={provider} open={openPanel === 'sound'}
            onToggle={actions.toggleSound} onScopeChange={actions.changeSoundScope} onVolumeChange={actions.changeSoundVolume}
            onPackChange={actions.changeSoundPack} onShowHoloCardsChange={actions.changeShowHoloCards}
            onShowAvatarStyleChange={actions.changeShowAvatarStyle} onAvatarStyleChange={actions.changeAvatarStyle}
            onShowReadingCaptionsChange={actions.changeShowReadingCaptions} onShowAudioResponseChange={actions.changeShowAudioResponse}
            onAudioResponseStyleChange={actions.changeAudioResponseStyle} onResetField={actions.resetField}
            onCustomizeReadAloudWaveChange={actions.changeCustomizeReadAloudWave} onReadAloudWaveStyleChange={actions.changeReadAloudWaveStyle}
            onReadAloudWaveRainbowChange={actions.changeReadAloudWaveRainbow}
          /> : null}
          {history ? <SettingsHistory
            history={history} t={t} open={openPanel === 'history'} minimal={minimalMode}
            volume={voiceVolume} voiceRate={voiceRate} speechActivity={speechActivity}
            enterButtonRef={historyLinkRef} onToggleOpen={actions.toggleHistory}
            onOpenHistory={actions.openHistory} onPreloadHistory={AudioHistoryPage.preload}
            beforePlayback={actions.claimPlayback}
          /> : null}
          {showSaveDock ? <div className={`xmimo-tts-card-footer xmimo-tts-save-dock${showSaveActions ? '' : ' xmimo-tts-save-dock-compact'}`} data-tone={saveDockTone}>
            <div className="xmimo-tts-card-actions xmimo-tts-save-dock-inner">
              <span
                className={`xmimo-tts-save-dock-status${validationError !== null || state === 'failed' ? ' xmimo-tts-failed' : ''}`}
                role={validationError !== null ? 'alert' : 'status'}
              >
                <span className="xmimo-tts-status-dot" aria-hidden="true" />
                <span>{saveDockMessage}</span>
              </span>
              {showSaveActions ? <div className="xmimo-tts-card-action-buttons">
                {dirty ? <Button type="button" variant="outline" size="sm" className="xmimo-tts-discard" disabled={!writable || state === 'saving'} onClick={discard}>{t('settings.discard')}</Button> : null}
                <Button type="button" variant="primary" size="sm" className="xmimo-tts-save" disabled={!writable || !dirty || state === 'saving' || validationError !== null} onClick={() => { void save() }}>
                  {writable && dirty && state !== 'saving' && validationError === null ? <span className="xmimo-tts-shimmer-ring" aria-hidden="true" /> : null}
                  {state === 'saving' ? t('settings.saving') : t('settings.save')}
                </Button>
              </div> : null}
            </div>
          </div> : null}
        </div>
      </div>
    </SettingsSearchContext.Provider>
    {callConflict ? <Modal open tone="warning" title={t('call.conflict')} closeLabel={t('settings.keepEditing')} onClose={() => setCallConflict(null)} footer={<>
      <Button type="button" variant="outline" onClick={() => {
        setEdits(current => {
          const change = current.changes[callConflict.field]
          return change ? pruneDraftEdits(current, { [callConflict.field]: change }) : current
        }); setCallConflict(null)
      }}>{t('call.useSaved')}</Button>
      <Button type="button" variant="primary" onClick={() => {
        setEdits(current => ({ ...current, baselines: { ...current.baselines, [callConflict.field]: callConflict.saved } })); setCallConflict(null)
      }}>{t('call.keepDraft')}</Button>
    </>}>
      <p>{t(CALL_FIELD_LABELS[callConflict.field])}</p>
      <dl><dt>{t('call.draftValue')}</dt><dd>{formatConflictValue(callConflict.mine, t)}</dd>
        <dt>{t('call.savedValue')}</dt><dd>{formatConflictValue(callConflict.saved, t)}</dd></dl>
    </Modal> : null}
    {guideOpen ? <ActivationGuide
      packageName="dsh-xiaomi-tts" t={t} scope={scope} preview changes={pluginChanges}
      onOpenWorkbench={() => {}} onOpenDetails={() => setGuideOpen(false)}
      onNeverRemind={() => edit({ showFeatureGuide: false })} onDismiss={() => setGuideOpen(false)}
    /> : null}
  </AvatarStyleContext.Provider>
})

function formatConflictValue(value: unknown, t: Translate): string {
  if (typeof value === 'boolean') return t(value ? 'settings.stateOn' : 'settings.stateOff')
  return typeof value === 'string' && value ? value : '—'
}
