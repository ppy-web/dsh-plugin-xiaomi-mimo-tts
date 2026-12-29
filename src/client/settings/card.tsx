import { doubaoVoicePresets } from '../../doubao-voices.js'
import { availableTtsProviders, TTS_PROVIDERS, TTS_PROVIDER_SWITCH, type SelectableTtsProvider, type TtsProvider } from '../../types/providers.js'
import type { StudioRoleProvider } from '../../types/studio.js'
import { useExternalSelection } from './external-selection.js'
import { memo, useCallback, useDeferredValue, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement, type RefObject } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { audioTagProvider, doubaoVoiceField, TTS_VOICE_DESIGN_PRESETS, fishVoiceLabel, breezeVoiceLabel, getSoundEffectsModeFlags, isSupportedTtsApiKey, resolveSoundEffectsScope, resolveTtsSettings, type TtsSettings, type SoundEffectsScope } from '../shared.js'
import { saveSettingsDraft, validateSettingsDraft, EDITABLE_SETTING_FIELDS, SaveSettingsError } from './save-settings.js'
import { EMPTY_DRAFT, conflictingDraftFields, draftFieldDirty, editApiKeyDraft, editDraft, editOpenApiTokenDraft, hasLayerField, hasPendingOpenApiToken, hasPendingProviderKey, isApiKeyField, pruneDraftEdits, type DraftSettings } from './draft.js'
import { useOpenApiTokenStatus } from './api-key-status-store.js'
import type { OpenApiSettingsProps } from './open-api-settings.js'
import { useEngineState } from '../use-engine-state.js'
import { activeEngineKey, engineStateStore, registeredExternalEngine } from '../engine-state.js'
import { invalidateApiKeyStatus, useApiKeyStatus } from '../conversation/api-key-status.js'
import type { LocaleKey, Translate } from '../localization.js'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import { PreviewPlayer, type PreviewView } from '../playback/preview-player.js'
import { isRecord, resolvedSettingsSnapshot, useSettingsSlice, useSettingsTranslation } from './scope.js'
import type { SoundEffectsController } from '../sound-effects/types.js'
import { WorkbenchShell } from './workbench-shell.js'
import { WorkbenchPanels } from './workbench-panels.js'
import type { PrefsTab, WorkbenchPage } from './workbench-navigation.js'
import { VoiceSliders } from './workbench-controls.js'
import { ANNOUNCEMENT_TOGGLE_FIELDS, HostToggles } from './announcement-settings.js'
import { AvatarStyleContext } from './controls/voice-avatar.js'
import { DETAIL_FIELDS, type DetailsModuleProps } from './details-module.js'
import { type PreviewModuleProps, type PreviewVoiceSummary } from './preview-module.js'
import { createPreviewTextDraft } from './preview-text.js'
import { CALL_FIELDS, CALL_FIELD_LABELS, type CallField } from './call-fields.js'
import { subscribeCallSettings } from './open-call-settings.js'
import { speechInstructionLabel } from './controls/speech-instruction-picker.js'
import { providerLabelKey } from './provider-label.js'
import { formatVoiceRate } from './voice-reading-options.js'
import type { StudioModuleProps } from './studio-module.js'
import { HistoryModule } from './history-module.js'
import { PERSONALIZATION_FIELDS } from './sound-effects-module.js'
import { withSidebarLoading } from './sidebar-loading.js'
import type { SwitchModuleProps } from './switch-module.js'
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
export interface SettingsCardProps {
  view: 'summary' | 'page'
  standalone?: boolean
  onOpenPluginSettings?: (() => void) | undefined
  onSidebarChange?: ((mounted: boolean) => void) | undefined
  onOpenProviderSettings?: ((bundle: string) => void) | undefined; onWriteWithDsh?: (() => Promise<boolean> | boolean | void) | undefined; scope: ConfigForm<TtsSettings>; t: Translate; localeRevision?: SnapshotSource<number> | undefined; controller: SoundEffectsController; beforePreview?: (() => void) | undefined; beforeHistoryPlayback?: (() => void) | undefined; changes?: SnapshotSource<boolean> | undefined; history?: AudioHistory | undefined; audioFocus?: AudioFocus | undefined; speechActivity?: SpeechActivity | undefined
  componentSettings?: ComponentSettingsAccess | undefined
  maintenance?: boolean
}
const layerSettings = (value: unknown): TtsSettings | undefined => isRecord(value) ? value as TtsSettings : undefined
const VOICE_FIELDS = new Set<EditableSettingField>(['doubaoModel', 'doubaoVoice', 'doubaoV3Voice', 'doubaoClonedVoice', 'fishModel', 'fishVoice', 'breezeModel', 'breezeVoice', 'breezeInstruction', 'model', 'voice', 'doubaoInstruction', 'instruction', 'voiceDesignPrompt', 'localSpeechMode', 'localVoiceEngine', 'localVoiceURI', 'mossBaseURL'])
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
const SettingsStudio = memo(lazyPanel<StudioModuleProps>(() => import('./studio-module.js').then(module => module.StudioModule)))
const SettingsHistory = memo(HistoryModule)
const API_KEY_VIEW_KEYS: Record<string, LocaleKey> = {
  loading: 'settings.apiKeyLoading', missing: 'settings.apiKeyMissing', unrecognized: 'settings.apiKeyUnsupportedSaved', unavailable: 'settings.apiKeyUnavailable', 'pending-save': 'settings.apiKeyPendingSave',
}
export function SettingsCard(props: SettingsCardProps): ReactElement | null { return props.view === 'summary' ? <>{props.t('settings.description')}</> : <SettingsPageContainer {...props} /> }
type ComponentSettingsExit = 'close' | 'manage' | 'host-asr' | 'plugin' | { bundle: string }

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
    if (typeof target === 'object') props.onOpenProviderSettings?.(target.bundle)
    else if (target === 'plugin') props.onOpenPluginSettings?.()
    else if (target === 'manage') props.componentSettings?.openPluginSettings()
    else if (target === 'host-asr') props.componentSettings?.openHostAsrSettings()
  }
  const requestLeave = (target: ComponentSettingsExit): void => {
    if (componentDirty || (target !== 'close' && workbenchDirty)) setPendingLeave(target)
    else leave(target)
  }
  return <>
    <SettingsPage {...props} discardRef={discardWorkbench} onDirtyChange={setWorkbenchDirty} onOpenComponentSettings={props.componentSettings ? openComponent : undefined}
      onOpenPluginSettings={props.onOpenPluginSettings ? () => requestLeave('plugin') : undefined}
      onOpenProviderSettings={props.onOpenProviderSettings ? bundle => requestLeave({ bundle }) : undefined} />
    {component && props.componentSettings ? <Modal
      open
      title={t(component === 'passport' ? 'settings.passportComponent' : 'settings.qqbotComponent')}
      closeLabel={t('settings.closeComponentSettings')}
      onClose={() => requestLeave('close')}
      className="xmimo-ui-scope xmimo-tts-component-modal"
      contentClassName="xmimo-tts-component-modal-content"
    >
      <div className="xmimo-tts-component-form">
        {workbenchDirty ? <p className="xmimo-tts-component-note">{t('settings.componentSavedValues')}</p> : null}
        <ComponentSettingsContent component={component} access={props.componentSettings} scope={props.scope} t={t}
          changes={props.changes} localeRevision={props.localeRevision} onDirtyChange={setComponentDirty}
          onOpenHostAsrSettings={() => requestLeave('host-asr')}
          headerAction={<Button type="button" variant="outline" size="sm" className="xmimo-connector-manage-btn" onClick={() => requestLeave('manage')}>{t('settings.manageComponents')}</Button>} />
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
const SettingsPage = memo(function SettingsPage({ scope, t: translate, localeRevision, controller, history, speechActivity, beforePreview, beforeHistoryPlayback, standalone = false, onOpenPluginSettings, onSidebarChange, onOpenProviderSettings, onOpenComponentSettings, onDirtyChange, discardRef, onWriteWithDsh, maintenance, changes: pluginChanges = IDLE_PLUGIN_CHANGES, audioFocus = unrestrictedAudioFocus }: Omit<SettingsCardProps, 'view'> & { onOpenComponentSettings?: ((component: ComponentSettingsId) => void) | undefined; onDirtyChange: (dirty: boolean) => void; discardRef: RefObject<(() => void) | null> }): ReactElement | null {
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
    avatarStyle, showHoloCards, showAvatarStyle } = draft
  const effectiveAvatarStyle = showAvatarStyle ? avatarStyle : 'default'; const [studioSetupProvider, setStudioSetupProvider] = useState<StudioRoleProvider | null>(null)
  // The credential being edited is independent of the voice selected for playback.
  const [configuring, setConfiguring] = useState<TtsProvider | null>(null)
  const keyProvider = configuring ?? provider
  const apiKey = apiKeys[keyProvider]
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  const [saveError, setSaveError] = useState<'api-key-rejected' | 'host-rejected' | 'unknown' | null>(null); const saveInFlight = useRef(false)
  const [page, setPage] = useState<WorkbenchPage>('overview')
  const studioTab = useStudioOpenTab()
  const activePage = studioTab !== null ? 'studio' : page
  const historyOpen = activePage === 'archive' && !!history
  const [studioExpanded, setStudioExpanded] = useState(false)
  const [historyExpanded, setHistoryExpanded] = useState(false)
  const [query, setQuery] = useState('')
  const [prefsTab, setPrefsTab] = useState<PrefsTab>('display')
  const [callConflict, setCallConflict] = useState<{ field: CallField; mine: unknown; saved: unknown } | null>(null)
  useEffect(() => subscribeCallSettings(scope, () => {
    studioWorkspaceStore.setOpenTab(null)
    setStudioSetupProvider(null)
    setConfiguring(null)
    setPage('call')
    setQuery('')
  }), [scope])
  const deferredQuery = useDeferredValue(query); const externalName = external?.name, doubaoClone = draft.doubaoModel === 'seed-icl-2.0'
  const minimalMode = useSyncExternalStore(subscribeMinimalMode, readMinimalMode, () => false)
  const search = useMemo(() => searchSettings(deferredQuery, t, {
    provider, externalName, voiceDesign: model === 'mimo-v2.5-tts-voicedesign', doubaoClone, voiceCallEnabled, soundEnabled, mossEnabled, mossSelected: mossEnabled && localVoiceEngine === 'moss', minimal: minimalMode, maintenance: maintenance === true, hasArchive: !!history,
  }), [deferredQuery, t, provider, externalName, model, doubaoClone, voiceCallEnabled, soundEnabled, mossEnabled, localVoiceEngine, minimalMode, maintenance, history])
  const [textDraft] = useState(createPreviewTextDraft)
  const hasPreviewText = useSyncExternalStore(textDraft.subscribe, textDraft.hasText, textDraft.hasText)
  const previewText = () => textDraft.getSnapshot() ?? t('settings.previewDefaultText')
  const [sample, setSample] = useState<{ value: string; label: string } | null>(null)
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
  const [lastSavedOpenApiToken, setLastSavedOpenApiToken] = useState('')
  const apiKeyRef = useRef<HTMLInputElement>(null)
  const focusApiKey = useRef(false)
  const studioSetupReturnRef = useRef<HTMLButtonElement>(null)
  const [guideOpen, setGuideOpen] = useState(false)
  const hasOverride = (field: EditableSettingField): boolean => snapshot.overrides.includes(field)
  const fieldOverridden = (field: EditableSettingField): boolean => { const c = changes[field]; return c ? c.kind === 'set' : hasOverride(field) }; const raw = scope.getSnapshot().value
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
  const apiKeyInvalid = apiKeyViewState === 'pending-invalid' || apiKeyViewState === 'unrecognized'; useEffect(() => () => { void previewPlayer.dispose() }, [previewPlayer])
  useEffect(() => { controller.update({ enabled: soundEnabled, volume: soundVolume, pack: soundPack, taskSounds, clickSounds }) }, [clickSounds, controller, soundEnabled, soundPack, soundVolume, taskSounds])
  useEffect(() => () => {
    const a = resolvedSettingsSnapshot(scope.getSnapshot())
    controller.update({ enabled: a.soundEnabled, volume: a.soundVolume, pack: a.soundPack, taskSounds: a.taskSounds, clickSounds: a.clickSounds })
  }, [controller, scope])
  useEffect(() => { previewPlayer.setVolume(voiceVolume) }, [previewPlayer, voiceVolume])
  useEffect(() => {
    if (state !== 'saved' || dirty) return
    const timer = setTimeout(() => { setState(current => current === 'saved' ? 'idle' : current) }, 2400)
    return () => { clearTimeout(timer) }
  }, [state, dirty])
  const focusCredential = () => {
    const input = apiKeyRef.current
    input?.focus({ preventScroll: true })
    input?.scrollIntoView({ block: 'center', inline: 'nearest' })
  }
  useLayoutEffect(() => {
    if (!focusApiKey.current || search) return
    focusApiKey.current = false
    if (activePage === 'providers') focusCredential()
  }, [activePage, configuring, search])
  useEffect(() => {
    if (studioTab !== null || studioSetupProvider === null) return; const returnButton = studioSetupReturnRef.current
    const mossSwitch = studioSetupProvider === 'moss' ? returnButton?.parentElement?.querySelector<HTMLButtonElement>('[data-studio-moss-setting] [role="switch"]') : null
    const field = studioSetupProvider === 'moss' ? mossSwitch : apiKeyRef.current
    ;(field ?? returnButton)?.focus()
  }, [studioTab, studioSetupProvider])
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
        if (apiKeyDirty && previewPlayer.getView().status === 'error') previewPlayer.stop()
        if (apiKeyDirty || openApiDirty) invalidateApiKeyStatus()
        setEdits(current => pruneDraftEdits(current, changes))
        setState('saved')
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
  const navigate = (target: WorkbenchPage, tab?: 'scripts' | 'roles' | 'tasks'): void => {
    setQuery('')
    setStudioSetupProvider(null)
    setConfiguring(null)
    if (target !== activePage && isSpeechBusy(previewPlayer.getView().status)) previewPlayer.stop()
    if (target === 'studio') {
      studioWorkspaceStore.setOpenTab(tab ?? studioTab ?? 'scripts')
    } else {
      studioWorkspaceStore.setOpenTab(null)
      setPage(target)
    }
  }
  const togglePreview = (text: string, next?: { value: string; label: string }): void => {
    if (pluginChanges.getSnapshot()) return
    audioFocus.claim()
    if (!audioFocus.canPlay()) return
    if (isSpeechBusy(previewView.status) && (!next || sample?.value === next.value)) {
      previewPlayer.stop()
      return
    }
    const settings = { ...resolvedSettingsSnapshot(scope.getSnapshot()), ...draft, ...(external ? { externalSelection: externalDraft.value } : {}) }
    if (next) {
      const field = ({ xiaomi: 'voice', doubao: doubaoVoiceField(settings.doubaoModel), fish: 'fishVoice', breeze: 'breezeVoice' } as const)[provider]
      settings[field] = next.value
      settings.localSpeechMode = 'disabled'
    }
    setSample(next ?? null)
    if (validationError !== null || (!external && hasPendingProviderKey(changes, apiKeys, provider))) {
      previewPlayer.rejectPreview(provider === 'xiaomi' ? 'mimo' : provider, validationError ?? 'save-key-first')
      return
    }
    beforePreview?.()
    void previewPlayer.play(text, settings)
  }
  const change = <K extends EditableSettingField>(field: K, value: DraftSettings[K]): void => edit({ [field]: value })
  const actions = useSettingsActions({
    resetField,
    changeProvider(next: SelectableTtsProvider) {
      setConfiguring(null)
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
    changeApiKey(next: string) {
      if (previewPlayer.getView().error === 'save-key-first') previewPlayer.stop()
      setEdits(c => editApiKeyDraft(c, keyProvider, next))
      clearSaveMessage()
    },
    changeOpenApiToken(next: string) { setEdits(c => editOpenApiTokenDraft(c, next, 'set')); clearSaveMessage() },
    clearOpenApiToken() { setEdits(c => editOpenApiTokenDraft(c, '', 'clear')); clearSaveMessage() },
    changeExternal(next: Parameters<typeof externalDraft.change>[0]) { previewPlayer.stop(); externalDraft.change(next); clearSaveMessage() },
    update<K extends EditableSettingField>(field: K, next: DraftSettings[K]) {
      if (VOICE_FIELDS.has(field)) previewPlayer.stop(); if (shouldOpenFeatureGuide(field, draft.showFeatureGuide, next)) setGuideOpen(true); change(field, next)
    },
    changeVoiceDesignPrompt(next: string) { previewPlayer.stop(); edit({ voiceDesignPrompt: next, voiceDesignCustomPrompt: next }) },
    changeMossVoice(voiceId: string, voiceName: string) { previewPlayer.stop(); edit({ mossVoice: voiceId, mossVoiceName: voiceName }) },
    changeMossEnabled(next: boolean) { previewPlayer.stop(); edit(!next && localVoiceEngine === 'moss' ? { mossEnabled: next, localVoiceEngine: 'browser' } : { mossEnabled: next }) },
    changeProviderEnabled(target: keyof typeof TTS_PROVIDER_SWITCH, next: boolean) { previewPlayer.stop(); edit({ [TTS_PROVIDER_SWITCH[target]]: next, ...(!next && provider === target ? { provider: 'xiaomi' } : {}) }) },
    toggleStudio() { setStudioExpanded(open => !open) }, toggleHistory() { setHistoryExpanded(open => !open) },
    claimPlayback,
    navigate,
    openHistory() { navigate('archive') },
    openStudio(tab?: 'scripts' | 'roles' | 'tasks') { navigate('studio', tab) },
    sampleVoice(value: string, label: string) { togglePreview(previewText(), { value, label }) },
    openComponentSettings(component: ComponentSettingsId) { previewPlayer.stop(); onOpenComponentSettings?.(component) },
    togglePreview() { togglePreview(previewText()) },
    replayPreview() {
      if (pluginChanges.getSnapshot() || isSpeechBusy(previewPlayer.getView().status)) return
      audioFocus.claim()
      if (!audioFocus.canPlay()) return
      if (!previewView.source || previewView.error) setSample(null)
      beforePreview?.()
      void previewPlayer.replay()
    },
    changePreviewText(next: string) {
      const { status, source } = previewPlayer.getView()
      if (status !== 'idle' || source !== null) previewPlayer.stop()
      textDraft.change(next)
    },
    previewVoiceVolume(next: number) { previewPlayer.setVolume(next) }, cancelVoiceVolume() { previewPlayer.setVolume(voiceVolume) },
    endVoiceVolume(next: number) { if (audioFocus.canPlay()) controller.previewVolume(next) }, endVoiceRate(next: number) { controller.play('success', { playbackRate: next }) },
    toggleMinimalMode() { const next = !minimalMode; writeMinimalMode(next); if (next) previewPlayer.stop() }, changeVoiceVolume(v: number) { change('voiceVolume', v) }, changeVoiceRate(v: number) { change('voiceRate', v) }, changeSoundVolume(v: number) { change('soundVolume', v) }, changeSoundPack(v: DraftSettings['soundPack']) { change('soundPack', v) },
    changeAcceptExternalProviders(v: boolean) { previewPlayer.stop(); edit(v ? { acceptExternalProviders: true } : { acceptExternalProviders: false, useExternalProvider: false }) },
    changeQqbotEnabled(v: boolean) { change('qqbotEnabled', v) }, changeAnnouncementSources(v: DraftSettings['announcementSources']) { change('announcementSources', v) },
    resetAnnouncementSources() { resetField('announcementSources') },
    resetMaintenanceDraft() { discard(); setLastSavedOpenApiToken(''); invalidateApiKeyStatus() },
  })
  const openApiSettings = useMemo<OpenApiSettingsProps>(() => ({
    t,
    writable,
    status: openApiStatus,
    value: openApiToken,
    pendingClear: openApiPendingClear,
    lastSavedToken: lastSavedOpenApiToken,
    onChange: actions.changeOpenApiToken,
    onClear: actions.clearOpenApiToken,
    voiceCallEnabled: snapshot.voiceCallEnabled,
    voiceCallExternal: snapshot.voiceCallExternal,
    onOpenCallSettings: () => actions.navigate('call'),
    onOpenStudio: () => actions.openStudio('scripts'),
    onOpenPassportSettings: onOpenComponentSettings ? () => actions.openComponentSettings('passport') : undefined,
  }), [t, writable, openApiStatus, openApiToken, openApiPendingClear, lastSavedOpenApiToken, actions, snapshot.voiceCallEnabled, snapshot.voiceCallExternal, onOpenComponentSettings])
  const maintenanceControls = useMemo(() => maintenance ? { disabled: !writable || state === 'saving', onReset: actions.resetMaintenanceDraft, history } : undefined, [maintenance, writable, state, actions, history])
  const previewVoiceSummary = useMemo<PreviewVoiceSummary>(() => {
    const rateLabel = formatVoiceRate(voiceRate)
    if (external && draft.localSpeechMode !== 'local-first') {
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
    const doubaoVoice = draft[doubaoVoiceField(draft.doubaoModel)]
    const voiceLabel = provider === 'doubao'
      ? (doubaoVoicePresets(draft.doubaoModel).find(item => item.value === doubaoVoice)?.name ?? (doubaoVoice || t('settings.doubaoVoiceId')))
      : provider === 'fish' ? (draft.fishVoice.trim() ? fishVoiceLabel(draft.fishVoice) : t('settings.fishDefaultVoice'))
        : provider === 'breeze' ? breezeVoiceLabel(draft.breezeVoice) : model === 'mimo-v2.5-tts-voicedesign' ? voiceDesignPreset?.label ?? t('settings.customVoiceOption') : draft.voice
    const avatarId = provider === 'doubao' ? doubaoVoice
      : provider === 'fish' ? draft.fishVoice : provider === 'breeze' ? draft.breezeVoice
        : model === 'mimo-v2.5-tts-voicedesign' ? (voiceDesignPreset?.label ?? draft.voiceDesignPrompt) : draft.voice
    const supportsInstruction = (provider !== 'doubao' || !doubaoClone) && provider !== 'fish'
    const activeInstruction = provider === 'breeze' ? draft.breezeInstruction : provider === 'doubao' ? draft.doubaoInstruction : draft.instruction
    return {
      voiceLabel, providerLabel, rateLabel,
      avatar: avatarId.trim() ? { provider, id: avatarId, model: provider === 'xiaomi' ? model : provider === 'doubao' ? draft.doubaoModel : provider === 'fish' ? draft.fishModel : draft.breezeModel } : undefined,
      instructionLabel: supportsInstruction ? speechInstructionLabel(provider, activeInstruction, t) : null,
      instructionTitle: supportsInstruction && activeInstruction.trim() ? activeInstruction.trim() : undefined,
    }
  }, [doubaoClone, draft, external, externalDraft.value, localVoiceEngine, model, mossEnabled, provider, t, voiceRate])
  if (snapshot.status === 'unavailable') return <p className="xmimo-ui-scope xmimo-tts-plugin-status" role="status">{t('workbench.unavailable')}</p>
  const studioProgressVisible = isStudioProgressVisible({
    changing, studioTab: search ? null : studioTab, historyOpen: historyOpen && !search, studioExpanded: page === 'overview' && studioExpanded,
    minimalMode, searchActive: search !== null, searchShowsStudio: Boolean(search?.visible.has('studio')),
  })
  const switches: SwitchModuleProps = {
    doubaoEnabled, fishEnabled, breezeEnabled, t, provider: effectiveProvider, externalAvailable, externalName: registeredExternal?.name,
    voiceCallEnabled, autoPlay, soundEnabled, showHoloCards, minimal: minimalMode, writable, onProviderChange: actions.changeProvider,
    onVoiceCallEnabledChange: actions.changeVoiceCallEnabled, onAutoPlayChange: actions.changeAutoPlay, onSoundEnabledChange: actions.changeSoundEnabled,
  }
  const details: DetailsModuleProps = {
    external, draft: pickSettings(draft, DETAIL_FIELDS), externalSelection: externalDraft.value, onExternalSelectionChange: actions.changeExternal,
    t, minimal: minimalMode, writable, overrides: DETAIL_FIELDS.filter(fieldOverridden), resetField: actions.resetField, onChange: actions.update,
    onVoiceVolumeChange: actions.changeVoiceVolume, onVoiceVolumePreview: actions.previewVoiceVolume,
    onVoiceVolumeCancel: actions.cancelVoiceVolume, onVoiceVolumeInteractionEnd: actions.endVoiceVolume,
    onVoiceRateChange: actions.changeVoiceRate, onVoiceRateInteractionEnd: actions.endVoiceRate,
    onVoiceDesignPromptChange: actions.changeVoiceDesignPrompt, onMossVoiceChange: actions.changeMossVoice,
  }
  const preview: PreviewModuleProps = {
    ...previewView, external, t, externalSelection: externalDraft.value, enabled: !changing, textDraft, hasText: hasPreviewText,
    audioTagProvider: audioTagProvider(draft), multilingual: draft.breezeModel === 'breeze-tts-2-multilingual',
    onToggle: actions.togglePreview, onReplay: previewPlayer.canReplay() ? actions.replayPreview : null,
    onTextChange: actions.changePreviewText, recording: previewPlayer.getRecording(), voiceSummary: previewVoiceSummary,
    showAvatars: showAvatarStyle,
    sample: sample && (previewView.source || isSpeechBusy(previewView.status)) ? {
      value: sample.value, label: sample.label, provider, providerLabel: t(providerLabelKey(provider)),
    } : null,
  }
  const openComponent = onOpenComponentSettings ? actions.openComponentSettings : undefined
  const sidebarDisabled = !writable || state === 'saving' || validationError !== null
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
      ? t(validationError === 'voice-required' ? 'settings.doubaoVoiceRequired' : 'settings.doubaoVoiceMismatch')
      : state === 'failed'
        ? t(saveError === 'api-key-rejected' ? 'settings.apiKeyUnsupported' : saveError === 'host-rejected' ? 'settings.saveRejected' : 'settings.failed')
        : state === 'saving'
          ? t('settings.saving')
          : state === 'saved' && !dirty
            ? t('settings.saved')
            : t('settings.unsavedHint')
  const saveDock = showSaveDock && <div className="xmimo-work-save" data-tone={saveDockTone}>
    <div>
      <span role={validationError !== null || state === 'failed' ? 'alert' : 'status'}>
        {(activePage === 'studio' || activePage === 'archive') && <>{t('workbench.saveScope')} · </>}{saveDockMessage}
        {validationError !== null && (activePage !== 'voices' || search) && <Button size="sm" onClick={() => navigate('voices')}>{t('workbench.voices')}</Button>}
      </span>
      {showSaveActions && <div className="xmimo-work-buttons">
        {dirty && <Button variant="outline" disabled={!writable || state === 'saving'} onClick={discard}>{t('settings.discard')}</Button>}
        <Button variant="primary" disabled={!writable || !dirty || state === 'saving' || validationError !== null} onClick={() => { void save() }}>
          {state === 'saving' ? t('settings.saving') : t('settings.save')}
        </Button>
      </div>}
    </div>
  </div>
  return <AvatarStyleContext.Provider value={effectiveAvatarStyle}>
    <StudioProcessingSound controller={controller} enabled={soundEnabled && taskSounds} visible={studioProgressVisible} audioFocus={audioFocus} />
    <SettingsSearchContext.Provider value={search}>
      <WorkbenchShell standalone={standalone} t={t} minimal={minimalMode} page={activePage} navigate={actions.navigate}
        hasArchive={!!history} query={query} onQueryChange={setQuery} footer={saveDock}>
        {changing ? <p className="xmimo-tts-plugin-status" role="status">{t('plugin.changing')}</p> : <WorkbenchPanels
          page={activePage} navigate={actions.navigate} switches={switches} details={details} preview={preview}
          onSetupKey={() => { focusApiKey.current = true; navigate('providers') }}
          setupRequired={!external && draft.localSpeechMode !== 'local-first' && apiKeyViewState === 'missing'}
          recordings={{ history, minimal: minimalMode, volume: voiceVolume, voiceRate, speechActivity, beforePlayback: actions.claimPlayback,
            onOpenHistory: actions.openHistory, expanded: studioExpanded || historyExpanded,
            collapse: () => { setStudioExpanded(false); setHistoryExpanded(false) } }}
          samples={{ t, showAvatars: showAvatarStyle, active: isSpeechBusy(previewView.status) ? sample?.value ?? null : null,
            enabled: !changing && hasPreviewText, sample: actions.sampleVoice }}
          providers={{ t, writable, activeProvider: effectiveProvider, pendingKeys, doubaoEnabled, fishEnabled, breezeEnabled, mossEnabled, acceptExternalProviders: draft.acceptExternalProviders,
            onAcceptExternalProvidersChange: actions.changeAcceptExternalProviders, onMossEnabledChange: actions.changeMossEnabled,
            onProviderEnabledChange: actions.changeProviderEnabled,
            onConfigureProvider: target => {
              if (!writable) return
              if (activePage === 'providers' && !search && target === configuring) return focusCredential()
              if (activePage !== 'providers') navigate('providers')
              else setQuery('')
              focusApiKey.current = true
              setConfiguring(target)
            } }}
          prefsTab={prefsTab}
          onPrefsTabChange={setPrefsTab}
          apiKey={{ external: configuring ? null : external, onOpenProviderSettings, t, provider: keyProvider, inputRef: apiKeyRef,
            value: apiKey, message: apiKeyMessage, status: apiKeyViewState, invalid: apiKeyInvalid, missing: apiKeyStatus === 'missing',
            minimal: minimalMode, writable, onChange: actions.changeApiKey }}
          calls={{ t, writable, draft, audioFocus, overrides: CALL_FIELDS.filter(fieldOverridden), resetField: actions.resetField,
            onSettingChange: actions.update,
            onPreviewRingtone: tone => claimPlayback() ? controller.playRingtone(tone) : null }}
          host={{ t, writable, draft, overrides: ANNOUNCEMENT_TOGGLE_FIELDS.filter(fieldOverridden), onChange: actions.update, resetField: actions.resetField }}
          announcements={{ t, writable, sources: draft.announcementSources, sourcesOverridden: fieldOverridden('announcementSources'),
            onSourcesChange: actions.changeAnnouncementSources, onSourcesReset: actions.resetAnnouncementSources, qqbotEnabled: draft.qqbotEnabled,
            onQqbotChange: actions.changeQqbotEnabled, onOpenComponentSettings: openComponent }}
          sounds={{ switches, controller, draft, onScopeChange: actions.changeSoundScope, onVolumeChange: actions.changeSoundVolume, onPackChange: actions.changeSoundPack }}
          display={{ t, draft, writable, minimal: minimalMode, overrides: PERSONALIZATION_FIELDS.filter(fieldOverridden), change: actions.update, resetField: actions.resetField }}
          openApi={openApiSettings} maintenance={maintenanceControls} sidebarMounted={snapshot.showInSidebar} sidebarDisabled={sidebarDisabled}
          toggleSidebar={() => { void save(!snapshot.showInSidebar) }} toggleMinimal={actions.toggleMinimalMode} showGuide={() => setGuideOpen(true)}
          openPlugin={onOpenPluginSettings} openComponent={openComponent}
          studioReturn={studioSetupProvider && <Button ref={studioSetupReturnRef} variant="outline" onClick={() => navigate('studio', 'scripts')}>
            {t('studio.recording.returnToScript')}
          </Button>}
          studioSummary={<SettingsStudio t={t} open={studioExpanded} speechActivity={speechActivity} volume={voiceVolume} onToggleOpen={actions.toggleStudio}
            onPreloadStudio={StudioPage.preload} beforePlayback={actions.claimPlayback} onOpenStudio={actions.openStudio} />}
          archiveSummary={history && <SettingsHistory history={history} t={t} open={historyExpanded}
            volume={voiceVolume} voiceRate={voiceRate} speechActivity={speechActivity} onToggleOpen={actions.toggleHistory}
            onOpenHistory={actions.openHistory} onPreloadHistory={AudioHistoryPage.preload} beforePlayback={actions.claimPlayback} />}
        >
          {studioTab !== null && <StudioPage
            t={t} volume={voiceVolume} settings={{ ...resolvedSettingsSnapshot(scope.getSnapshot()), ...draft }}
            savedMossEnabled={snapshot.mossEnabled} savedDirectorModeEnabled={snapshot.directorModeEnabled}
            sampleText={previewText()} tab={studioTab} onTabChange={next => studioWorkspaceStore.setOpenTab(next)}
            onWriteWithDsh={onWriteWithDsh} speechActivity={speechActivity} beforePlayback={claimPlayback}
            onConfigureProvider={target => {
              if (target === registeredExternal?.provider && registeredExternal.managementBundle && onOpenProviderSettings) {
                onOpenProviderSettings(registeredExternal.managementBundle)
                return
              }
              setStudioSetupProvider(target)
              setConfiguring(TTS_PROVIDERS.find(item => item === target) ?? null)
              setQuery('')
              setPage('providers')
              studioWorkspaceStore.setOpenTab(null, true)
            }}
          />}
          {historyOpen && history && <AudioHistoryPage history={history} t={t} volume={voiceVolume} voiceRate={voiceRate}
            playbackControls={<>
              <HostToggles t={t} writable={writable} draft={draft} fields={['savingReplay']}
                overrides={ANNOUNCEMENT_TOGGLE_FIELDS.filter(fieldOverridden)} onChange={actions.update} resetField={actions.resetField} />
              <VoiceSliders settings={details} />
            </>} onMaintenance={maintenance ? () => { setPrefsTab('general'); navigate('appearance') } : undefined}
            minimalMode={minimalMode} speechActivity={speechActivity} beforePlayback={claimPlayback} />}
        </WorkbenchPanels>}
      </WorkbenchShell>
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
      openWorkbenchLabel={t('onboarding.previewVoices')} onOpenWorkbench={() => navigate('voices')} onOpenDetails={() => setGuideOpen(false)}
      onNeverRemind={() => edit({ showFeatureGuide: false })} onDismiss={() => setGuideOpen(false)}
    /> : null}
  </AvatarStyleContext.Provider>
})

function formatConflictValue(value: unknown, t: Translate): string {
  if (typeof value === 'boolean') return t(value ? 'settings.stateOn' : 'settings.stateOff')
  return typeof value === 'string' && value ? value : '—'
}
