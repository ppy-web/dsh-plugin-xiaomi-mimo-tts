import { TTS_PROVIDER_SWITCH, type SelectableTtsProvider } from '../../types/providers.js'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement, type RefObject } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { audioTagProvider, doubaoVoiceField, getSoundEffectsModeFlags, resolveSoundEffectsScope, type SoundEffectsScope } from '../shared.js'
import { editApiKeyDraft, editOpenApiTokenDraft, hasPendingProviderKey, type DraftSettings } from './draft.js'
import type { OpenApiSettingsProps } from './open-api-settings.js'
import { activeEngineKey, engineStateStore, registeredExternalEngine } from '../engine-state.js'
import { invalidateApiKeyStatus } from '../conversation/api-key-status.js'
import { PreviewPlayer, type PreviewView } from '../playback/preview-player.js'
import { resolvedSettingsSnapshot, useSettingsTranslation } from './scope.js'
import { WorkbenchShell } from './workbench-shell.js'
import { WorkbenchPanels } from './workbench-panels.js'
import { VoiceSliders } from './workbench-controls.js'
import { ANNOUNCEMENT_TOGGLE_FIELDS, HostToggles } from './announcement-settings.js'
import { AvatarStyleContext } from './controls/voice-avatar.js'
import { DETAIL_FIELDS, type DetailsModuleProps } from './details-module.js'
import { type PreviewModuleProps } from './preview-module.js'
import { createPreviewTextDraft } from './preview-text.js'
import { CALL_FIELDS } from './call-fields.js'
import { providerLabelKey } from './provider-label.js'
import type { StudioModuleProps } from './studio-module.js'
import { HistoryModule } from './history-module.js'
import { PERSONALIZATION_FIELDS } from './sound-effects-module.js'
import type { SwitchModuleProps } from './switch-module.js'
import { writeMinimalMode } from './minimal-mode.js'
import { IDLE_PLUGIN_CHANGES } from '../plugin-activity.js'
import type { EditableSettingField } from './types.js'
import type { ActivationGuideProps } from './activation-guide.js'
import { lazyPanel } from '../lazy-panel.js'
import { unrestrictedAudioFocus } from '../playback/tab-audio-focus.js'
import { isSpeechBusy } from '../announcements/speech-activity.js'
import { SettingsSearchContext } from './settings-search-context.js'
import { WORKBENCH_CLIENT_STYLES } from '../style/workbench.js'
import { useClientStyle } from '../style/inject.js'
import { studioWorkspaceStore } from '../studio/studio-workspace-store.js'
import { isStudioProgressVisible, StudioProcessingSound } from './studio-processing-sound.js'
import type { ComponentSettingsId } from './component-settings-types.js'
import type { SettingsCardProps } from './card.js'
import { useSettingsDraft, pickSettings, shouldOpenFeatureGuide } from './use-settings-draft.js'
import { usePreviewVoiceSummary } from './use-preview-voice-summary.js'
import { useWorkbenchNavigation } from './use-workbench-navigation.js'
import { CallConflictDialog, renderSaveDock } from './settings-save.js'

const AudioHistoryPage = lazyPanel(() => import('../history/audio-history-page.js').then(m => m.AudioHistoryPage))
const StudioPage = lazyPanel(() => import('../studio/studio-page.js').then(m => m.StudioPage))
const ActivationGuide = lazyPanel<ActivationGuideProps>(() => import('./activation-guide.js').then(m => m.ActivationGuide), { silentLoading: true })
const VOICE_FIELDS = new Set<EditableSettingField>(['doubaoModel', 'doubaoVoice', 'doubaoV3Voice', 'doubaoClonedVoice', 'fishModel', 'fishVoice', 'breezeModel', 'breezeVoice', 'breezeInstruction', 'model', 'voice', 'doubaoInstruction', 'instruction', 'voiceDesignPrompt', 'localSpeechMode', 'localVoiceEngine', 'localVoiceURI', 'mossBaseURL'])
const SettingsStudio = memo(lazyPanel<StudioModuleProps>(() => import('./studio-module.js').then(module => module.StudioModule)))
const SettingsHistory = memo(HistoryModule)

function useSettingsActions<T extends Record<string, (...args: never[]) => unknown>>(actions: T): T {
  const current = useRef(actions)
  const useCommitEffect = typeof window !== 'undefined' && typeof document !== 'undefined' && typeof document.createElement === 'function' ? useLayoutEffect : useEffect
  useCommitEffect(() => { current.current = actions }, [actions])
  return useMemo(() => Object.fromEntries(Object.keys(current.current).map(name => [name, (...args: never[]) => current.current[name]?.(...args)])) as T, [])
}

interface PageProps extends Omit<SettingsCardProps, 'view'> {
  onOpenComponentSettings?: ((component: ComponentSettingsId) => void) | undefined
  onDirtyChange: (dirty: boolean) => void
  discardRef: RefObject<(() => void) | null>
}

export const SettingsPage = memo(function SettingsPage(props: PageProps): ReactElement | null {
  const {
    scope, t: translate, localeRevision, controller, history, speechActivity, beforePreview, beforeHistoryPlayback,
    standalone = false, onOpenPluginSettings, onSidebarChange, onOpenProviderSettings, onOpenComponentSettings,
    onDirtyChange, discardRef, onWriteWithDsh, maintenance, changes: pluginChanges = IDLE_PLUGIN_CHANGES, audioFocus = unrestrictedAudioFocus,
  } = props
  const t = useSettingsTranslation(translate, localeRevision)
  useClientStyle('workbench', WORKBENCH_CLIENT_STYLES)
  const [textDraft] = useState(createPreviewTextDraft)
  const hasPreviewText = useSyncExternalStore(textDraft.subscribe, textDraft.hasText, textDraft.hasText)
  const previewText = () => textDraft.getSnapshot() ?? t('settings.previewDefaultText')
  const [sample, setSample] = useState<{ value: string; label: string } | null>(null)
  const [previewView, setPreviewView] = useState<PreviewView>({ status: 'idle', source: null, error: null })
  const [previewPlayer] = useState(() => new PreviewPlayer(setPreviewView, history))
  const settings = useSettingsDraft({ scope, t, previewPlayer, pluginChanges, onSidebarChange, onDirtyChange, discardRef })
  const {
    snapshot, changing, writable, draft, changes, apiKeys, externalDraft, effectiveProvider, externalAvailable, registeredExternal, external,
    configuring, setConfiguring, keyProvider, apiKey, pendingKeys, apiKeyMessage, apiKeyStatus, apiKeyViewState, apiKeyInvalid,
    openApiStatus, openApiToken, openApiPendingClear, lastSavedOpenApiToken, setLastSavedOpenApiToken,
    state, validationError, fieldOverridden,
    edit, setEdits, resetField, save, discard, clearSaveMessage,
  } = settings
  const navigation = useWorkbenchNavigation({ scope, t, previewPlayer, history, maintenance, settings })
  const {
    page, studioTab, activePage, historyOpen, studioExpanded, setStudioExpanded, historyExpanded, setHistoryExpanded,
    query, setQuery, prefsTab, setPrefsTab, minimalMode, search, navigate, studioSetupProvider, studioSetupReturnRef,
    apiKeyRef, focusApiKey, configureProvider, configureStudioProvider,
  } = navigation
  const { voiceCallEnabled, autoPlay, soundEnabled, voiceVolume, voiceRate, soundVolume, soundPack, taskSounds, clickSounds,
    mossEnabled, localVoiceEngine, provider, doubaoEnabled, fishEnabled, breezeEnabled,
    avatarStyle, showHoloCards, showAvatarStyle } = draft
  const effectiveAvatarStyle = showAvatarStyle ? avatarStyle : 'default'
  const [guideOpen, setGuideOpen] = useState(false)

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
      previous = next
      previousExternal = nextExternal
      previousProvider = engineStateStore.getSnapshot().engine?.provider
    })
  }, [previewPlayer])
  useEffect(() => speechActivity?.register(() => isSpeechBusy(previewPlayer.getView().status), () => previewPlayer.stop()), [speechActivity, previewPlayer])
  useEffect(() => audioFocus.subscribe(() => { if (!audioFocus.canPlay()) previewPlayer.stop() }), [audioFocus, previewPlayer])
  useEffect(() => () => { void previewPlayer.dispose() }, [previewPlayer])
  useEffect(() => { controller.update({ enabled: soundEnabled, volume: soundVolume, pack: soundPack, taskSounds, clickSounds }) }, [clickSounds, controller, soundEnabled, soundPack, soundVolume, taskSounds])
  useEffect(() => () => {
    const a = resolvedSettingsSnapshot(scope.getSnapshot())
    controller.update({ enabled: a.soundEnabled, volume: a.soundVolume, pack: a.soundPack, taskSounds: a.taskSounds, clickSounds: a.clickSounds })
  }, [controller, scope])
  useEffect(() => { previewPlayer.setVolume(voiceVolume) }, [previewPlayer, voiceVolume])

  const claimPlayback = (): boolean => {
    if (pluginChanges.getSnapshot()) return false
    audioFocus.claim()
    if (!audioFocus.canPlay()) return false
    previewPlayer.stop()
    beforeHistoryPlayback?.()
    return true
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
      if (soundEnabled && clickSounds) controller.play('select')
      previewPlayer.stop()
      edit(next === 'external' ? { useExternalProvider: true } : registeredExternal ? { provider: next, useExternalProvider: false } : { provider: next })
    },
    changeVoiceCallEnabled(next: boolean) {
      if (soundEnabled && clickSounds && audioFocus.canPlay()) controller.play(next ? 'toggle-on' : 'toggle-off')
      change('voiceCallEnabled', next)
    },
    changeAutoPlay(next: boolean) {
      if (soundEnabled && clickSounds && audioFocus.canPlay()) controller.play(next ? 'toggle-on' : 'toggle-off')
      change('autoPlay', next)
    },
    changeSoundScope(nextScope: SoundEffectsScope) {
      const { taskSounds: nt, clickSounds: nc } = getSoundEffectsModeFlags(nextScope)
      controller.update({ enabled: soundEnabled, taskSounds: nt, clickSounds: nc, volume: soundVolume, pack: soundPack })
      edit({ taskSounds: nt, clickSounds: nc })
    },
    changeSoundEnabled(next: boolean) {
      const { taskSounds: nt, clickSounds: nc } = getSoundEffectsModeFlags(resolveSoundEffectsScope(taskSounds, clickSounds))
      if (!next && soundEnabled && clickSounds) controller.play('toggle-off')
      controller.update({ enabled: next, taskSounds: nt, clickSounds: nc, volume: soundVolume, pack: soundPack })
      if (next && nc) controller.play('toggle-on')
      edit({ soundEnabled: next, taskSounds: nt, clickSounds: nc })
    },
    changeApiKey(next: string) {
      if (previewPlayer.getView().error === 'save-key-first') previewPlayer.stop()
      setEdits(c => editApiKeyDraft(c, keyProvider, next))
      clearSaveMessage()
    },
    changeOpenApiToken(next: string) {
      setEdits(c => editOpenApiTokenDraft(c, next, 'set'))
      clearSaveMessage()
    },
    clearOpenApiToken() {
      setEdits(c => editOpenApiTokenDraft(c, '', 'clear'))
      clearSaveMessage()
    },
    changeExternal(next: Parameters<typeof externalDraft.change>[0]) {
      previewPlayer.stop()
      externalDraft.change(next)
      clearSaveMessage()
    },
    update<K extends EditableSettingField>(field: K, next: DraftSettings[K]) {
      if (VOICE_FIELDS.has(field)) previewPlayer.stop()
      if (shouldOpenFeatureGuide(field, draft.showFeatureGuide, next)) setGuideOpen(true)
      change(field, next)
    },
    changeVoiceDesignPrompt(next: string) {
      previewPlayer.stop()
      edit({ voiceDesignPrompt: next, voiceDesignCustomPrompt: next })
    },
    changeMossVoice(voiceId: string, voiceName: string) {
      previewPlayer.stop()
      edit({ mossVoice: voiceId, mossVoiceName: voiceName })
    },
    changeMossEnabled(next: boolean) {
      previewPlayer.stop()
      edit(!next && localVoiceEngine === 'moss' ? { mossEnabled: next, localVoiceEngine: 'browser' } : { mossEnabled: next })
    },
    changeProviderEnabled(target: keyof typeof TTS_PROVIDER_SWITCH, next: boolean) {
      previewPlayer.stop()
      edit({ [TTS_PROVIDER_SWITCH[target]]: next, ...(!next && provider === target ? { provider: 'xiaomi' } : {}) })
    },
    toggleStudio() { setStudioExpanded(open => !open) }, toggleHistory() { setHistoryExpanded(open => !open) },
    claimPlayback,
    navigate,
    openHistory() { navigate('archive') },
    openStudio(tab?: 'scripts' | 'roles' | 'tasks') { navigate('studio', tab) },
    sampleVoice(value: string, label: string) { togglePreview(previewText(), { value, label }) },
    openComponentSettings(component: ComponentSettingsId) {
      previewPlayer.stop()
      onOpenComponentSettings?.(component)
    },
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
    toggleMinimalMode() {
      const next = !minimalMode
      writeMinimalMode(next)
      if (next) previewPlayer.stop()
    }, changeVoiceVolume(v: number) { change('voiceVolume', v) }, changeVoiceRate(v: number) { change('voiceRate', v) }, changeSoundVolume(v: number) { change('soundVolume', v) }, changeSoundPack(v: DraftSettings['soundPack']) { change('soundPack', v) },
    changeAcceptExternalProviders(v: boolean) {
      previewPlayer.stop()
      edit(v ? { acceptExternalProviders: true } : { acceptExternalProviders: false, useExternalProvider: false })
    },
    changeQqbotEnabled(v: boolean) { change('qqbotEnabled', v) }, changeAnnouncementSources(v: DraftSettings['announcementSources']) { change('announcementSources', v) },
    resetAnnouncementSources() { resetField('announcementSources') },
    resetMaintenanceDraft() {
      discard()
      setLastSavedOpenApiToken('')
      invalidateApiKeyStatus()
    },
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
  const previewVoiceSummary = usePreviewVoiceSummary(settings, t)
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
  const saveDock = renderSaveDock(settings, navigation, t)
  return <AvatarStyleContext.Provider value={effectiveAvatarStyle}>
    <StudioProcessingSound controller={controller} enabled={soundEnabled && taskSounds} visible={studioProgressVisible} audioFocus={audioFocus} />
    <SettingsSearchContext.Provider value={search}>
      <WorkbenchShell standalone={standalone} t={t} minimal={minimalMode} page={activePage} navigate={actions.navigate}
        hasArchive={!!history} query={query} onQueryChange={setQuery} footer={saveDock}>
        {changing ? <p className="xmimo-tts-plugin-status" role="status">{t('plugin.changing')}</p> : <WorkbenchPanels
          page={activePage} navigate={actions.navigate} switches={switches} details={details} preview={preview}
          onSetupKey={() => {
            focusApiKey.current = true
            navigate('providers')
          }}
          setupRequired={!external && draft.localSpeechMode !== 'local-first' && apiKeyViewState === 'missing'}
          recordings={{ history, minimal: minimalMode, volume: voiceVolume, voiceRate, speechActivity, beforePlayback: actions.claimPlayback,
            onOpenHistory: actions.openHistory, expanded: studioExpanded || historyExpanded,
            collapse: () => {
              setStudioExpanded(false)
              setHistoryExpanded(false)
            } }}
          samples={{ t, showAvatars: showAvatarStyle, active: isSpeechBusy(previewView.status) ? sample?.value ?? null : null,
            enabled: !changing && hasPreviewText, sample: actions.sampleVoice }}
          providers={{ t, writable, activeProvider: effectiveProvider, pendingKeys, doubaoEnabled, fishEnabled, breezeEnabled, mossEnabled, acceptExternalProviders: draft.acceptExternalProviders,
            onAcceptExternalProvidersChange: actions.changeAcceptExternalProviders, onMossEnabledChange: actions.changeMossEnabled,
            onProviderEnabledChange: actions.changeProviderEnabled,
            onConfigureProvider: configureProvider }}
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
              configureStudioProvider(target)
            }}
          />}
          {historyOpen && history && <AudioHistoryPage history={history} t={t} volume={voiceVolume} voiceRate={voiceRate}
            playbackControls={<>
              <HostToggles t={t} writable={writable} draft={draft} fields={['savingReplay']}
                overrides={ANNOUNCEMENT_TOGGLE_FIELDS.filter(fieldOverridden)} onChange={actions.update} resetField={actions.resetField} />
              <VoiceSliders settings={details} />
            </>} onMaintenance={maintenance ? () => {
              setPrefsTab('general')
              navigate('appearance')
            } : undefined}
            minimalMode={minimalMode} speechActivity={speechActivity} beforePlayback={claimPlayback} />}
        </WorkbenchPanels>}
      </WorkbenchShell>
    </SettingsSearchContext.Provider>
    <CallConflictDialog settings={settings} t={t} />
    {guideOpen ? <ActivationGuide
      packageName="dsh-xiaomi-tts" t={t} scope={scope} preview changes={pluginChanges}
      openWorkbenchLabel={t('onboarding.previewVoices')} onOpenWorkbench={() => navigate('voices')} onOpenDetails={() => setGuideOpen(false)}
      onNeverRemind={() => edit({ showFeatureGuide: false })} onDismiss={() => setGuideOpen(false)}
    /> : null}
  </AvatarStyleContext.Provider>
})
