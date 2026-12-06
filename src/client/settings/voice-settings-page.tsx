import { useMemo, type ReactElement } from 'react'
import { LuBookOpen, LuSettings, AiFillGithub } from '../icons.js'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { extendTranslate } from '../core-localization.js'
import { workbenchEn, workbenchZh } from './workbench-copy.js'
import { sidebarEn, sidebarZh } from './sidebar-copy.js'
import { studioEn, studioZh } from '../studio/studio-copy.js'
import { SettingsCard as BaseSettingsCard } from './card.js'
import type { SettingsCardProps } from './card.js'
import { MANUAL_URL, SOURCE_URL } from './plugin-links.js'
import { QqGroupAction } from './voice-reading-links.js'
import { TTS_HISTORY_EMPTY_ASSET_ROUTE } from '../shared.js'
import { hostRoute } from '../host-route.js'
import { SettingsSearchInput } from './settings-search-input.js'
export { VoiceReadingSection } from './voice-reading-section.js'
export type { VoiceReadingSectionProps, VoiceReadingSectionInjected } from './voice-reading-section.js'
const WORKBENCH_DICTS = {
  zh: { ...workbenchZh, ...sidebarZh, ...studioZh, 'history.shortTitle': '历史记录', 'history.download': '下载' },
  en: { ...workbenchEn, ...sidebarEn, ...studioEn, 'history.shortTitle': 'History', 'history.download': 'Download' },
}
export function SettingsCard(props: SettingsCardProps): ReactElement {
  const t = useMemo(() => extendTranslate(props.t, WORKBENCH_DICTS), [props.t]); return <BaseSettingsCard {...props} t={t} />
}
export type VoiceSettingsPageProps = Omit<SettingsCardProps, 'view' | 'renderHeader'> & { onOpenPluginSettings: () => void }
export function VoiceSettingsPage(props: VoiceSettingsPageProps): ReactElement {
  const t = useMemo(() => extendTranslate(props.t, WORKBENCH_DICTS), [props.t])
  return <section className="xmimo-ui-scope xmimo-tts-settings-page" aria-label={t('settings.voiceSettingsNav')}>
    <div className="xmimo-tts-settings-page-content">
      <BaseSettingsCard {...props} t={t} view="page" renderHeader={search => <header className="xmimo-tts-settings-page-header">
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
        <div className="xmimo-voice-reading-actions xmimo-tts-settings-page-actions">
          {search ? <SettingsSearchInput t={t} {...search} /> : null}
          <div className="xmimo-tts-settings-page-links">
            <Tooltip label={t('settings.pluginDetails')} side="bottom" align="end" portal>
              <button type="button" className="xmimo-voice-reading-action" aria-label={t('settings.pluginDetails')} onClick={props.onOpenPluginSettings}>
                <LuSettings size={16} aria-hidden="true" />
              </button>
            </Tooltip>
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
      </header>} />
    </div>
  </section>
}
