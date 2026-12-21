import type { ReactElement, ReactNode } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../../types/settings.js'
import type { Translate } from '../localization.js'
import { IDLE_PLUGIN_CHANGES, type SnapshotSource } from '../plugin-activity.js'
import { lazyPanel } from '../lazy-panel.js'
import type { QqbotSpeechSettingsProps } from './qqbot-settings.js'
import type { PassportSettingsProps } from './passport-settings.js'
import type { ComponentSettingsAccess, ComponentSettingsId } from './component-settings-types.js'

const QqbotSpeechSettings = lazyPanel<QqbotSpeechSettingsProps>(() => import('./qqbot-panels.js').then(module => module.QqbotSpeechSettings))
const PassportSettingsPage = lazyPanel<PassportSettingsProps>(() => import('./passport-settings.js').then(module => module.PassportSettingsPage))

export interface ComponentSettingsContentProps {
  component: ComponentSettingsId; access: ComponentSettingsAccess; scope: ConfigForm<TtsSettings>; t: Translate
  changes?: SnapshotSource<boolean> | undefined; localeRevision?: SnapshotSource<number> | undefined
  onOpenHostAsrSettings: () => void; onDirtyChange: (dirty: boolean) => void; headerAction?: ReactNode
}

export function ComponentSettingsContent({ component, access, scope, t, changes = IDLE_PLUGIN_CHANGES, localeRevision, onOpenHostAsrSettings, onDirtyChange, headerAction }: ComponentSettingsContentProps): ReactElement {
  return component !== 'passport'
    ? <QqbotSpeechSettings view="page" initialTab={component === 'qqbot-persona' ? 'persona' : 'speech'} scope={scope} personaScope={access.qqbotScope} t={t} changes={changes} localeRevision={localeRevision} onDirtyChange={onDirtyChange} headerAction={headerAction} />
    : <PassportSettingsPage view="page" scope={access.passportScope} ttsScope={scope} t={t} changes={changes} localeRevision={localeRevision} onDirtyChange={onDirtyChange} openHostAsrSettings={onOpenHostAsrSettings} headerAction={headerAction} />
}
