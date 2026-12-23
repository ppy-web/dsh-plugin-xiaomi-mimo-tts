import { useId, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react'
import { Button, SegmentedControl, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  LuArrowUpRight, LuChevronDown, LuChevronRight, LuCode, LuBookOpen, LuGamepad2, LuSettings, LuSparkles,
} from 'react-icons/lu'
import { RiPlugLine } from '../icons.js'
import {
  TTS_ARCHIVE_EMPTY_ASSET_ROUTE, TTS_GAME_COVER_ASSET_ROUTE, TTS_PASSPORT_ICON_ASSET_ROUTE,
  TTS_PROVIDER_LOGO_ASSET_ROUTES, TTS_QQBOT_ICON_ASSET_ROUTE,
  TTS_TOGGLE_CHARACTER_ASSET_ROUTE, TTS_VERSION,
} from '../shared.js'
import { hostRoute } from '../host-route.js'
import type { Translate } from '../localization.js'
import { PASSPORT_DEVICE_ASSET_ROUTE } from '../../types/passport.js'
import { WorkbenchOverview } from './workbench-overview.js'
import { RecentRecordings } from './recent-recordings.js'
import { LinkRow, QuickSwitches, VoiceSliders } from './workbench-controls.js'
import { PAGE_LABELS, PREFERENCE_TABS, type PrefsTab, type WorkbenchPage } from './workbench-navigation.js'
import { AUTHOR_GAME_URL, COKECLOUD_URL, DOUBAO_ACTIVATE_URL, MANUAL_URL, SOURCE_URL } from './plugin-links.js'
import { dismissGamePromo, readGamePromoDismissed, subscribeGamePromoDismissed } from './game-promo.js'
import { useSettingsSearch } from './settings-search-context.js'
import { FieldInfo } from './controls/field-info.js'
import { ReadScopeCards } from './controls/read-scope-cards.js'
import { VoiceAvatar } from './controls/voice-avatar.js'
import { SettingFieldHeading } from './field-heading.js'
import { DetailsModule, InstructionModule, LocalSettings, ModelControl } from './details-module.js'
import { PreviewAction, PreviewFeedback, PreviewModule } from './preview-module.js'
import { providerStatus } from './api-key-state.js'
import type { CatalogPreview } from './controls/voice-catalog.js'
import { ApiKeyModule, type ApiKeyModuleProps } from './api-key-module.js'
import { ProviderPicker, ProviderPickerDialog, ProviderSettings, type ProviderSettingsProps } from './provider-settings.js'
import { providerLabelKey } from './provider-label.js'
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
  recordings: Omit<ComponentProps<typeof RecentRecordings>, 'children' | 't'>
  studioReturn?: ReactNode
  prefsTab: PrefsTab
  onPrefsTabChange(tab: PrefsTab): void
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

function VoicePickbar({ props, onOpenPicker }: { props: WorkbenchPanelsProps; onOpenPicker(): void }) {
  const { switches, details, setupRequired, onSetupKey, navigate } = props
  const { t, provider, externalName } = switches
  const external = provider === 'external'
  const label = external ? externalName ?? t('settings.acceptExternalProviders') : t(providerLabelKey(provider))
  const status = providerStatus(true, props.apiKey.status ?? 'loading')
  return <div className="xmimo-work-panel xmimo-work-pickbar">
    <div className="xmimo-work-pv">
      {external
        ? <span className="xmimo-work-provider-logo-icon" aria-hidden="true"><RiPlugLine size={20} focusable="false" /></span>
        : <span className="xmimo-work-provider-icon" aria-hidden="true">
          <img src={hostRoute(TTS_PROVIDER_LOGO_ASSET_ROUTES[provider])} alt="" />
        </span>}
      <div className="xmimo-work-pv-copy">
        <small>{t('settings.provider')}</small>
        <Button type="button" variant="ghost" className="xmimo-work-select-provider" aria-haspopup="dialog" onClick={onOpenPicker}>
          <span>{label}</span><LuChevronDown size={15} aria-hidden="true" />
        </Button>
      </div>
    </div>
    <div className="xmimo-work-pickbar-model">
      <ModelControl draft={details.draft} external={details.external} t={t} writable={details.writable && !details.external}
        overrides={details.overrides} resetField={details.resetField} onChange={details.onChange} compact />
    </div>
    <div className="xmimo-work-pickbar-ready">
      {setupRequired
        ? <Button type="button" size="sm" variant="primary" onClick={onSetupKey}>{t('workbench.setup')}</Button>
        : <>
          <span className="xmimo-work-status" data-tone={(external ? details.external?.ready : status.ready) ? 'ok' : undefined}>
            {t(external ? details.external?.ready ? 'settings.externalTakeover' : 'settings.externalNotReady' : status.label)}
          </span>
          <Button type="button" variant="ghost" className="xmimo-work-icon" aria-label={t('settings.manageProviders')} onClick={() => navigate('providers')}>
            <LuSettings size={17} aria-hidden="true" />
          </Button>
        </>}
    </div>
  </div>
}

function AuthorGameCard({ t, minimal }: { t: Translate; minimal: boolean }) {
  const dismissed = useSyncExternalStore(subscribeGamePromoDismissed, readGamePromoDismissed, () => false)
  if (dismissed) return null
  return <section className="xmimo-work-panel xmimo-work-game-card">
    <div className="xmimo-work-game-head">
      <h2>
        {t('workbench.authorGame')}
        <span className="xmimo-work-game-hot">{t('workbench.authorGameHot')}</span>
      </h2>
      <Button type="button" size="sm" variant="ghost" className="xmimo-work-game-dismiss" onClick={dismissGamePromo}>
        {t('workbench.authorGameDismiss')}
      </Button>
    </div>
    <div className="xmimo-work-game-content" data-has-art={!minimal}>
      <a className="xmimo-work-game-link" href={AUTHOR_GAME_URL} target="_blank" rel="noopener noreferrer">
        <span className="xmimo-work-link-icon" aria-hidden="true"><LuGamepad2 /></span>
        <span className="xmimo-work-game-title">{t('workbench.authorGameTitle')}</span>
        <LuArrowUpRight size={16} aria-hidden="true" />
      </a>
      <p className="xmimo-work-game-note">{t('workbench.authorGameNote')}</p>
      {!minimal && <a className="xmimo-work-game-thumb" href={AUTHOR_GAME_URL} target="_blank" rel="noopener noreferrer" tabIndex={-1} aria-hidden="true">
        <img src={hostRoute(TTS_GAME_COVER_ASSET_ROUTE)} width={596} height={471} alt="" loading="lazy" decoding="async" />
      </a>}
    </div>
  </section>
}

function HelpPanels({ details: { t, minimal }, openPlugin, showGuide }: WorkbenchPanelsProps) {
  const docs = [
    ['xiaomi', 'settings.providerXiaomi'], ['doubao', 'settings.providerDoubao'], ['fish', 'settings.providerFish'], ['breeze', 'settings.providerBreeze'],
    ['qqbot', 'settings.qqbotIntegration'], ['passport', 'settings.passportIntegration'],
  ] as const
  const faqs = [
    { key: 'workbench.helpFaq1Q' as const, body: <p>{t('workbench.helpFaq1A')}</p>, open: true },
    {
      key: 'workbench.helpFaqKeyQ' as const,
      body: <>
        <p className="xmimo-work-faq-intro">{t('workbench.helpFaqKeyIntro')}</p>
        <ul className="xmimo-work-faq-list">
          <li>
            {t('workbench.helpFaqKeyDoubaoBefore')}
            <a href={DOUBAO_ACTIVATE_URL} target="_blank" rel="noopener noreferrer">{t('workbench.helpFaqKeyDoubaoLink')} ↗</a>
            {t('workbench.helpFaqKeyDoubaoAfter')}
          </li>
          <li>
            {t('workbench.helpFaqKeyOverseasBefore')}
            <a href={COKECLOUD_URL} target="_blank" rel="noopener noreferrer">{t('workbench.helpFaqKeyOverseasLink')} ↗</a>
            {t('workbench.helpFaqKeyOverseasAfter')}
          </li>
        </ul>
      </>,
      open: false,
    },
    { key: 'workbench.helpFaq2Q' as const, body: <p>{t('workbench.helpFaq2A')}</p>, open: false },
    { key: 'workbench.helpFaq3Q' as const, body: <p>{t('workbench.helpFaq3A')}</p>, open: false },
  ]
  return <div className="xmimo-work-columns xmimo-work-even xmimo-work-help-desk">
    <div className="xmimo-work-stack">
      <section className="xmimo-work-panel xmimo-work-faq">
        <h2>{t('workbench.helpGuide')}</h2>
        {faqs.map(item => <details key={item.key} open={item.open}>
          <summary>{t(item.key)}</summary>
          {item.body}
        </details>)}
      </section>
      <section className="xmimo-work-panel xmimo-work-links">
        <h2>{t('workbench.helpExplore')}</h2>
        <LinkRow label={t('workbench.new')} icon={<LuSparkles />} dialog onClick={showGuide} />
        {openPlugin && <LinkRow label={t('settings.pluginDetails')} icon={<LuSettings />} onClick={openPlugin} />}
        <div className="xmimo-work-manual-chips">
          {docs.map(([id, name]) => <a key={id} href={MANUAL_URL.replace('#manual', '#' + id)} target="_blank" rel="noopener noreferrer">
            <img src={hostRoute(id === 'qqbot' ? TTS_QQBOT_ICON_ASSET_ROUTE : id === 'passport' ? TTS_PASSPORT_ICON_ASSET_ROUTE : TTS_PROVIDER_LOGO_ASSET_ROUTES[id])} width={15} height={15} alt="" />
            {t(name)}<LuArrowUpRight size={13} aria-hidden="true" />
          </a>)}
        </div>
      </section>
    </div>
    <div className="xmimo-work-stack">
      <section className="xmimo-work-panel">
        <h2>{t('workbench.about')}</h2>
        <dl className="xmimo-work-about">
          <dt>{t('workbench.version')}</dt><dd>v{TTS_VERSION}</dd>
          <dt>{t('workbench.language')}</dt><dd>{t('workbench.follow')}</dd>
          <dt>{t('workbench.theme')}</dt><dd>{t('workbench.follow')}</dd>
        </dl>
      </section>
      <section className="xmimo-work-panel xmimo-work-links">
        <h2>{t('workbench.community')}</h2>
        <a className="xmimo-work-doc" href={MANUAL_URL} target="_blank" rel="noopener noreferrer">
          <LuBookOpen aria-hidden="true" />{t('detail.manual')}<LuArrowUpRight aria-hidden="true" />
        </a>
        <a className="xmimo-work-doc" href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
          <LuCode aria-hidden="true" />{t('settings.voiceReadingSource')}<LuArrowUpRight aria-hidden="true" />
        </a>
      </section>
      <AuthorGameCard t={t} minimal={minimal} />
    </div>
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
      {pages.map(page => <Button key={page} variant="outline" onClick={() => {
        if (page === 'appearance' && result.prefsTab) props.onPrefsTabChange(result.prefsTab)
        props.navigate(page)
      }}>
        {t(PAGE_LABELS[page])}
        {page === 'appearance' && result.prefsTab && ' · ' + t(PREFERENCE_TABS.find(tab => tab.value === result.prefsTab)!.label)}
        <LuArrowUpRight size={14} aria-hidden="true" />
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
    {groups.has('providers') && <ProviderSettings {...providers} visibleSettings={visible} />}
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
  const [providerDialogOpen, setProviderDialogOpen] = useState(false)
  const prefsTabId = useId()
  const { prefsTab, onPrefsTabChange: setPrefsTab } = props
  if (result) return <SearchResults {...props} />
  const { page, switches, details, preview, samples, providers, apiKey, calls, sounds, display, host, announcements,
    maintenance, openApi, navigate, openComponent, studioSummary, archiveSummary, studioReturn } = props
  const { t, minimal } = details
  const openProviderPicker = () => setProviderDialogOpen(true)
  const providerModal = <ProviderPickerDialog open={providerDialogOpen} settings={switches}
    onClose={() => setProviderDialogOpen(false)} onManage={() => navigate('providers')} />

  switch (page) {
    case 'overview':
      return <>
        <WorkbenchOverview {...props} onOpenProviderPicker={openProviderPicker}
          recent={<RecentRecordings {...props.recordings} t={t}>
            <div className="xmimo-work-columns xmimo-work-even">{studioSummary}{archiveSummary}</div>
          </RecentRecordings>} />
        {providerModal}
      </>
    case 'voices':
      return <>
        <div className="xmimo-work-stack xmimo-work-voices-page">
          <VoicePickbar props={props} onOpenPicker={openProviderPicker} />
          <div className="xmimo-work-columns xmimo-work-voices">
            <DetailsModule {...details} preview={samples} showModel={false} showInstruction={false} />
            <div className="xmimo-work-stack xmimo-work-sticky">
              <PreviewModule {...preview}>
                <div className="xmimo-work-mini-tune">
                  <VoiceSliders settings={details} />
                </div>
              </PreviewModule>
              <InstructionModule {...details} />
            </div>
          </div>
        </div>
        {providerModal}
      </>
    case 'providers':
      return <div className="xmimo-work-stack">
        {studioReturn}
        <div className="xmimo-work-columns xmimo-work-even xmimo-work-providers-layout">
          <ProviderSettings {...providers} />
          <div className="xmimo-work-stack xmimo-work-sticky">
            <ApiKeyModule {...apiKey} />
            <LocalSettings {...details} />
          </div>
        </div>
      </div>
    case 'playback':
      return <div className="xmimo-work-columns xmimo-work-even xmimo-work-speaking">
        <div className="xmimo-work-stack">
          <section className="xmimo-work-panel xmimo-work-mascot-switch">
            <QuickSwitches settings={switches} only="autoPlay" />
          </section>
          <section className="xmimo-work-panel">
            <ReadingScope details={details} />
          </section>
          <section className="xmimo-work-panel">
            <h2>{t('workbench.playbackBehavior')}</h2>
            <HostToggles {...host} fields={['savingReplay', 'avoidHostReadAloud']} />
          </section>
        </div>
        <div className="xmimo-work-stack">
          <section className="xmimo-work-panel xmimo-work-mini-now-panel">
            <div className="xmimo-work-mini-now">
              <div className="xmimo-work-mini-now-meta">
                {preview.showAvatars
                  ? <VoiceAvatar compact voice={preview.voiceSummary.avatar} label={preview.voiceSummary.voiceLabel} />
                  : <span className="xmimo-work-initial" aria-hidden="true">{Array.from(preview.voiceSummary.voiceLabel)[0]}</span>}
                <div>
                  <strong>{preview.voiceSummary.voiceLabel}</strong>
                  <small>{preview.voiceSummary.providerLabel}{preview.voiceSummary.instructionLabel ? ` · ${preview.voiceSummary.instructionLabel}` : ''}</small>
                </div>
              </div>
              <PreviewAction {...preview} />
            </div>
            <PreviewFeedback {...preview} />
            <VoiceSliders settings={details} />
          </section>
          <AnnouncementSettings {...announcements} />
          <section className="xmimo-work-panel">
            <HostToggles {...host} fields={['importantAnnouncementsFirst']} />
          </section>
        </div>
      </div>
    case 'call':
      return <CallPreferencesPanel {...calls} />
    case 'connections':
      return <div className="xmimo-work-stack xmimo-work-connections-page">
        {openComponent && <div className="xmimo-work-service-cards">
          <div className="xmimo-work-panel xmimo-work-service-card">
            {!minimal && <span className="xmimo-work-service-art xmimo-work-service-qq"
              style={{ backgroundImage: `url("${hostRoute(TTS_TOGGLE_CHARACTER_ASSET_ROUTE)}")` }} aria-hidden="true" />}
            <div className="xmimo-work-service-copy">
              <div className="xmimo-work-service-head">
                <img src={hostRoute(TTS_QQBOT_ICON_ASSET_ROUTE)} width={34} height={34} alt="" />
                <div>
                  <h3>{t('settings.qqbotComponent')}</h3>
                  <span className="xmimo-work-status" data-tone={announcements.qqbotEnabled ? 'ok' : undefined}>
                    {t(announcements.qqbotEnabled ? 'workbench.connected' : 'workbench.disconnected')}
                  </span>
                </div>
              </div>
              <Button type="button" size="sm" variant="outline" aria-label={t('settings.openQqbotComponent')} aria-haspopup="dialog" onClick={() => openComponent('qqbot')}>
                <span>{t('workbench.connectManage')}</span><LuChevronRight size={14} aria-hidden="true" />
              </Button>
            </div>
          </div>
          <div className="xmimo-work-panel xmimo-work-service-card">
            {!minimal && <img className="xmimo-work-device-art" src={hostRoute(PASSPORT_DEVICE_ASSET_ROUTE)} alt="" />}
            <div className="xmimo-work-service-copy">
              <div className="xmimo-work-service-head">
                <img src={hostRoute(TTS_PASSPORT_ICON_ASSET_ROUTE)} width={34} height={34} alt="" />
                <div>
                  <h3>{t('settings.passportComponent')}</h3>
                  <span className="xmimo-work-status">{t('workbench.passportSubtitle')}</span>
                </div>
              </div>
              <Button type="button" size="sm" variant="outline" aria-label={t('settings.openPassportComponent')} aria-haspopup="dialog" onClick={() => openComponent('passport')}>
                <span>{t('workbench.connectManage')}</span><LuChevronRight size={14} aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>}
        <div className="xmimo-work-columns xmimo-work-even">
          <section className="xmimo-work-panel">
            <h2>{t('workbench.host')}</h2>
            <HostToggles {...host} fields={['voiceSynthesisService', 'voiceRecognitionService']} />
          </section>
          <AnnouncementSettings {...announcements} integrations />
        </div>
      </div>
    case 'appearance': {
      const options = PREFERENCE_TABS.map(({ value, label }) => ({ value, label: t(label) }))
      return <div className="xmimo-work-stack xmimo-work-prefs">
        <div className="xmimo-work-tabs">
          <SegmentedControl<PrefsTab> id={prefsTabId} options={options} value={prefsTab} label={t('workbench.appearance')} onChange={setPrefsTab} />
        </div>
        <div role="tabpanel" id={prefsTabId + '-' + prefsTab + '-panel'} aria-labelledby={prefsTabId + '-' + prefsTab}>
          {prefsTab === 'display'
            ? <DisplayPanel {...display} split />
            : prefsTab === 'sound'
              ? <SoundEffectsPanel {...sounds} />
              : <div className="xmimo-work-columns xmimo-work-even">
                <section className="xmimo-work-panel">
                  <h2>{t('workbench.interface')}</h2>
                  <InterfaceControls {...props} />
                  <HostToggles {...host} fields={['directorModeEnabled', 'showInHostSettings', 'showFeatureGuide']} />
                </section>
                {maintenance && <MaintenanceSettings {...maintenance} t={t} />}
              </div>}
        </div>
      </div>
    }
    case 'settings':
      return <HelpPanels {...props} />
    case 'api':
      return <div className="xmimo-work-panel"><OpenApiSettings {...openApi} /></div>
    case 'studio':
    case 'archive':
      return props.children
  }
}
