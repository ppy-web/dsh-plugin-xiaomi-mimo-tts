import type { ReactElement } from 'react'
import { Button, Modal, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuCheck, LuChevronRight } from 'react-icons/lu'
import { RiPlugLine } from '../icons.js'
import {
  TTS_EXTERNAL_PROVIDER_CHARACTER_ASSET_ROUTE, TTS_MOSS_LOGO_ASSET_ROUTE,
  TTS_PROVIDER_CHARACTER_ASSET_ROUTES, TTS_PROVIDER_LOGO_ASSET_ROUTES,
} from '../shared.js'
import { availableSelectableProviders } from '../../types/providers.js'
import { useApiKeyStatus } from '../conversation/api-key-status.js'
import { providerStatus, type ApiKeyViewState } from './api-key-state.js'
import { providerLabelKey } from './provider-label.js'
import type { SwitchModuleProps } from './switch-module.js'
import type { OptionalTtsProvider, SelectableTtsProvider, TtsProvider } from '../../types/providers.js'
import type { Translate } from '../localization.js'
import { hostRoute } from '../host-route.js'
import { FieldInfo } from './controls/field-info.js'
import { SettingFieldHeading } from './field-heading.js'
import { SPEECH_PROVIDER_ADAPTER_URL } from './plugin-links.js'
import type { SearchSetting } from './settings-search.js'

export function ProviderPickerDialog({ open, settings, onClose, onManage }: {
  open: boolean
  settings: SwitchModuleProps
  onClose(): void
  onManage(): void
}): ReactElement | null {
  if (!open) return null
  const { t, provider, writable, doubaoEnabled, fishEnabled = true, breezeEnabled, externalAvailable, externalName, onProviderChange } = settings
  const choices = availableSelectableProviders(doubaoEnabled, fishEnabled, breezeEnabled, !!externalAvailable)
  return <Modal open title={t('workbench.providerDialogTitle')} closeLabel={t('studio.action.cancel')} onClose={onClose}
    className="xmimo-ui-scope xmimo-work-provider-modal">
    <div className="xmimo-work-provider-choices">
      {choices.map(choice => {
        const selected = provider === choice
        const name = choice === 'external' ? externalName ?? t('settings.acceptExternalProviders') : t(providerLabelKey(choice))
        const art = choice === 'external' ? TTS_EXTERNAL_PROVIDER_CHARACTER_ASSET_ROUTE : TTS_PROVIDER_CHARACTER_ASSET_ROUTES[choice]
        const logo = choice === 'external' ? null : TTS_PROVIDER_LOGO_ASSET_ROUTES[choice]
        return <Button key={choice} type="button" variant="ghost" className="xmimo-work-provider-choice"
          aria-pressed={selected} disabled={!writable}
          onClick={() => {
            if (provider !== choice) onProviderChange(choice)
            onClose()
          }}>
          <span className="xmimo-work-pface" aria-hidden="true">
            <img src={hostRoute(art)} alt="" />
            {logo && <img className="xmimo-work-pface-badge" src={hostRoute(logo)} alt="" />}
          </span>
          <span className="xmimo-work-provider-choice-copy">
            <strong>{name}</strong>
          </span>
          {selected && <LuCheck size={17} aria-hidden="true" />}
        </Button>
      })}
      <Button type="button" variant="outline" className="xmimo-work-provider-manage" onClick={() => { onClose(); onManage() }}>
        <span>{t('settings.manageProviders')}</span>
        <LuChevronRight size={16} aria-hidden="true" />
      </Button>
    </div>
  </Modal>
}

export function ProviderPicker({ settings }: { settings: SwitchModuleProps }) {
  const { t, provider, writable, doubaoEnabled, fishEnabled = true, breezeEnabled, externalAvailable, externalName, onProviderChange } = settings
  const choices = availableSelectableProviders(doubaoEnabled, fishEnabled, breezeEnabled, !!externalAvailable)
  return <div className="xmimo-work-providers" data-count={choices.length} role="group" aria-label={t('settings.provider')}>
    {choices.map(choice => <Button key={choice} variant="outline" aria-pressed={provider === choice}
      disabled={!writable} data-xmimo-sound-toggle="provider" onClick={() => { if (provider !== choice) onProviderChange(choice) }}>
      {choice !== 'external' && <img src={hostRoute(TTS_PROVIDER_LOGO_ASSET_ROUTES[choice])} width={18} height={18} alt="" />}
      <span>{choice === 'external' ? externalName : t(providerLabelKey(choice))}</span>
    </Button>)}
  </div>
}

export interface ProviderSettingsProps {
  t: Translate; writable: boolean; activeProvider?: SelectableTtsProvider | undefined; doubaoEnabled: boolean; fishEnabled?: boolean; breezeEnabled: boolean; mossEnabled: boolean; acceptExternalProviders: boolean
  onAcceptExternalProvidersChange: (enabled: boolean) => void; visibleSettings?: ReadonlySet<SearchSetting> | undefined; onMossEnabledChange: (enabled: boolean) => void
  onProviderEnabledChange: (provider: OptionalTtsProvider, enabled: boolean) => void
  pendingKeys: Partial<Record<TtsProvider, ApiKeyViewState>>
  onConfigureProvider(provider: TtsProvider): void
}
export function ProviderSettings({
  t, writable, activeProvider, pendingKeys, doubaoEnabled, fishEnabled = true, breezeEnabled = false,
  mossEnabled, onMossEnabledChange, onProviderEnabledChange, onConfigureProvider, visibleSettings,
  acceptExternalProviders, onAcceptExternalProvidersChange,
}: ProviderSettingsProps): ReactElement {
  const hide = (...ids: SearchSetting[]): boolean => visibleSettings !== undefined && !ids.some(id => visibleSettings.has(id))
  const cloudRows = [
    { id: 'xiaomi', setting: 'xiaomiEnabled', label: 'settings.providerXiaomi', enabled: true },
    { id: 'doubao', setting: 'doubaoEnabled', label: 'settings.providerDoubao', enabledLabel: 'settings.providerDoubao', enabled: doubaoEnabled },
    { id: 'fish', setting: 'fishEnabled', label: 'settings.providerFish', enabledLabel: 'settings.fishEnabled', enabled: fishEnabled },
    { id: 'breeze', setting: 'breezeEnabled', label: 'settings.providerBreeze', enabledLabel: 'settings.breezeEnabled', enabled: breezeEnabled },
  ] as const
  const showCloud = !hide('xiaomiEnabled', 'doubaoEnabled', 'fishEnabled', 'breezeEnabled')
  const showMoss = !hide('mossEnabled')
  const showExternal = !hide('settings.acceptExternalProviders')
  const saved = {
    xiaomi: useApiKeyStatus(showCloud, 'xiaomi'),
    doubao: useApiKeyStatus(showCloud && doubaoEnabled, 'doubao'),
    fish: useApiKeyStatus(showCloud && fishEnabled, 'fish'),
    breeze: useApiKeyStatus(showCloud && breezeEnabled, 'breeze'),
  }
  const rows = cloudRows.map(row => ({ ...row, status: providerStatus(row.enabled, pendingKeys[row.id] ?? saved[row.id]) }))
  const readyCount = rows.filter(row => row.status.ready).length

  return <div className="xmimo-work-stack xmimo-work-provider-desk">
    {showCloud && <section className="xmimo-work-panel xmimo-tts-provider-settings" aria-label={t('workbench.cloudVoice')}>
      <SettingFieldHeading
        label={<span className="xmimo-work-section-title">{t('workbench.cloudVoice')}<small className="xmimo-work-count-pill">{t('workbench.readyCount').replace('{ready}', String(readyCount)).replace('{total}', String(rows.length))}</small></span>}
        suffix={<>
          <FieldInfo label={t('settings.provider')} text={t('settings.providerMinimum')} />
          <a className="xmimo-tts-api-key-link" href={SPEECH_PROVIDER_ADAPTER_URL} target="_blank" rel="noopener noreferrer">{t('settings.externalProviderAdapter')} ↗</a>
        </>}
        resettable={false} disabled={!writable}
      />
      <div className="xmimo-work-provider-list">
        {rows.map(row => {
          if (hide(row.setting)) return null
          const isActive = activeProvider === row.id
          return <div key={row.id} className="xmimo-work-provider-row" data-active={isActive || undefined}>
            <div className="xmimo-work-provider-identity">
              <span className="xmimo-work-pface" aria-hidden="true">
                <img src={hostRoute(TTS_PROVIDER_CHARACTER_ASSET_ROUTES[row.id])} alt="" />
                <img className="xmimo-work-pface-badge" src={hostRoute(TTS_PROVIDER_LOGO_ASSET_ROUTES[row.id])} alt="" />
              </span>
              <div className="xmimo-work-provider-meta">
                <h3>{t(row.label)}{isActive && <span className="xmimo-work-tag">{t('workbench.currentTag')}</span>}</h3>
                <span className="xmimo-work-status" data-tone={row.status.ready ? 'ok' : undefined}>{t(row.status.label)}</span>
              </div>
            </div>
            <div className="xmimo-work-provider-actions">
              {(row.enabled || pendingKeys[row.id]) && <Button type="button" size="sm" variant="outline" disabled={!writable}
                aria-label={t('workbench.configure') + ' ' + t(row.label)} onClick={() => onConfigureProvider(row.id)}>
                {t('workbench.configure')}
              </Button>}
              {row.id === 'xiaomi'
                ? <small className="xmimo-work-provider-builtin">{t('workbench.builtin')}</small>
                : <Switch checked={row.enabled} disabled={!writable} label={t(row.enabledLabel)} onChange={next => onProviderEnabledChange(row.id, next)} />}
            </div>
          </div>
        })}
      </div>
    </section>}
    {(showMoss || showExternal) && <section className="xmimo-work-panel xmimo-tts-provider-settings" aria-label={t('workbench.externalVoice')}>
      <h2>{t('workbench.externalVoice')}</h2>
      <div className="xmimo-work-provider-list">
        {showMoss && <div className="xmimo-work-provider-row" data-studio-moss-setting>
          <div className="xmimo-work-provider-identity">
            <img className="xmimo-work-provider-logo" src={hostRoute(TTS_MOSS_LOGO_ASSET_ROUTE)} width={40} height={40} alt="" />
            <div className="xmimo-work-provider-meta">
              <h3>{t('settings.mossProvider')}</h3>
              <span className="xmimo-work-status" data-tone={mossEnabled ? 'ok' : undefined}>{t(mossEnabled ? 'settings.stateOn' : 'workbench.disabledState')}</span>
            </div>
          </div>
          <Switch checked={mossEnabled} disabled={!writable} label={t('settings.mossProvider')} onChange={onMossEnabledChange} />
        </div>}
        {showExternal && <div className="xmimo-work-provider-row">
          <div className="xmimo-work-provider-identity">
            <span className="xmimo-work-provider-logo-icon" aria-hidden="true"><RiPlugLine size={20} focusable="false" /></span>
            <div className="xmimo-work-provider-meta">
              <h3>{t('settings.acceptExternalProviders')}<FieldInfo label={t('settings.acceptExternalProviders')} text={t('settings.acceptExternalProvidersHint')} /></h3>
              <span className="xmimo-work-status" data-tone={acceptExternalProviders ? 'ok' : undefined}>{t(acceptExternalProviders ? 'settings.stateOn' : 'workbench.disabledState')}</span>
            </div>
          </div>
          <Switch checked={acceptExternalProviders} disabled={!writable} label={t('settings.acceptExternalProviders')} onChange={onAcceptExternalProvidersChange} />
        </div>}
      </div>
    </section>}
  </div>
}
