import { useId, type ReactNode } from 'react'
import { Button, SegmentedControl, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuChevronRight, LuGauge, LuMusic2, LuPhone, LuText, LuVolume2 } from 'react-icons/lu'
import type { Translate } from '../localization.js'
import { TTS_READ_SCOPES, type TtsReadScope } from '../shared.js'
import { LensSlider } from './controls/lens-slider.js'
import { FieldInfo } from './controls/field-info.js'
import { formatVoiceRate, readScopeLabelKey, readScopeHintKey, VOICE_RATE_RANGE } from './voice-reading-options.js'
import { useSettingsSearch } from './settings-search-context.js'
import type { SwitchModuleProps } from './switch-module.js'
import type { DetailsModuleProps } from './details-module.js'
import { SettingFieldHeading } from './field-heading.js'

export function LinkRow({ icon, label, description, onClick, dialog = false }: {
  icon: ReactNode; label: string; description?: string; onClick(): void; dialog?: boolean
}) {
  return <Button className="xmimo-work-link" onClick={onClick} aria-haspopup={dialog ? 'dialog' : undefined}>
    <span className="xmimo-work-link-icon" aria-hidden="true">{icon}</span>
    <span className="xmimo-work-link-title">{label}{description && <small>{description}</small>}</span>
    <LuChevronRight size={16} aria-hidden="true" />
  </Button>
}

export function QuickSwitches({ settings, only, stacked = false }: { settings: SwitchModuleProps; only?: 'autoPlay' | 'soundEnabled'; stacked?: boolean }) {
  const { hide } = useSettingsSearch()
  const { t, writable } = settings
  const items = [
    ['autoPlay', 'settings.autoPlay', 'settings.autoPlay', 'settings.autoPlayToggleTooltip', LuVolume2, settings.autoPlay, settings.onAutoPlayChange],
    ['voiceCallEnabled', 'workbench.call', 'workbench.call', 'call.hint', LuPhone, settings.voiceCallEnabled, settings.onVoiceCallEnabledChange],
    ['soundEnabled', 'workbench.sound', 'settings.soundEffectsEnabled', 'settings.soundToggleTooltip', LuMusic2, settings.soundEnabled, settings.onSoundEnabledChange],
  ] as const
  return <div className={only ? 'xmimo-work-single' : stacked ? 'xmimo-work-quick-rows' : 'xmimo-work-panel xmimo-work-quick'}>
    {items.map(([field, short, label, hint, Icon, checked, change]) => {
      if (only && only !== field || hide(field)) return null
      const name = t(only ? label : short)
      return <div key={field} className="xmimo-work-row" data-xmimo-sound-toggle={field === 'voiceCallEnabled' ? 'voice' : field === 'soundEnabled' ? 'sound' : 'autoplay'}>
        {(!only || !settings.minimal) && <Icon size={18} data-active={checked} aria-hidden="true" />}
        <div className="xmimo-work-link-title">
          <span>{name}<FieldInfo label={name} text={t(hint)} /></span>
          {!only && !stacked && <small>{t(checked ? 'settings.stateOn' : 'settings.stateOff')}</small>}
        </div>
        <Switch label={name} checked={checked} disabled={!writable} onChange={change} />
      </div>
    })}
  </div>
}

export function ReadScopeControl({ value, t, writable, onChange }: {
  value: TtsReadScope; t: Translate; writable: boolean; onChange(scope: TtsReadScope): void
}) {
  const id = useId()
  return <div className="xmimo-work-scope">
    <div className="xmimo-work-adjust-label">
      <LuText size={17} aria-hidden="true" />{t('settings.readScope')}
      <span id={id + '-' + value + '-panel'} role="tabpanel" aria-labelledby={id + '-' + value}>
        <FieldInfo label={t('settings.readScope')} text={t(readScopeHintKey(value)) + ' ' + t('workbench.scopeHint')} />
      </span>
    </div>
    <SegmentedControl id={id} label={t('settings.readScope')} value={value} disabled={!writable}
      options={TTS_READ_SCOPES.map(scope => ({ value: scope, label: t(readScopeLabelKey(scope)) }))} onChange={onChange} />
  </div>
}

export function VoiceSliders({ settings, compact = false }: { settings: DetailsModuleProps; compact?: boolean }) {
  const { t, writable, draft, overrides, resetField } = settings
  const { hide } = useSettingsSearch()
  const label = (field: 'voiceRate' | 'voiceVolume') => {
    const speed = field === 'voiceRate'
    if (compact) {
      const Icon = speed ? LuGauge : LuVolume2
      return <span className="xmimo-work-adjust-label"><Icon size={17} aria-hidden="true" />{t(speed ? 'workbench.speed' : 'workbench.volume')}</span>
    }
    return <SettingFieldHeading label={t(speed ? 'settings.voiceRate' : 'settings.voiceVolume')}
      suffix={speed ? <FieldInfo label={t('settings.voiceRateInfo')} text={t('settings.voiceRateHint')} /> : undefined}
      resettable disabled={!writable} overridden={overrides.includes(field)} overriddenLabel={t('settings.overridden')}
      resetLabel={t('settings.reset')} onReset={() => resetField(field)} />
  }
  return <div className="xmimo-work-sliders" data-compact={compact}>
    {!hide('voiceRate') && <div>{label('voiceRate')}
      <LensSlider minimal={settings.minimal} value={draft.voiceRate} {...VOICE_RATE_RANGE} formatValue={formatVoiceRate}
        label={t('settings.voiceRate')} disabled={!writable} commitOnEnd onChange={settings.onVoiceRateChange} onInteractionEnd={settings.onVoiceRateInteractionEnd} />
    </div>}
    {!hide('voiceVolume') && <div>{label('voiceVolume')}
      <LensSlider minimal={settings.minimal} value={draft.voiceVolume} label={t('settings.voiceVolume')} disabled={!writable} commitOnEnd
        onChange={settings.onVoiceVolumeChange} onPreviewChange={settings.onVoiceVolumePreview}
        onInteractionCancel={settings.onVoiceVolumeCancel} onInteractionEnd={settings.onVoiceVolumeInteractionEnd} />
    </div>}
  </div>
}
