import type { ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuChevronDown, LuChevronRight, LuKeyRound, LuServerCog } from 'react-icons/lu'
import type { WorkbenchNavigate } from './workbench-navigation.js'
import type { ComponentSettingsId } from './component-settings-types.js'
import { SwitchModule, type SwitchModuleProps } from './switch-module.js'
import type { DetailsModuleProps } from './details-module.js'
import { PreviewAction, PreviewFeedback, PreviewSignal, type PreviewModuleProps } from './preview-module.js'
import { QuickSwitches, ReadScopeControl, VoiceSliders } from './workbench-controls.js'
import { providerLabelKey } from './provider-label.js'
import { FieldInfo } from './controls/field-info.js'

interface OverviewProps {
  navigate: WorkbenchNavigate
  openComponent?: ((id: ComponentSettingsId) => void) | undefined
  switches: SwitchModuleProps
  details: DetailsModuleProps
  preview: PreviewModuleProps
  setupRequired: boolean
  onSetupKey: () => void
  onOpenProviderPicker?: (() => void) | undefined
  recent?: ReactNode
}

function QuickControls({ settings, onOpenProviderPicker }: { settings: SwitchModuleProps; onOpenProviderPicker?: (() => void) | undefined }) {
  const { t, minimal, provider, externalName } = settings
  const activeProviderLabel = provider === 'external' ? externalName ?? t('settings.acceptExternalProviders') : t(providerLabelKey(provider))
  return <section className="xmimo-work-section">
    <h2>{t('workbench.quick')}</h2>
    {minimal ? <div className="xmimo-work-panel xmimo-work-quick-list">
      <QuickSwitches settings={settings} stacked />
      <div className="xmimo-work-row xmimo-work-provider-switch-row">
        <LuServerCog size={18} aria-hidden="true" />
        <div className="xmimo-work-link-title"><span>{t('settings.provider')}</span></div>
        <Button type="button" size="sm" variant="outline" aria-haspopup="dialog" onClick={onOpenProviderPicker}>
          <span>{activeProviderLabel}</span><LuChevronDown size={14} aria-hidden="true" />
        </Button>
      </div>
    </div> : <SwitchModule {...settings} onOpenProviderPicker={onOpenProviderPicker} />}
  </section>
}

export function WorkbenchOverview({ navigate, switches, details, preview, setupRequired, onSetupKey, onOpenProviderPicker, recent }: OverviewProps) {
  const { t, draft, writable, onChange } = details
  const { voiceSummary, status } = preview
  return <div className="xmimo-work-home">
    <div className="xmimo-work-hero">
      <div className="xmimo-work-top">
        <section className="xmimo-work-panel xmimo-work-now" data-long-name={voiceSummary.voiceLabel.length > 12}
          data-playing={status === 'loading' || status === 'playing'}>
          <h2><PreviewSignal status={status} />{t(setupRequired ? 'workbench.firstUse' : 'workbench.current')}
            {setupRequired && <FieldInfo label={t('workbench.firstUse')} text={t('workbench.setupHint')} />}
          </h2>
          <div className="xmimo-work-name">{setupRequired ? t('workbench.connectVoice') : voiceSummary.voiceLabel}</div>
          <div className="xmimo-work-meta">
            {voiceSummary.providerLabel}
            {setupRequired
              ? <span>{t('workbench.keyPending')}</span>
              : voiceSummary.instructionLabel ? <span>{voiceSummary.instructionLabel}</span> : null}
          </div>
          <div className="xmimo-work-buttons">
            {setupRequired
              ? <Button variant="primary" className="xmimo-work-setup-action" onClick={onSetupKey}><LuKeyRound size={16} aria-hidden="true" /><span>{t('workbench.setup')}</span></Button>
              : <PreviewAction {...preview} />}
            <Button variant="outline" onClick={() => navigate('voices')}>{t('workbench.changeVoice')}</Button>
          </div>
        </section>
        <section className="xmimo-work-panel xmimo-work-adjust" aria-label={t('workbench.adjust')}
          data-setup-required={setupRequired || undefined}>
          <ReadScopeControl value={draft.readScope} t={t} writable={writable} onChange={next => onChange('readScope', next)} />
          <VoiceSliders settings={details} compact />
        </section>
      </div>
      {(status !== 'idle' || preview.source || preview.external) && <div className="xmimo-work-feedback">
        <PreviewFeedback {...preview} />
        {!setupRequired && status === 'error' && <Button size="sm" onClick={() => navigate('providers')}>
          {t('settings.manageProviders')}<LuChevronRight size={14} aria-hidden="true" />
        </Button>}
      </div>}
    </div>
    <QuickControls settings={switches} onOpenProviderPicker={onOpenProviderPicker} />
    {recent}
  </div>
}
