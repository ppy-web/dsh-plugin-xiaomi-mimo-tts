import { TTS_PROVIDERS, type TtsProvider } from '../../types/providers.js'
import type { StudioRoleProvider } from '../../types/studio.js'
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { TtsSettings } from '../shared.js'
import type { Translate } from '../localization.js'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { PreviewPlayer } from '../playback/preview-player.js'
import type { PrefsTab, WorkbenchPage } from './workbench-navigation.js'
import { subscribeCallSettings } from './open-call-settings.js'
import { readMinimalMode, subscribeMinimalMode } from './minimal-mode.js'
import type { AudioHistory } from '../history/audio-history.js'
import { isSpeechBusy } from '../announcements/speech-activity.js'
import { searchSettings } from './settings-search.js'
import { studioWorkspaceStore, useStudioOpenTab } from '../studio/studio-workspace-store.js'
import type { useSettingsDraft } from './use-settings-draft.js'

interface NavigationOptions {
  scope: ConfigForm<TtsSettings>
  t: Translate
  previewPlayer: PreviewPlayer
  history: AudioHistory | undefined
  maintenance: boolean | undefined
  settings: ReturnType<typeof useSettingsDraft>
}

export function useWorkbenchNavigation(options: NavigationOptions) {
  const { scope, t, previewPlayer, history, maintenance, settings } = options
  const { draft, configuring, setConfiguring, external, writable } = settings
  const { provider, model, voiceCallEnabled, soundEnabled, mossEnabled, localVoiceEngine } = draft
  const [studioSetupProvider, setStudioSetupProvider] = useState<StudioRoleProvider | null>(null)
  const [page, setPage] = useState<WorkbenchPage>('overview')
  const studioTab = useStudioOpenTab()
  const activePage = studioTab !== null ? 'studio' : page
  const historyOpen = activePage === 'archive' && !!history
  const [studioExpanded, setStudioExpanded] = useState(false)
  const [historyExpanded, setHistoryExpanded] = useState(false)
  const [query, setQuery] = useState('')
  const [prefsTab, setPrefsTab] = useState<PrefsTab>('display')
  useEffect(() => subscribeCallSettings(scope, () => {
    studioWorkspaceStore.setOpenTab(null)
    setStudioSetupProvider(null)
    setConfiguring(null)
    setPage('call')
    setQuery('')
  }), [scope, setConfiguring])
  const deferredQuery = useDeferredValue(query)
  const externalName = external?.name, doubaoClone = draft.doubaoModel === 'seed-icl-2.0'
  const minimalMode = useSyncExternalStore(subscribeMinimalMode, readMinimalMode, () => false)
  const search = useMemo(() => searchSettings(deferredQuery, t, {
    provider, externalName, voiceDesign: model === 'mimo-v2.5-tts-voicedesign', doubaoClone, voiceCallEnabled, soundEnabled, mossEnabled, mossSelected: mossEnabled && localVoiceEngine === 'moss', minimal: minimalMode, maintenance: maintenance === true, hasArchive: !!history,
  }), [deferredQuery, t, provider, externalName, model, doubaoClone, voiceCallEnabled, soundEnabled, mossEnabled, localVoiceEngine, minimalMode, maintenance, history])
  const apiKeyRef = useRef<HTMLInputElement>(null)
  const focusApiKey = useRef(false)
  const studioSetupReturnRef = useRef<HTMLButtonElement>(null)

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
    if (studioTab !== null || studioSetupProvider === null) return
    const returnButton = studioSetupReturnRef.current
    const mossSwitch = studioSetupProvider === 'moss' ? returnButton?.parentElement?.querySelector<HTMLButtonElement>('[data-studio-moss-setting] [role="switch"]') : null
    const field = studioSetupProvider === 'moss' ? mossSwitch : apiKeyRef.current
    const target = field ?? returnButton
    target?.focus()
  }, [studioTab, studioSetupProvider])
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

  function configureProvider(target: TtsProvider): void {
    if (!writable) return
    if (activePage === 'providers' && !search && target === configuring) return focusCredential()
    if (activePage !== 'providers') navigate('providers')
    else setQuery('')
    focusApiKey.current = true
    setConfiguring(target)
  }

  function configureStudioProvider(target: StudioRoleProvider): void {
    setStudioSetupProvider(target)
    setConfiguring(TTS_PROVIDERS.find(item => item === target) ?? null)
    setQuery('')
    setPage('providers')
    studioWorkspaceStore.setOpenTab(null, true)
  }

  return {
    page, studioTab, activePage, historyOpen, studioExpanded, setStudioExpanded, historyExpanded, setHistoryExpanded,
    query, setQuery, prefsTab, setPrefsTab, minimalMode, search, navigate, studioSetupProvider, studioSetupReturnRef,
    apiKeyRef, focusApiKey, configureProvider, configureStudioProvider,
  }
}
