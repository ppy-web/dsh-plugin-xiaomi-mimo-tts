import { Button, Switch, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { RiSettings3Line } from '../icons.js'
import { DSH_MEME_REPO_URL } from '../../types/meme-packs.js'
import { ANNOUNCEMENT_SOURCES, type AnnouncementSourceId } from '../../types/settings.js'
import type { Translate } from '../localization.js'
import { SettingFieldHeading } from './field-heading.js'
import { FieldInfo } from './controls/field-info.js'
import { useSettingsSearch } from './settings-search-context.js'
import type { ComponentSettingsId } from './component-settings-types.js'
import type { SettingField, SettingsValues } from './types.js'

export type AnnouncementToggleField = 'voiceSynthesisService' | 'voiceRecognitionService' | 'savingReplay' | 'directorModeEnabled' |
  'avoidHostReadAloud' | 'showInHostSettings' | 'showFeatureGuide' | 'importantAnnouncementsFirst'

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
  { field: 'voiceSynthesisService', label: 'settings.voiceSynthesisService', hint: 'settings.voiceSynthesisServiceHint' },
  { field: 'voiceRecognitionService', label: 'settings.voiceRecognitionService', hint: 'settings.voiceRecognitionServiceHint' },
  { field: 'directorModeEnabled', label: 'settings.directorMode', hint: 'settings.directorModeHint' },
  { field: 'avoidHostReadAloud', label: 'settings.avoidHostReadAloud', hint: 'settings.avoidHostReadAloudHint' },
  { field: 'showInHostSettings', label: 'settings.showInHostSettings', hint: 'settings.showInHostSettingsHint' },
  { field: 'showFeatureGuide', label: 'settings.showFeatureGuide', hint: 'settings.showFeatureGuideHint' },
  { field: 'importantAnnouncementsFirst', label: 'settings.importantAnnouncementsFirst', hint: 'settings.importantAnnouncementsFirstHint' },
] as const satisfies readonly { field: AnnouncementToggleField, label: string, hint: string, offHint?: string, badge?: string }[]
export const ANNOUNCEMENT_TOGGLE_FIELDS = HOST_TOGGLE_ROWS.map(row => row.field)

export interface HostSettingsProps {
  t: Translate
  writable: boolean
  overrides: readonly SettingField[]
  draft: Pick<SettingsValues, AnnouncementToggleField>
  onChange(field: AnnouncementToggleField, value: boolean): void
  resetField(field: AnnouncementToggleField): void
}

export function HostToggles({ t, writable, draft, fields, overrides, onChange, resetField }: HostSettingsProps & { fields: readonly AnnouncementToggleField[] }) {
  const { hide } = useSettingsSearch()
  return <>{HOST_TOGGLE_ROWS.filter(row => fields.includes(row.field) && !hide(row.label)).map(row => {
    const value = draft[row.field]
    return <div key={row.field} className="xmimo-work-row">
      <SettingFieldHeading label={t(row.label)} suffix={<>
        {'badge' in row && <Tag tone="warning">{t(row.badge)}</Tag>}
        <FieldInfo label={t(row.label)} text={t('offHint' in row && !value ? row.offHint : row.hint)} />
      </>} overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')}
        overridden={overrides.includes(row.field)} resettable disabled={!writable} onReset={() => resetField(row.field)} />
      <Switch checked={value} disabled={!writable} label={t(row.label)} onChange={next => onChange(row.field, next)} />
    </div>
  })}</>
}

export interface AnnouncementSettingsProps {
  t: Translate; writable: boolean; sources: AnnouncementSourceId[]; sourcesOverridden: boolean; onSourcesChange: (sources: AnnouncementSourceId[]) => void
  onSourcesReset: () => void; qqbotEnabled: boolean; onQqbotChange: (enabled: boolean) => void
  onOpenComponentSettings?: ((component: ComponentSettingsId) => void) | undefined
  integrations?: boolean
}

export function AnnouncementSettings({ t, sources, sourcesOverridden, onSourcesChange, onSourcesReset, qqbotEnabled,
  onQqbotChange, writable, onOpenComponentSettings, integrations = false }: AnnouncementSettingsProps) {
  const { hide, result } = useSettingsSearch()
  const group = SOURCE_GROUPS[integrations ? 1 : 0]
  return <section className="xmimo-work-panel xmimo-work-integration" aria-label={t(group.label)}>
    <SettingFieldHeading label={t(group.label)}
      suffix={<FieldInfo label={t(group.label)} text={t(group.hint)} />}
      overriddenLabel={t('settings.overridden')}
      resetLabel={t('settings.reset')} overridden={!integrations && sourcesOverridden} resettable disabled={!writable} onReset={onSourcesReset} />
    {group.options.map(option => <div key={option.id} className="xmimo-tts-announcement-source" hidden={hide(option.id)}>
      <span className="xmimo-tts-announcement-heading">
        {option.href ? <a href={option.href} target="_blank" rel="noopener noreferrer">{t(option.label)} ↗</a> : <span>{t(option.label)}</span>}
        <FieldInfo label={t(option.label)} text={t(option.hint)} />
      </span>
      <Switch checked={sources.includes(option.id)} disabled={!writable} label={t(option.label)}
        onChange={checked => onSourcesChange(ANNOUNCEMENT_SOURCES.filter(id => id === option.id ? checked : sources.includes(id)))} />
    </div>)}
    {integrations ? <><div className="xmimo-tts-announcement-source" hidden={hide('qqbot')}>
      <span className="xmimo-tts-announcement-heading">
        <a href="https://github.com/tencent-connect/dsh-qqbot" target="_blank" rel="noopener noreferrer">{t('settings.qqbotIntegration')} ↗</a>
        <FieldInfo label={t('settings.qqbotIntegration')} text={t('settings.qqbotIntegrationHint')} />
        {result && onOpenComponentSettings ? <Button size="sm" className="xmimo-tts-component-link" aria-label={t('settings.openQqbotComponent')} aria-haspopup="dialog" onClick={() => onOpenComponentSettings('qqbot')}>
          <RiSettings3Line size={15} aria-hidden="true" focusable="false" /><span>{t('settings.qqbotComponent')}</span>
        </Button> : null}
      </span>
      <Switch checked={qqbotEnabled} disabled={!writable} label={t('settings.qqbotIntegration')} onChange={onQqbotChange} />
    </div>
    <div className="xmimo-tts-announcement-source" hidden={hide('dsh-meme')}>
      <span className="xmimo-tts-announcement-heading">
        <a href={DSH_MEME_REPO_URL} target="_blank" rel="noopener noreferrer">{t('settings.memeIntegration')} ↗</a>
        <FieldInfo label={t('settings.memeIntegration')} text={t('settings.memeIntegrationHint')} />
        {onOpenComponentSettings && <Button size="sm" className="xmimo-tts-component-link" aria-haspopup="dialog"
          onClick={() => onOpenComponentSettings('qqbot-persona')}>
          <RiSettings3Line size={15} aria-hidden="true" /><span>{t('settings.memeSettings')}</span>
        </Button>}
      </span>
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
        {result && onOpenComponentSettings ? <Button size="sm" className="xmimo-tts-component-link" aria-label={t('settings.openPassportComponent')} aria-haspopup="dialog" onClick={() => onOpenComponentSettings('passport')}>
          <RiSettings3Line size={15} aria-hidden="true" focusable="false" /><span>{t('settings.passportComponent')}</span>
        </Button> : null}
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
  </section>
}
