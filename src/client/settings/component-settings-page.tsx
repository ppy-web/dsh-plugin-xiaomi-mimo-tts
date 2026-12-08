import { useEffect, useRef, type ReactElement } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../../types/settings.js'
import type { Translate } from '../localization.js'
import { IDLE_PLUGIN_CHANGES, type SnapshotSource } from '../plugin-activity.js'
import { lazyPanel } from '../lazy-panel.js'
import { useSettingsTranslation } from './scope.js'
import type { QqbotSpeechSettingsProps } from './qqbot-settings.js'
import type { PassportSettingsProps } from './passport-settings.js'
import type { ComponentSettingsAccess, ComponentSettingsId } from './component-settings-types.js'

const QqbotSpeechSettings = lazyPanel<QqbotSpeechSettingsProps>(() => import('./qqbot-panels.js').then(module => module.QqbotSpeechSettings))
const PassportSettingsPage = lazyPanel<PassportSettingsProps>(() => import('./passport-settings.js').then(module => module.PassportSettingsPage))

export interface ComponentSettingsPageProps {
  component: ComponentSettingsId; access: ComponentSettingsAccess; scope: ConfigForm<TtsSettings>; t: Translate
  changes?: SnapshotSource<boolean> | undefined; localeRevision?: SnapshotSource<number> | undefined; onBack: () => void; onManageComponents: () => void; onOpenHostAsrSettings: () => void
  onDirtyChange: (dirty: boolean) => void; workbenchDirty: boolean
}

export function ComponentSettingsPage({ component, access, scope, t: translate, changes = IDLE_PLUGIN_CHANGES, localeRevision, onBack, onManageComponents, onOpenHostAsrSettings, onDirtyChange, workbenchDirty }: ComponentSettingsPageProps): ReactElement {
  const t = useSettingsTranslation(translate, localeRevision); const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [component])
  const title = t(component === 'qqbot' ? 'settings.qqbotComponent' : 'settings.passportComponent')
  return <section className="xmimo-ui-scope xmimo-tts-component-page" aria-label={title}>
    <header className="xmimo-tts-component-header">
      <button type="button" className="xmimo-tts-component-nav" onClick={onBack}>← {t('history.backToSettings')}</button>
      <div className="xmimo-tts-component-heading">
        <h2 ref={heading} tabIndex={-1}>{title}</h2>
        <button type="button" className="xmimo-tts-component-nav" onClick={onManageComponents}>{t('settings.manageComponents')}</button>
      </div>
    </header>
    {workbenchDirty ? <p className="xmimo-tts-component-note">{t('settings.componentSavedValues')}</p> : null}
    {component === 'qqbot'
      ? <QqbotSpeechSettings view="page" scope={scope} personaScope={access.qqbotScope} t={t} changes={changes} localeRevision={localeRevision} onDirtyChange={onDirtyChange} />
      : <PassportSettingsPage view="page" scope={access.passportScope} ttsScope={scope} t={t} changes={changes} localeRevision={localeRevision} onDirtyChange={onDirtyChange} openHostAsrSettings={onOpenHostAsrSettings} />}
  </section>
}
