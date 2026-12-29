import { useCallback, useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TtsSettings } from '../shared.js'
import type { Translate } from '../localization.js'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { useSettingsTranslation } from './scope.js'
import type { SoundEffectsController } from '../sound-effects/types.js'
import type { SnapshotSource } from '../plugin-activity.js'
import type { AudioHistory } from '../history/audio-history.js'
import { lazyPanel } from '../lazy-panel.js'
import type { AudioFocus } from '../playback/tab-audio-focus.js'
import type { SpeechActivity } from '../announcements/speech-activity.js'
import type { ComponentSettingsAccess, ComponentSettingsId } from './component-settings-types.js'
import type { ComponentSettingsContentProps } from './component-settings-content.js'
import { SettingsPage } from './settings-page.js'

export { isStudioProgressVisible, collectNewlyCompletedStudioTaskIds } from './studio-processing-sound.js'
export { shouldOpenFeatureGuide } from './use-settings-draft.js'

const ComponentSettingsContent = lazyPanel<ComponentSettingsContentProps>(() => import('./component-settings-content.js').then(m => m.ComponentSettingsContent))

export interface SettingsCardProps {
  view: 'summary' | 'page'
  standalone?: boolean
  onOpenPluginSettings?: (() => void) | undefined
  onSidebarChange?: ((mounted: boolean) => void) | undefined
  onOpenProviderSettings?: ((bundle: string) => void) | undefined
  onWriteWithDsh?: (() => Promise<boolean> | boolean | void) | undefined
  scope: ConfigForm<TtsSettings>
  t: Translate
  localeRevision?: SnapshotSource<number> | undefined
  controller: SoundEffectsController
  beforePreview?: (() => void) | undefined
  beforeHistoryPlayback?: (() => void) | undefined
  changes?: SnapshotSource<boolean> | undefined
  history?: AudioHistory | undefined
  audioFocus?: AudioFocus | undefined
  speechActivity?: SpeechActivity | undefined
  componentSettings?: ComponentSettingsAccess | undefined
  maintenance?: boolean
}

export function SettingsCard(props: SettingsCardProps): ReactElement | null { return props.view === 'summary' ? <>{props.t('settings.description')}</> : <SettingsPageContainer {...props} /> }
type ComponentSettingsExit = 'close' | 'manage' | 'host-asr' | 'plugin' | { bundle: string }

function SettingsPageContainer(props: SettingsCardProps): ReactElement {
  const t = useSettingsTranslation(props.t, props.localeRevision)
  const [component, setComponent] = useState<ComponentSettingsId | null>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const discardWorkbench = useRef<(() => void) | null>(null)
  const [workbenchDirty, setWorkbenchDirty] = useState(false)
  const [componentDirty, setComponentDirty] = useState(false)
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
    setPendingLeave(null)
    setComponent(null)
    setComponentDirty(false)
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
