import type { ComponentProps, ReactNode } from 'react'
import { Button, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuArrowUpRight, LuAudioLines, LuBookOpen, LuCode, LuLink, LuSettings, LuSparkles } from 'react-icons/lu'
import {
  TTS_ARCHIVE_EMPTY_ASSET_ROUTE, TTS_PASSPORT_ICON_ASSET_ROUTE, TTS_PROVIDER_LOGO_ASSET_ROUTES,
  TTS_QQBOT_ICON_ASSET_ROUTE, TTS_VERSION,
} from '../shared.js'
import { hostRoute } from '../host-route.js'
import { WorkbenchOverview } from './workbench-overview.js'
import { LinkRow, QuickSwitches, VoiceSliders } from './workbench-controls.js'
import { PAGE_LABELS, type WorkbenchPage } from './workbench-navigation.js'
import { MANUAL_URL, SOURCE_URL } from './plugin-links.js'
import { useSettingsSearch } from './settings-search-context.js'
import { FieldInfo } from './controls/field-info.js'
import { ReadScopeCards } from './controls/read-scope-cards.js'
import { SettingFieldHeading } from './field-heading.js'
import { DetailsModule, LocalSettings } from './details-module.js'
import { PreviewModule } from './preview-module.js'
import type { CatalogPreview } from './controls/voice-catalog.js'
import { ApiKeyModule, type ApiKeyModuleProps } from './api-key-module.js'
import { ProviderPicker, ProviderSettings, type ProviderSettingsProps } from './provider-settings.js'
import { AnnouncementSettings, HostToggles, type AnnouncementSettingsProps, type HostSettingsProps } from './announcement-settings.js'
import { CallPreferencesPanel, type CallPreferencesProps } from './call-preferences.js'
import { DisplayPanel, SoundEffectsPanel, type SoundEffectsPanelProps } from './sound-effects-module.js'
import { OpenApiSettings, type OpenApiSettingsProps } from './open-api-settings.js'
import { MaintenanceSettings, type MaintenanceControlsProps } from './maintenance-settings.js'

export interface WorkbenchPanelsProps extends ComponentProps<typeof WorkbenchOverview> {
  page: WorkbenchPage
  samples: CatalogPreview
  providers: ProviderSettingsProps
  apiKey: ApiKeyModuleProps
  host: HostSettingsProps
  announcements: AnnouncementSettingsProps
  calls: CallPreferencesProps
  sounds: SoundEffectsPanelProps
  display: ComponentProps<typeof DisplayPanel>
  openApi: OpenApiSettingsProps
  maintenance?: MaintenanceControlsProps | undefined
  sidebarMounted: boolean
  sidebarDisabled: boolean
  toggleSidebar(): void
  toggleMinimal(): void
  showGuide(): void
  openPlugin?: (() => void) | undefined
  studioSummary: ReactNode
  archiveSummary: ReactNode
  studioReturn?: ReactNode
  children?: ReactNode
}

function ReadingScope({ details }: Pick<WorkbenchPanelsProps, 'details'>) {
  const { t, draft, writable, overrides, resetField, onChange } = details
  return <div className="xmimo-work-reading">
    <SettingFieldHeading label={t('settings.readScope')} suffix={<FieldInfo label={t('settings.readScope')} text={t('workbench.scopeHint')} />}
      overridden={overrides.includes('readScope')} overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')}
      resettable disabled={!writable} onReset={() => resetField('readScope')} />
    <ReadScopeCards t={t} value={draft.readScope} disabled={!writable} onChange={value => onChange('readScope', value)} />
  </div>
}

function InterfaceControls({ details, sidebarMounted, sidebarDisabled, toggleSidebar, toggleMinimal }: WorkbenchPanelsProps) {
  const { hide } = useSettingsSearch()
  const { t, minimal } = details
  return <>
    {!hide('sidebar') && <div className="xmimo-work-row">
      <span>{t('workbench.pin')}<FieldInfo label={t('workbench.pin')} text={t('settings.sidebarPlacementHint') + ' ' + t('workbench.pinHint')} /></span>
      <Switch label={t('workbench.pin')} checked={sidebarMounted} disabled={sidebarDisabled} onChange={toggleSidebar} />
    </div>}
    {!hide('minimalMode') && <div className="xmimo-work-row">
      <span>{t('settings.minimalMode')}<FieldInfo label={t('settings.minimalMode')} text={t(minimal ? 'settings.minimalModeSwitchClassic' : 'settings.minimalModeSwitchMinimal')} /></span>
      <Switch label={t('settings.minimalMode')} checked={minimal} onChange={toggleMinimal} />
    </div>}
  </>
}

function HelpPanels({ details: { t }, openPlugin, showGuide }: WorkbenchPanelsProps) {
  const docs = [
    ['xiaomi', 'settings.providerXiaomi'], ['doubao', 'settings.providerDoubao'], ['breeze', 'settings.providerBreeze'],
    ['qqbot', 'settings.qqbotIntegration'], ['passport', 'settings.passportIntegration'],
  ] as const
  return <div className="xmimo-work-stack">
    <section className="xmimo-work-panel xmimo-work-links">
      <h2>{t('workbench.help')}</h2>
      <LinkRow label={t('workbench.new')} icon={<LuSparkles />} dialog onClick={showGuide} />
      {openPlugin && <LinkRow label={t('settings.pluginDetails')} icon={<LuSettings />} onClick={openPlugin} />}
      <a className="xmimo-work-doc" href={MANUAL_URL} target="_blank" rel="noopener noreferrer">
        <LuBookOpen aria-hidden="true" />{t('detail.manual')}<LuArrowUpRight aria-hidden="true" />
      </a>
      <a className="xmimo-work-doc" href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
        <LuCode aria-hidden="true" />{t('settings.voiceReadingSource')}<LuArrowUpRight aria-hidden="true" />
      </a>
    </section>
    <section className="xmimo-work-panel xmimo-work-manual">
      <h2>{t('workbench.guide')}</h2>
      <div>
        {docs.map(([id, name]) => <a key={id} href={MANUAL_URL.replace('#manual', '#' + id)} target="_blank" rel="noopener noreferrer">
          <img src={hostRoute(id === 'qqbot' ? TTS_QQBOT_ICON_ASSET_ROUTE : id === 'passport' ? TTS_PASSPORT_ICON_ASSET_ROUTE : TTS_PROVIDER_LOGO_ASSET_ROUTES[id])} width={16} height={16} alt="" />
          {t(name)}<LuArrowUpRight size={14} aria-hidden="true" />
        </a>)}
      </div>
    </section>
    <section className="xmimo-work-panel">
      <h2>{t('workbench.about')}</h2>
      <dl className="xmimo-work-about">
        <dt>{t('workbench.version')}</dt><dd>v{TTS_VERSION}</dd>
        <dt>{t('workbench.language')}</dt><dd>{t('workbench.follow')}</dd>
        <dt>{t('workbench.theme')}</dt><dd>{t('workbench.follow')}</dd>
      </dl>
    </section>
  </div>
}

function SearchResults(props: WorkbenchPanelsProps) {
  const { result } = useSettingsSearch()
  if (!result) return null
  const { groups, visible, unavailable, pages } = result
  const { switches, details, preview, samples, providers, apiKey, calls, sounds, display, host, announcements,
    maintenance, openApi, studioSummary, archiveSummary } = props
  const { t } = details
  return <div className="xmimo-work-stack xmimo-work-results" data-settings-search="">
    {pages.length > 0 && <nav className="xmimo-work-panel xmimo-work-guides" aria-label={t('workbench.nav')}>
      {pages.map(page => <Button key={page} variant="outline" onClick={() => props.navigate(page)}>
        {t(PAGE_LABELS[page])}<LuArrowUpRight size={14} aria-hidden="true" />
      </Button>)}
    </nav>}
    {visible.size === 0 && pages.length === 0 && <div className="xmimo-work-panel xmimo-work-search-empty" role="status">
      {!details.minimal && <img src={hostRoute(TTS_ARCHIVE_EMPTY_ASSET_ROUTE)} width={96} height={96} alt="" aria-hidden="true" />}
      <p>{t('settings.searchEmpty')}</p>
    </div>}
    {unavailable.length > 0 && <ul className="xmimo-tts-search-unavailable" role="status">
      {unavailable.map(item => <li key={item.id}><strong>{item.label}</strong><span>{t(item.message)}</span></li>)}
    </ul>}
    {visible.has('autoPlay') && <section className="xmimo-work-panel"><QuickSwitches settings={switches} only="autoPlay" /></section>}
    {visible.has('provider') && <section className="xmimo-work-panel"><ProviderPicker settings={switches} /></section>}
    {visible.has('apiKey') && <ApiKeyModule {...apiKey} />}
    {groups.has('providers') && <div className="xmimo-work-panel"><ProviderSettings {...providers} visibleSettings={visible} /></div>}
    {groups.has('mixer') && <DetailsModule {...details} preview={samples} />}
    {groups.has('local') && <LocalSettings {...details} />}
    {groups.has('playback') && <section className="xmimo-work-panel">
      {visible.has('readScope') && <ReadingScope details={details} />}
      {(visible.has('voiceVolume') || visible.has('voiceRate')) && <VoiceSliders settings={details} />}
    </section>}
    {groups.has('preview') && <PreviewModule {...preview} />}
    {(groups.has('calls') || groups.has('callWindow')) && <CallPreferencesPanel {...calls} />}
    {(groups.has('footer') || groups.has('host')) && <section className="xmimo-work-panel">
      <InterfaceControls {...props} />
      <HostToggles {...host} fields={['voiceSynthesisService', 'voiceRecognitionService', 'savingReplay', 'directorModeEnabled',
        'avoidHostReadAloud', 'showInHostSettings', 'showFeatureGuide', 'importantAnnouncementsFirst']} />
    </section>}
    {groups.has('sources') && <AnnouncementSettings {...announcements} />}
    {groups.has('integrations') && <AnnouncementSettings {...announcements} integrations />}
    {visible.has('openApi') && <div className="xmimo-work-panel"><OpenApiSettings {...openApi} /></div>}
    {visible.has('maintenance') && maintenance && <MaintenanceSettings {...maintenance} t={t} />}
    {groups.has('studio') && studioSummary}
    {groups.has('portraits') && <DisplayPanel {...display} />}
    {(groups.has('sound') || visible.has('soundEnabled')) && <SoundEffectsPanel {...sounds} />}
    {groups.has('history') && archiveSummary}
  </div>
}

export function WorkbenchPanels(props: WorkbenchPanelsProps) {
  const { result } = useSettingsSearch()
  if (result) return <SearchResults {...props} />
  const { page, switches, details, preview, samples, providers, apiKey, calls, sounds, display, host, announcements,
    maintenance, openApi, navigate, openComponent, studioSummary, archiveSummary, studioReturn } = props
  const { t } = details
  const sliders = <section className="xmimo-work-panel"><h2>{t('workbench.adjust')}</h2><VoiceSliders settings={details} /></section>
  switch (page) {
    case 'overview':
      return <WorkbenchOverview {...props} recent={<div className="xmimo-work-columns xmimo-work-even">{studioSummary}{archiveSummary}</div>} />
    case 'voices':
      return <div className="xmimo-work-columns xmimo-work-voices">
        <div className="xmimo-work-stack">
          <section className="xmimo-work-panel">
            <h2>{t('settings.provider')}<Button size="sm" onClick={() => navigate('providers')}>{t('settings.manageProviders')}<LuSettings size={14} aria-hidden="true" /></Button></h2>
            <ProviderPicker settings={switches} />
          </section>
          <DetailsModule {...details} preview={samples} />
        </div>
        <div className="xmimo-work-stack">
          <PreviewModule {...preview} />
          {sliders}
        </div>
      </div>
    case 'providers':
      return <div className="xmimo-work-stack">
        {studioReturn}
        <div className="xmimo-work-columns xmimo-work-even">
          <div className="xmimo-work-stack">
            <div className="xmimo-work-panel"><ProviderSettings {...providers} /></div>
            <LocalSettings {...details} />
          </div>
          <div className="xmimo-work-stack">
            {!studioReturn && <section className="xmimo-work-panel"><h2>{t('settings.switchProvider')}</h2><ProviderPicker settings={switches} /></section>}
            <ApiKeyModule {...apiKey} />
            {!studioReturn && <PreviewModule {...preview} />}
          </div>
        </div>
      </div>
    case 'playback':
      return <div className="xmimo-work-columns">
        <div className="xmimo-work-stack">
          <section className="xmimo-work-panel">
            <QuickSwitches settings={switches} only="autoPlay" />
            <ReadingScope details={details} />
            <HostToggles {...host} fields={['savingReplay', 'avoidHostReadAloud', 'importantAnnouncementsFirst']} />
          </section>
          <AnnouncementSettings {...announcements} />
        </div>
        <div className="xmimo-work-stack">
          <section className="xmimo-work-panel">
            <h2>{t('workbench.reading')}</h2>
            <LinkRow icon={<LuAudioLines />} label={preview.voiceSummary.voiceLabel} description={preview.voiceSummary.providerLabel} onClick={() => navigate('voices')} />
            <VoiceSliders settings={details} />
          </section>
          <PreviewModule {...preview} />
          <div className="xmimo-work-panel xmimo-work-links">
            <LinkRow icon={<LuLink />} label={t('workbench.connections')} onClick={() => navigate('connections')} />
          </div>
        </div>
      </div>
    case 'call':
      return <CallPreferencesPanel {...calls} />
    case 'connections':
      return <div className="xmimo-work-columns xmimo-work-even">
        <div className="xmimo-work-stack">
          {openComponent && <section className="xmimo-work-panel xmimo-work-links">
            <h2>{t('workbench.channels')}</h2>
            <LinkRow icon={<img src={hostRoute(TTS_QQBOT_ICON_ASSET_ROUTE)} width={22} height={22} alt="" />}
              label={t('settings.qqbotComponent')} description={t('workbench.qqSubtitle')} dialog onClick={() => openComponent('qqbot')} />
            <LinkRow icon={<img src={hostRoute(TTS_PASSPORT_ICON_ASSET_ROUTE)} width={22} height={22} alt="" />}
              label={t('settings.passportComponent')} description={t('workbench.passportSubtitle')} dialog onClick={() => openComponent('passport')} />
          </section>}
          <section className="xmimo-work-panel">
            <h2>{t('workbench.host')}</h2>
            <HostToggles {...host} fields={['voiceSynthesisService', 'voiceRecognitionService']} />
          </section>
        </div>
        <AnnouncementSettings {...announcements} integrations />
      </div>
    case 'appearance':
      return <div className="xmimo-work-columns xmimo-work-even">
        <DisplayPanel {...display} />
        <SoundEffectsPanel {...sounds} />
      </div>
    case 'settings':
      return <div className="xmimo-work-columns">
        <div className="xmimo-work-stack">
          <section className="xmimo-work-panel">
            <h2>{t('workbench.interface')}</h2>
            <InterfaceControls {...props} />
            <HostToggles {...host} fields={['directorModeEnabled', 'showInHostSettings', 'showFeatureGuide']} />
          </section>
          {maintenance && <MaintenanceSettings {...maintenance} t={t} />}
        </div>
        <HelpPanels {...props} />
      </div>
    case 'api':
      return <div className="xmimo-work-panel"><OpenApiSettings {...openApi} /></div>
    case 'studio':
    case 'archive':
      return props.children
  }
}
