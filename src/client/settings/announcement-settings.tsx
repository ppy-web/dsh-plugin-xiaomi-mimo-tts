import type { ReactElement, ReactNode } from 'react'
import { Switch, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { RiArrowDownSLine, RiPlugLine, RiSettings3Line } from '../icons.js'
import { ANNOUNCEMENT_SOURCES, type AnnouncementSourceId } from '../../types/settings.js'
import type { Translate } from '../localization.js'
import { SettingFieldHeading } from './field-heading.js'
import { FieldInfo } from './controls/field-info.js'
import { useNestedDisclosure } from './use-nested-disclosure.js'
import { useSettingsSearch } from './settings-search-context.js'
import type { ComponentSettingsId } from './component-settings-types.js'
export type AnnouncementToggleField = 'voiceRecognitionService' | 'savingReplay' | 'directorModeEnabled' | 'avoidHostReadAloud' | 'showInHostSettings' | 'showFeatureGuide' | 'importantAnnouncementsFirst'
export interface AnnouncementToggle { value: boolean; overridden: boolean; onChange: (value: boolean) => void; onReset: () => void }
export interface AnnouncementSettingsProps {
  children?: ReactNode | ((open: boolean) => ReactNode); t: Translate; writable: boolean; sources: AnnouncementSourceId[]; sourcesOverridden: boolean; onSourcesChange: (sources: AnnouncementSourceId[]) => void
  onSourcesReset: () => void; qqbotEnabled: boolean; onQqbotChange: (enabled: boolean) => void; toggles: Record<AnnouncementToggleField, AnnouncementToggle>
  onOpenComponentSettings?: ((component: ComponentSettingsId) => void) | undefined
}
const HOST_SOURCE_OPTIONS = [
  { id: 'question-titles', label: 'settings.announcementsQuestions', hint: 'settings.announcementsQuestionsHint', href: null },
  { id: 'approvals', label: 'settings.announcementsApprovals', hint: 'settings.announcementsApprovalsHint', href: null },
  { id: 'job-results', label: 'settings.announcementsJobs', hint: 'settings.announcementsJobsHint', href: null },
  { id: 'subagent-results', label: 'settings.announcementsSubagents', hint: 'settings.announcementsSubagentsHint', href: null },
] as const
const PLUGIN_SOURCE_OPTIONS = [ { id: 'dsh-pet', label: 'settings.announcementsPet', hint: 'settings.announcementsPetHint', href: 'https://github.com/PC2005-cloud/dsh-pet' }] as const
export const ANNOUNCEMENT_SOURCE_OPTIONS = [...HOST_SOURCE_OPTIONS, ...PLUGIN_SOURCE_OPTIONS]
const SOURCE_GROUPS = [
  { label: 'settings.announcementsTitle', hint: 'settings.announcementsHint', options: HOST_SOURCE_OPTIONS },
  { label: 'settings.announcementsPlugins', hint: 'settings.announcementsPluginsHint', options: PLUGIN_SOURCE_OPTIONS },
] as const
const HOST_TOGGLE_ROWS = [
  { field: 'savingReplay', label: 'settings.savingReplay', hint: 'settings.savingReplayHint', offHint: 'settings.savingReplayOffHint', badge: 'settings.experimental' },
  { field: 'voiceRecognitionService', label: 'settings.voiceRecognitionService', hint: 'settings.voiceRecognitionServiceHint' },
  { field: 'directorModeEnabled', label: 'settings.directorMode', hint: 'settings.directorModeHint' },
  { field: 'avoidHostReadAloud', label: 'settings.avoidHostReadAloud', hint: 'settings.avoidHostReadAloudHint' },
  { field: 'showInHostSettings', label: 'settings.showInHostSettings', hint: 'settings.showInHostSettingsHint' },
  { field: 'showFeatureGuide', label: 'settings.showFeatureGuide', hint: 'settings.showFeatureGuideHint' },
  { field: 'importantAnnouncementsFirst', label: 'settings.importantAnnouncementsFirst', hint: 'settings.importantAnnouncementsFirstHint' },
] as const satisfies readonly { field: AnnouncementToggleField, label: string, hint: string, offHint?: string, badge?: string }[]
export const ANNOUNCEMENT_TOGGLE_FIELDS = HOST_TOGGLE_ROWS.map(row => row.field)
export function AnnouncementSettings({ children, t, sources, sourcesOverridden, onSourcesChange, onSourcesReset, qqbotEnabled, onQqbotChange, writable, toggles, onOpenComponentSettings, parentOpen = true }: AnnouncementSettingsProps & { parentOpen?: boolean }): ReactElement {
  const { result: search, hide } = useSettingsSearch()
  const showHostCall = search !== null && (search.groups.has('host') || search.groups.has('calls'))
  const showSourceIntegration = search !== null && (search.groups.has('sources') || search.groups.has('integrations'))
  const hostCallDisclosure = useNestedDisclosure(parentOpen, showHostCall)
  const sourceIntegrationDisclosure = useNestedDisclosure(parentOpen, showSourceIntegration)
  const hostOptions = HOST_TOGGLE_ROWS.map(row => ({ ...row, ...toggles[row.field] }))
  return <>
    <details {...hostCallDisclosure} className="xmimo-tts-more-settings" hidden={search !== null && !showHostCall}>
      <summary className="xmimo-tts-more-settings-trigger" hidden={showHostCall}>
        <RiSettings3Line className="xmimo-tts-more-settings-icon" size={20} aria-hidden="true" focusable="false" />
        <span className="xmimo-tts-more-settings-copy"> <span>{t('settings.hostAndCallTitle')}</span> <span className="xmimo-tts-more-settings-hint">{t('settings.hostAndCallHint')}</span> </span>
        <RiArrowDownSLine className="xmimo-tts-voice-picker-chevron" size={16} aria-hidden="true" focusable="false" />
      </summary>
      <div className="xmimo-tts-more-settings-body">
        <section className="xmimo-tts-format xmimo-tts-switch-grid" aria-label={t('settings.hostIntegration')} hidden={search !== null && !search.groups.has('host')}>
          <SettingFieldHeading label={t('settings.hostIntegration')} overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')}
            overridden={hostOptions.some(option => option.overridden)} resettable disabled={!writable}
            onReset={() => { for (const option of hostOptions) if (option.overridden) option.onReset() }} />
          {hostOptions.map(option => <div key={option.label} className="xmimo-tts-announcement-source" hidden={hide(option.label)}>
            <span className="xmimo-tts-announcement-heading">
              <span>{t(option.label)}</span>
              {'badge' in option ? <Tag tone="warning">{t(option.badge)}</Tag> : null}
              <FieldInfo label={t(option.label)} text={t('offHint' in option && !option.value ? option.offHint : option.hint)} />
            </span>
            <Switch checked={option.value} disabled={!writable} label={t(option.label)} onChange={option.onChange} />
          </div>)}
        </section>
        {typeof children === 'function' ? children(hostCallDisclosure.open) : children}
      </div>
    </details>
    <details {...sourceIntegrationDisclosure} className="xmimo-tts-more-settings" hidden={search !== null && !showSourceIntegration}>
      <summary className="xmimo-tts-more-settings-trigger" hidden={showSourceIntegration}>
        <RiPlugLine className="xmimo-tts-more-settings-icon" size={20} aria-hidden="true" focusable="false" />
        <span className="xmimo-tts-more-settings-copy"> <span>{t('settings.broadcastAndIntegrationTitle')}</span> <span className="xmimo-tts-more-settings-hint">{t('settings.broadcastAndIntegrationHint')}</span> </span>
        <RiArrowDownSLine className="xmimo-tts-voice-picker-chevron" size={16} aria-hidden="true" focusable="false" />
      </summary>
      <div className="xmimo-tts-more-settings-body">
        {SOURCE_GROUPS.map((group, index) => <section key={group.label} className="xmimo-tts-format xmimo-tts-switch-grid" aria-label={t(group.label)} hidden={search !== null && !search.groups.has(index === 0 ? 'sources' : 'integrations')}>
          <SettingFieldHeading label={t(group.label)}
            suffix={<FieldInfo label={t(group.label)} text={t(group.hint)} />}
            overriddenLabel={t('settings.overridden')}
            resetLabel={t('settings.reset')} overridden={index === 0 && sourcesOverridden} resettable disabled={!writable} onReset={onSourcesReset} />
          {group.options.map(option => <div key={option.id} className="xmimo-tts-announcement-source" hidden={hide(option.id)}>
            <span className="xmimo-tts-announcement-heading">
              {option.href ? <a href={option.href} target="_blank" rel="noopener noreferrer">{t(option.label)} ↗</a> : <span>{t(option.label)}</span>}
              <FieldInfo label={t(option.label)} text={t(option.hint)} />
            </span>
            <Switch checked={sources.includes(option.id)} disabled={!writable} label={t(option.label)}
              onChange={checked => onSourcesChange(ANNOUNCEMENT_SOURCES.filter(id => id === option.id ? checked : sources.includes(id)))} />
          </div>)}
          {index === 1 ? <><div className="xmimo-tts-announcement-source" hidden={hide('qqbot')}>
            <span className="xmimo-tts-announcement-heading">
              <a href="https://github.com/tencent-connect/dsh-qqbot" target="_blank" rel="noopener noreferrer">{t('settings.qqbotIntegration')} ↗</a>
              <FieldInfo label={t('settings.qqbotIntegration')} text={t('settings.qqbotIntegrationHint')} />
              {onOpenComponentSettings ? <button type="button" className="xmimo-tts-component-link" title={t('settings.openQqbotComponent')} aria-label={t('settings.openQqbotComponent')} aria-haspopup="dialog" onClick={() => onOpenComponentSettings('qqbot')}>
                <RiSettings3Line size={15} aria-hidden="true" focusable="false" /><span>{t('settings.qqbotComponent')}</span>
              </button> : null}
            </span>
            <Switch checked={qqbotEnabled} disabled={!writable} label={t('settings.qqbotIntegration')} onChange={onQqbotChange} />
          </div>
          <div className="xmimo-tts-announcement-source" hidden={hide('dsh-whale-musume')}>
            <span className="xmimo-tts-announcement-heading">
              <a href="https://github.com/Sutera-Diffusus/dsh-whale-musume" target="_blank" rel="noopener noreferrer">{t('settings.announcementsWhale')} ↗</a>
              <FieldInfo label={t('settings.announcementsWhale')} text={t('settings.announcementsWhaleHint')} />
            </span>
          </div>
          <div className="xmimo-tts-announcement-source" hidden={hide('passport')}>
            <span className="xmimo-tts-announcement-heading">
              <a href="https://github.com/ppy-web/whaletalk-passport#readme" target="_blank" rel="noopener noreferrer">{t('settings.passportIntegration')} ↗</a>
              <FieldInfo label={t('settings.passportIntegration')} text={t('settings.passportIntegrationHint')} />
              {onOpenComponentSettings ? <button type="button" className="xmimo-tts-component-link" title={t('settings.openPassportComponent')} aria-label={t('settings.openPassportComponent')} aria-haspopup="dialog" onClick={() => onOpenComponentSettings('passport')}>
                <RiSettings3Line size={15} aria-hidden="true" focusable="false" /><span>{t('settings.passportComponent')}</span>
              </button> : null}
            </span>
          </div>
          <div className="xmimo-tts-announcement-source" hidden={hide('novel')}>
            <span className="xmimo-tts-announcement-heading">
              <a href="https://github.com/xrn1997/dsh-novel#readme" target="_blank" rel="noopener noreferrer">{t('settings.novelIntegration')} ↗</a>
              <FieldInfo label={t('settings.novelIntegration')} text={t('settings.novelIntegrationHint')} />
            </span>
          </div>
          <div className="xmimo-tts-announcement-source" hidden={hide('audio-reactive')}>
            <span className="xmimo-tts-announcement-heading">
              <a href="https://github.com/ppy-web/dsh-audio-reactive" target="_blank" rel="noopener noreferrer">{t('settings.audioReactiveIntegration')} ↗</a>
              <FieldInfo label={t('settings.audioReactiveIntegration')} text={t('settings.audioReactiveIntegrationHint')} />
            </span>
          </div></> : null}
        </section>)}
      </div>
    </details>
  </>
}
