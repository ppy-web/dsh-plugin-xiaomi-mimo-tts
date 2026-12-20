import type { ReactElement } from 'react'
import { Button, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { RiPlugLine } from '../icons.js'
import { TTS_MOSS_LOGO_ASSET_ROUTE, TTS_PROVIDER_LOGO_ASSET_ROUTES } from '../shared.js'
import { availableTtsProviders } from '../../types/providers.js'
import { providerLabelKey } from './provider-label.js'
import type { SwitchModuleProps } from './switch-module.js'
import type { OptionalTtsProvider, SelectableTtsProvider } from '../../types/providers.js'
import type { Translate } from '../localization.js'
import { hostRoute } from '../host-route.js'
import { FieldInfo } from './controls/field-info.js'
import { SettingFieldHeading } from './field-heading.js'
import { SPEECH_PROVIDER_ADAPTER_URL } from './plugin-links.js'
import type { SearchSetting } from './settings-search.js'
export function ProviderPicker({ settings }: { settings: SwitchModuleProps }) {
  const { t, provider, writable, doubaoEnabled, fishEnabled = true, breezeEnabled, externalAvailable, externalName, onProviderChange } = settings
  const choices: SelectableTtsProvider[] = [...availableTtsProviders(doubaoEnabled, fishEnabled, breezeEnabled)]
  if (externalAvailable) choices.push('external')
  return <div className="xmimo-work-providers" data-count={choices.length} role="group" aria-label={t('settings.provider')}>
    {choices.map(choice => <Button key={choice} variant="outline" aria-pressed={provider === choice}
      disabled={!writable} data-xmimo-sound-toggle="provider" onClick={() => { if (provider !== choice) onProviderChange(choice) }}>
      {choice !== 'external' && <img src={hostRoute(TTS_PROVIDER_LOGO_ASSET_ROUTES[choice])} width={18} height={18} alt="" />}
      <span>{choice === 'external' ? externalName : t(providerLabelKey(choice))}</span>
    </Button>)}
  </div>
}

export interface ProviderSettingsProps {
  t: Translate; writable: boolean; doubaoEnabled: boolean; fishEnabled?: boolean; breezeEnabled: boolean; mossEnabled: boolean; acceptExternalProviders: boolean
  onAcceptExternalProvidersChange: (enabled: boolean) => void; visibleSettings?: ReadonlySet<SearchSetting> | undefined; onMossEnabledChange: (enabled: boolean) => void
  onProviderEnabledChange: (provider: OptionalTtsProvider, enabled: boolean) => void
}
export function ProviderSettings({
  t, writable, doubaoEnabled, fishEnabled = true, breezeEnabled = false,
  mossEnabled, onMossEnabledChange, onProviderEnabledChange, visibleSettings,
  acceptExternalProviders, onAcceptExternalProvidersChange,
}: ProviderSettingsProps): ReactElement {
  const providerWritable = writable; const hide = (...ids: SearchSetting[]): boolean => visibleSettings !== undefined && !ids.some(id => visibleSettings.has(id))
  return <section className="xmimo-tts-format xmimo-tts-provider-settings xmimo-tts-switch-grid" aria-label={t('settings.provider')} hidden={hide('xiaomiEnabled', 'doubaoEnabled', 'fishEnabled', 'breezeEnabled', 'mossEnabled', 'settings.acceptExternalProviders')}>
    <SettingFieldHeading label={t('settings.provider')} suffix={<>
      <FieldInfo label={t('settings.provider')} text={t('settings.providerMinimum')} />
      <a className="xmimo-tts-api-key-link" href={SPEECH_PROVIDER_ADAPTER_URL} target="_blank" rel="noopener noreferrer">{t('settings.externalProviderAdapter')} ↗</a>
    </>} resettable={false} disabled={!writable} />
    <div className="xmimo-tts-announcement-source" hidden={hide('xiaomiEnabled')}>
      <span className="xmimo-tts-provider-settings-brand"><img src={hostRoute(TTS_PROVIDER_LOGO_ASSET_ROUTES.xiaomi)} alt="" /><span>{t('settings.providerXiaomi')}</span></span>
      <Switch checked disabled label={t('settings.providerXiaomi')} onChange={() => {}} />
    </div>
    <div className="xmimo-tts-announcement-source" hidden={hide('doubaoEnabled')}>
      <span className="xmimo-tts-provider-settings-brand"><img src={hostRoute(TTS_PROVIDER_LOGO_ASSET_ROUTES.doubao)} alt="" /><span>{t('settings.providerDoubao')}</span></span>
      <Switch checked={doubaoEnabled} disabled={!providerWritable} label={t('settings.providerDoubao')} onChange={next => onProviderEnabledChange('doubao', next)} />
    </div>
    <div className="xmimo-tts-announcement-source" hidden={hide('fishEnabled')}>
      <span className="xmimo-tts-provider-settings-brand"><img src={hostRoute(TTS_PROVIDER_LOGO_ASSET_ROUTES.fish)} alt="" /><span>{t('settings.providerFish')}</span></span>
      <Switch checked={fishEnabled} disabled={!providerWritable} label={t('settings.fishEnabled')} onChange={next => onProviderEnabledChange('fish', next)} />
    </div>
    <div className="xmimo-tts-announcement-source" hidden={hide('breezeEnabled')}>
      <span className="xmimo-tts-provider-settings-brand"> <img src={hostRoute(TTS_PROVIDER_LOGO_ASSET_ROUTES.breeze)} alt="" /><span>{t('settings.providerBreeze')}</span> </span>
      <Switch checked={breezeEnabled} disabled={!providerWritable} label={t('settings.breezeEnabled')} onChange={next => onProviderEnabledChange('breeze', next)} />
    </div>
    <div className="xmimo-tts-announcement-source" data-studio-moss-setting hidden={hide('mossEnabled')}>
      <span className="xmimo-tts-provider-settings-brand xmimo-tts-provider-settings-local">
        <img src={hostRoute(TTS_MOSS_LOGO_ASSET_ROUTE)} alt="" />
        <span>{t('settings.mossProvider')}</span>
      </span>
      <Switch checked={mossEnabled} disabled={!writable} label={t('settings.mossProvider')} onChange={onMossEnabledChange} />
    </div>
    <div className="xmimo-tts-announcement-source" hidden={hide('settings.acceptExternalProviders')}>
      <RiPlugLine className="xmimo-tts-provider-plug" size={24} aria-hidden="true" focusable="false" />
      <div className="xmimo-tts-external-provider-copy"> <span>{t('settings.acceptExternalProviders')}</span> <FieldInfo label={t('settings.acceptExternalProviders')} text={t('settings.acceptExternalProvidersHint')} /> </div>
      <Switch checked={acceptExternalProviders} disabled={!writable} label={t('settings.acceptExternalProviders')} onChange={onAcceptExternalProvidersChange} />
    </div>
  </section>
}
