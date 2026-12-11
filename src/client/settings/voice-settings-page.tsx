import { useMemo, type ReactElement } from 'react'
import { LuBookOpen, LuSettings, AiFillGithub } from '../icons.js'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { extendTranslate } from '../core-localization.js'
import { workbenchEn, workbenchZh } from './workbench-copy.js'
import { sidebarEn, sidebarZh } from './sidebar-copy.js'
import { studioEn, studioZh } from '../studio/studio-copy.js'
import { SettingsCard as BaseSettingsCard } from './card.js'
import type { SettingsCardProps, SettingsHeaderSlot } from './card.js'
import { MANUAL_URL, SOURCE_URL } from './plugin-links.js'
import { QqGroupAction } from './voice-reading-links.js'
import { TTS_HISTORY_EMPTY_ASSET_ROUTE } from '../shared.js'
import { hostRoute } from '../host-route.js'
import { SettingsSearchInput } from './settings-search-input.js'
import type { Translate } from '../localization.js'
export { VoiceReadingSection } from './voice-reading-section.js'
export type { VoiceReadingSectionProps, VoiceReadingSectionInjected } from './voice-reading-section.js'
const WORKBENCH_DICTS = {
  zh: { ...workbenchZh, ...sidebarZh, ...studioZh, 'history.download': '下载' },
  en: { ...workbenchEn, ...sidebarEn, ...studioEn, 'history.download': 'Download' },
}
function WorkbenchHeaderActions({ t, slot, onOpenPluginSettings }: {
  t: Translate; slot?: SettingsHeaderSlot | undefined; onOpenPluginSettings?: (() => void) | undefined
}): ReactElement {
  return <div className="xmimo-voice-reading-actions xmimo-tts-settings-page-actions">
    {slot?.search ? <SettingsSearchInput t={t} {...slot.search} /> : null}
    <div className="xmimo-tts-settings-page-links">
      {slot?.controls ? <>
        {slot.controls}
        <span className="xmimo-tts-settings-page-divider" aria-hidden="true" />
      </> : null}
      {onOpenPluginSettings ? <Tooltip label={t('settings.pluginDetails')} side="bottom" align="end" portal>
        <button type="button" className="xmimo-voice-reading-action" aria-label={t('settings.pluginDetails')} onClick={onOpenPluginSettings}>
          <LuSettings size={16} aria-hidden="true" />
        </button>
      </Tooltip> : null}
      <Tooltip label={t('detail.manual')} side="bottom" align="end" portal>
        <a className="xmimo-voice-reading-action" href={MANUAL_URL} target="_blank" rel="noopener noreferrer" aria-label={t('detail.manual')}>
          <LuBookOpen size={16} aria-hidden="true" />
        </a>
      </Tooltip>
      <QqGroupAction t={t} />
      <Tooltip label={t('settings.voiceReadingSource')} side="bottom" align="end" portal>
        <a className="xmimo-voice-reading-action" href={SOURCE_URL} target="_blank" rel="noopener noreferrer" aria-label={t('settings.voiceReadingSource')}>
          <AiFillGithub size={16} aria-hidden="true" focusable="false" />
        </a>
      </Tooltip>
    </div>
  </div>
}
export function SettingsCard(props: SettingsCardProps): ReactElement {
  const t = useMemo(() => extendTranslate(props.t, WORKBENCH_DICTS), [props.t])
  const renderHeader = props.renderHeader ?? (slot => slot
    ? <div className="xmimo-ui-scope xmimo-tts-embedded-toolbar"><WorkbenchHeaderActions t={t} slot={slot} /></div>
    : null)
  return <BaseSettingsCard {...props} t={t} renderHeader={renderHeader} />
}
export type VoiceSettingsPageProps = Omit<SettingsCardProps, 'view' | 'renderHeader'> & { onOpenPluginSettings: () => void }
export function VoiceSettingsPage(props: VoiceSettingsPageProps): ReactElement {
  const t = useMemo(() => extendTranslate(props.t, WORKBENCH_DICTS), [props.t])
  return <section className="xmimo-ui-scope xmimo-tts-settings-page" aria-label={t('settings.voiceSettingsNav')}>
    <div className="xmimo-tts-settings-page-content">
      <BaseSettingsCard {...props} t={t} view="page" renderHeader={slot => <header className="xmimo-tts-settings-page-header">
        <div className="xmimo-tts-settings-page-identity">
          <div className="xmimo-tts-settings-page-icon"> <img src={hostRoute(TTS_HISTORY_EMPTY_ASSET_ROUTE)} width={56} height={56} alt="" /> </div>
          <div className="xmimo-tts-settings-page-heading">
            <h1>
              <span className="xmimo-tts-settings-page-title">{t('settings.voiceSettingsNav')}</span>
              <span className="xmimo-tts-settings-page-wave" aria-hidden="true"> <span /><span /><span /><span /><span /> </span>
            </h1>
            <p>{t('settings.voiceSettingsDescription')}</p>
          </div>
        </div>
        <WorkbenchHeaderActions t={t} slot={slot} onOpenPluginSettings={props.onOpenPluginSettings} />
      </header>} />
    </div>
  </section>
}
