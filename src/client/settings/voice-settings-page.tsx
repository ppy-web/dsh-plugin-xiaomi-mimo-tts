import { useMemo, type ReactElement } from 'react'
import { extendTranslate } from '../core-localization.js'
import { workbenchEn, workbenchZh } from './workbench-copy.js'
import { sidebarEn, sidebarZh } from './sidebar-copy.js'
import { studioSummaryEn, studioSummaryZh } from '../studio/studio-summary-copy.js'
import { SettingsCard as BaseSettingsCard, type SettingsCardProps } from './card.js'

export type { VoiceReadingSectionProps, VoiceReadingSectionInjected } from './voice-reading-section.js'
const WORKBENCH_DICTS = {
  zh: { ...workbenchZh, ...sidebarZh, ...studioSummaryZh, 'history.download': '下载' },
  en: { ...workbenchEn, ...sidebarEn, ...studioSummaryEn, 'history.download': 'Download' },
}

export function SettingsCard(props: SettingsCardProps): ReactElement {
  const t = useMemo(() => extendTranslate(props.t, WORKBENCH_DICTS), [props.t])
  return <BaseSettingsCard {...props} t={t} />
}

export type VoiceSettingsPageProps = Omit<SettingsCardProps, 'view' | 'standalone'> & { onOpenPluginSettings: () => void }

export function VoiceSettingsPage(props: VoiceSettingsPageProps): ReactElement {
  return <SettingsCard {...props} view="page" standalone />
}
