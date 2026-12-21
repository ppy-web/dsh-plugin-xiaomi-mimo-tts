import { useId, useState, type ReactNode } from 'react'
import { Button, SegmentedControl } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuArchive, LuAudioLines, LuChevronRight, LuKeyRound, LuSparkles, LuSquareChartGantt } from 'react-icons/lu'
import { TTS_PASSPORT_ICON_ASSET_ROUTE, TTS_QQBOT_ICON_ASSET_ROUTE } from '../shared.js'
import { hostRoute } from '../host-route.js'
import type { WorkbenchNavigate } from './workbench-navigation.js'
import type { ComponentSettingsId } from './component-settings-types.js'
import { SwitchModule, type SwitchModuleProps } from './switch-module.js'
import type { DetailsModuleProps } from './details-module.js'
import { PreviewAction, PreviewFeedback, PreviewSignal, type PreviewModuleProps } from './preview-module.js'
import { LinkRow, QuickSwitches, ReadScopeControl, VoiceSliders } from './workbench-controls.js'

interface OverviewProps {
  navigate: WorkbenchNavigate
  openComponent?: ((id: ComponentSettingsId) => void) | undefined
  switches: SwitchModuleProps
  details: DetailsModuleProps
  preview: PreviewModuleProps
  setupRequired: boolean
  onSetupKey: () => void
  hasArchive: boolean
  recent?: ReactNode
}

type QuickView = 'cards' | 'switches'
const QUICK_VIEW_KEY = 'dsh-xiaomi-mimo-tts:quick-view'

function QuickControls({ settings }: { settings: SwitchModuleProps }) {
  const { t, minimal } = settings
  const id = useId()
  const [view, setView] = useState<QuickView>(() => {
    try { return localStorage.getItem(QUICK_VIEW_KEY) === 'switches' ? 'switches' : 'cards' }
    catch { return 'cards' }
  })
  const select = (next: QuickView) => {
    setView(next)
    try { localStorage.setItem(QUICK_VIEW_KEY, next) } catch { /* Storage is optional. */ }
  }
  return <section className="xmimo-work-section">
    <div className="xmimo-work-quick-heading">
      <h2>{t('workbench.quick')}</h2>
      {!minimal && <SegmentedControl<QuickView> id={id} label={t('workbench.quick')} value={view} onChange={select}
        options={[{ value: 'cards', label: t('workbench.cards') }, { value: 'switches', label: t('workbench.switches') }]} />}
    </div>
    {minimal ? <QuickSwitches settings={settings} /> :
      <div role="tabpanel" id={id + '-' + view + '-panel'} aria-labelledby={id + '-' + view}>
        {view === 'cards' ? <SwitchModule {...settings} /> : <QuickSwitches settings={settings} />}
      </div>}
  </section>
}

export function WorkbenchOverview({ navigate, openComponent, switches, details, preview, setupRequired, onSetupKey, hasArchive, recent }: OverviewProps) {
  const { t, draft, writable, onChange, minimal } = details
  const { voiceSummary, status } = preview
  const showSetup = setupRequired && status === 'idle' && !preview.source
  return <div className="xmimo-work-home">
    <div className="xmimo-work-top">
      <section className="xmimo-work-panel xmimo-work-now" data-long-name={voiceSummary.voiceLabel.length > 12}
        data-playing={status === 'loading' || status === 'playing'}>
        <h2><PreviewSignal status={status} />{t('workbench.current')}</h2>
        <div className="xmimo-work-name">{voiceSummary.voiceLabel}</div>
        <div className="xmimo-work-meta">
          {voiceSummary.providerLabel}
          {voiceSummary.instructionLabel && <span>{voiceSummary.instructionLabel}</span>}
        </div>
        <div className="xmimo-work-buttons">
          <PreviewAction {...preview} />
          <Button variant="outline" onClick={() => navigate('voices')}>{t('workbench.changeVoice')}</Button>
        </div>
      </section>
      <section className="xmimo-work-panel xmimo-work-adjust" aria-label={t('workbench.adjust')}>
        <ReadScopeControl value={draft.readScope} t={t} writable={writable} onChange={next => onChange('readScope', next)} />
        <VoiceSliders settings={details} compact />
      </section>
    </div>
    {(setupRequired || status !== 'idle' || preview.source || preview.external) && <div className="xmimo-work-feedback">
      {showSetup ? <span><LuKeyRound size={15} aria-hidden="true" />{t('workbench.setupHint')}</span> : <PreviewFeedback {...preview} />}
      {(setupRequired || status === 'error') && <Button size="sm" onClick={setupRequired ? onSetupKey : () => navigate('providers')}>
        {t(setupRequired ? 'workbench.setup' : 'settings.manageProviders')}<LuChevronRight size={14} aria-hidden="true" />
      </Button>}
    </div>}
    <QuickControls settings={switches} />
    <section className="xmimo-work-section">
      <h2>{t('workbench.shortcuts')}</h2>
      <div className="xmimo-work-columns xmimo-work-even">
        <div className="xmimo-work-panel xmimo-work-links">
          <h3>{t('workbench.create')}</h3>
          <LinkRow icon={<LuSquareChartGantt />} label={t('studio.title')} description={t('studio.subtitle')} onClick={() => navigate('studio')} />
          {hasArchive && <LinkRow icon={<LuArchive />} label={t('archive.title')} description={t('archive.subtitle')} onClick={() => navigate('archive')} />}
          <LinkRow icon={<LuSparkles />} label={t('workbench.appearance')} description={t('workbench.appearanceSubtitle')} onClick={() => navigate('appearance')} />
        </div>
        <div className="xmimo-work-panel xmimo-work-links">
          <h3>{t('workbench.connections')}
            <Button size="sm" onClick={() => navigate('connections')}>{t('workbench.connect')}<LuChevronRight size={14} aria-hidden="true" /></Button>
          </h3>
          <LinkRow icon={<img src={hostRoute(TTS_QQBOT_ICON_ASSET_ROUTE)} width={22} height={22} alt="" />}
            label={t('settings.qqbotIntegration')} description={t('workbench.qqSubtitle')}
            dialog={!!openComponent} onClick={() => openComponent ? openComponent('qqbot') : navigate('connections')} />
          <LinkRow icon={<img src={hostRoute(TTS_PASSPORT_ICON_ASSET_ROUTE)} width={22} height={22} alt="" />}
            label="AI Passport" description={t('workbench.passportSubtitle')}
            dialog={!!openComponent} onClick={() => openComponent ? openComponent('passport') : navigate('connections')} />
          <LinkRow icon={<LuAudioLines />} label={t('workbench.host')} description={t('workbench.hostSubtitle')} onClick={() => navigate('connections')} />
        </div>
      </div>
    </section>
    {!minimal && recent && <section className="xmimo-work-section">
      <h2>{t('workbench.recent')}</h2>
      {recent}
    </section>}
  </div>
}
