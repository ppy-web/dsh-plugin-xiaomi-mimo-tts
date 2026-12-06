import type { ReactElement } from 'react'
import { useState } from 'react'
import { Button, Switch, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { nextSelectableProvider, TTS_PROVIDER_CHARACTER_ASSET_ROUTES, TTS_SOUND_EFFECTS_CHARACTER_ASSET_ROUTE, TTS_TOGGLE_CHARACTER_ASSET_ROUTE } from '../shared.js'
import type { SelectableTtsProvider } from '../../types/providers.js'
import type { Translate } from '../localization.js'
import { hostRoute } from '../host-route.js'
import { providerLabelKey } from './provider-label.js'
import { useHoloHover } from './use-holo-hover.js'
import { HOLO_RENDERER } from './holo-card-renderer.js'
import { TTS_EXTERNAL_PROVIDER_CHARACTER_ASSET_ROUTE } from '../shared.js'
import { useSettingsSearch } from './settings-search-context.js'

interface CharacterToggleProps {
  kind: 'voice' | 'autoplay' | 'sound'
  checked: boolean
  disabled: boolean
  label: string
  stateLabel: string
  tooltip: string
  showHoloCards: boolean
  minimal: boolean
  onChange: (checked: boolean) => void
}

const CARD_HOLO_PRESET = {
  voice: 'bursts',
  autoplay: 'stars',
  sound: 'cosmos',
} as const

function CharacterToggle({ kind, checked, disabled, label, stateLabel, tooltip, showHoloCards, minimal, onChange }: CharacterToggleProps): ReactElement {
  const { hide } = useSettingsSearch()
  const hidden = hide(kind === 'voice' ? 'enabled' : kind === 'autoplay' ? 'autoPlay' : 'soundEnabled')
  const state = checked ? 'on' : 'off'
  if (minimal) return <div
    className="xmimo-tts-minimal-control xmimo-tts-minimal-toggle"
    hidden={hidden}
    data-xmimo-sound-toggle={kind}
    onClick={(event) => {
      if ((event.target as HTMLElement).closest('button') !== null || disabled) return
      onChange(!checked)
    }}
  >
    <span className="xmimo-tts-minimal-toggle-label">{label}</span>
    <Switch checked={checked} disabled={disabled} label={`${label}: ${stateLabel}`} onChange={onChange} />
  </div>

  return <Tooltip label={tooltip} side="top" gap={4} portal>
    <label
      className={`xmimo-tts-character-toggle xmimo-tts-character-toggle-${state}`}
      hidden={hidden}
      data-xmimo-sound-toggle={kind}
      data-xmimo-holo-preset={showHoloCards ? CARD_HOLO_PRESET[kind] : undefined}
    >
      <input type="checkbox" checked={checked} disabled={disabled} aria-label={`${label}: ${stateLabel}`} onChange={(event) => { onChange(event.target.checked) }} />
      <span className="xmimo-tts-character-control">
        <span
          className={`xmimo-tts-character-portrait xmimo-tts-character-${kind}-${state}`}
          style={{ backgroundImage: `url(${hostRoute(kind === 'sound' ? TTS_SOUND_EFFECTS_CHARACTER_ASSET_ROUTE : TTS_TOGGLE_CHARACTER_ASSET_ROUTE)})` }}
          aria-hidden="true"
        />
        {showHoloCards ? <canvas className="xmimo-tts-holo-canvas" aria-hidden="true" /> : null}
        <span className="xmimo-tts-character-state"><span aria-hidden="true" />{stateLabel}</span>
      </span>
      {showHoloCards ? <span className="xmimo-tts-holo-shadow" aria-hidden="true" /> : null}
    </label>
  </Tooltip>
}

function ProviderToggle({ t, provider, doubaoEnabled, fishEnabled = true, breezeEnabled, externalAvailable, externalName, minimal, writable, showHoloCards, onChange }: {
  t: Translate
  provider: SelectableTtsProvider
  doubaoEnabled: boolean
  fishEnabled?: boolean
  breezeEnabled: boolean
  minimal: boolean
  writable: boolean
  externalAvailable: boolean
  externalName?: string | undefined
  showHoloCards: boolean
  onChange: (provider: SelectableTtsProvider) => void
}): ReactElement {
  const { hide } = useSettingsSearch()
  const external = provider === 'external'
  const identity = external ? `external/${externalName ?? ''}` : provider
  const image = provider === 'external' ? TTS_EXTERNAL_PROVIDER_CHARACTER_ASSET_ROUTE : TTS_PROVIDER_CHARACTER_ASSET_ROUTES[provider]
  const [portrait, setPortrait] = useState(() => ({ identity, turns: 0, front: image, back: image }))
  if (portrait.identity !== identity) {
    const turns = portrait.turns + 1
    // Replace the hidden face, then flip another half turn for every provider change.
    setPortrait({
      identity,
      turns,
      front: turns % 2 === 0 ? image : portrait.front,
      back: turns % 2 === 1 ? image : portrait.back,
    })
  }
  const nextProvider = nextSelectableProvider(provider, doubaoEnabled, fishEnabled, breezeEnabled, externalAvailable)
  const label = provider === 'external' ? externalName ?? t('settings.acceptExternalProviders') : t(providerLabelKey(provider))
  const nextLabel = nextProvider === 'external' ? externalName ?? t('settings.acceptExternalProviders') : t(providerLabelKey(nextProvider))
  const hasNextProvider = nextProvider !== provider
  const switchLabel = hasNextProvider
    ? `${t('settings.provider')}: ${label} · ${t('settings.switchProvider')}: ${nextLabel}`
    : `${t('settings.provider')}: ${label}`
  const disabled = !writable || !hasNextProvider
  const change = (): void => {
    if (disabled) return
    onChange(nextProvider)
  }
  const switchIcon = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 7h18m-4-4 4 4-4 4M21 17H3m4-4-4 4 4 4" />
  </svg>

  if (minimal) return <Button
    type="button"
    variant="outline"
    size="sm"
    className="xmimo-tts-minimal-control xmimo-tts-provider-button"
    hidden={hide('provider')}
    data-single-provider={!external && !hasNextProvider ? 'true' : undefined}
    data-xmimo-sound-toggle="provider"
    aria-label={switchLabel}
    title={switchLabel}
    disabled={disabled}
    onClick={change}
  >
    <span>{label}</span>
    {hasNextProvider || external ? switchIcon : null}
  </Button>

  return <Tooltip label={label} side="top" gap={4} portal>
    <button
      type="button"
      className="xmimo-tts-character-toggle xmimo-tts-character-toggle-on xmimo-tts-provider-toggle"
      hidden={hide('provider')}
      data-provider={provider}
      data-external={external ? 'true' : undefined}
      data-single-provider={!external && !hasNextProvider ? 'true' : undefined}
      data-xmimo-sound-toggle="provider"
      data-xmimo-holo-preset={showHoloCards ? 'shards' : undefined}
      aria-label={switchLabel}
      disabled={disabled}
      onClick={change}
    >
      <span className="xmimo-tts-character-control">
        <span className="xmimo-tts-character-portrait xmimo-tts-provider-portrait" aria-hidden="true">
          <span className="xmimo-tts-provider-flipper" style={{ transform: `rotateY(${portrait.turns * 180}deg)` }}>
            <span className="xmimo-tts-provider-face" style={{ backgroundImage: `url(${hostRoute(portrait.front)})` }} />
            <span className="xmimo-tts-provider-face xmimo-tts-provider-face-back" style={{ backgroundImage: `url(${hostRoute(portrait.back)})` }} />
          </span>
        </span>
        {showHoloCards ? <canvas className="xmimo-tts-holo-canvas" aria-hidden="true" /> : null}
        {hasNextProvider || external ? <span className="xmimo-tts-character-state xmimo-tts-provider-state">{switchIcon}</span> : null}
      </span>
      {showHoloCards ? <span className="xmimo-tts-holo-shadow" aria-hidden="true" /> : null}
    </button>
  </Tooltip>
}

export interface SwitchModuleProps {
  doubaoEnabled: boolean
  fishEnabled?: boolean
  breezeEnabled: boolean
  t: Translate
  provider: SelectableTtsProvider
  externalAvailable?: boolean
  externalName?: string | undefined
  enabled: boolean
  autoPlay: boolean
  soundEnabled: boolean
  showHoloCards?: boolean | undefined
  minimal: boolean
  writable: boolean
  onProviderChange: (provider: SelectableTtsProvider) => void
  onEnabledChange: (next: boolean) => void
  onAutoPlayChange: (next: boolean) => void
  onSoundEnabledChange: (next: boolean) => void
}

export function SwitchModule({ t, provider, doubaoEnabled, fishEnabled = true, breezeEnabled, externalAvailable = false, externalName, enabled, autoPlay, soundEnabled, showHoloCards = false, minimal, writable, onProviderChange, onEnabledChange, onAutoPlayChange, onSoundEnabledChange }: SwitchModuleProps): ReactElement {
  const { result } = useSettingsSearch()
  const rowRef = useHoloHover(!minimal && writable && showHoloCards, { tilt: 14, hoverScale: 1.035, holo: HOLO_RENDERER })

  return <section hidden={result !== null && !result.groups.has('switches')} className={minimal ? 'xmimo-tts-switch-module xmimo-tts-switch-module-minimal' : 'xmimo-tts-switch-module'}>
    <div ref={rowRef} className="xmimo-tts-switch-row xmimo-ui-grid">
      <CharacterToggle kind="voice" checked={enabled} disabled={!writable} label={t(minimal ? 'settings.enabled' : enabled ? 'settings.enabledOnLabel' : 'settings.enabledOffLabel')} stateLabel={t(enabled ? 'settings.stateOn' : 'settings.stateOff')} tooltip={t('settings.voiceToggleTooltip')} showHoloCards={showHoloCards} minimal={minimal} onChange={onEnabledChange} />
      <CharacterToggle kind="autoplay" checked={enabled && autoPlay} disabled={!writable} label={t(minimal ? 'settings.autoPlay' : enabled && autoPlay ? 'settings.autoPlayOnLabel' : 'settings.autoPlayOffLabel')} stateLabel={t(enabled && autoPlay ? 'settings.stateOn' : 'settings.stateOff')} tooltip={t('settings.autoPlayToggleTooltip')} showHoloCards={showHoloCards} minimal={minimal} onChange={onAutoPlayChange} />
      <CharacterToggle kind="sound" checked={soundEnabled} disabled={!writable} label={t(minimal ? 'settings.soundEffectsTitle' : soundEnabled ? 'settings.soundEffectsOnLabel' : 'settings.soundEffectsOffLabel')} stateLabel={t(soundEnabled ? 'settings.stateOn' : 'settings.stateOff')} tooltip={t('settings.soundToggleTooltip')} showHoloCards={showHoloCards} minimal={minimal} onChange={onSoundEnabledChange} />
      <ProviderToggle t={t} provider={provider} doubaoEnabled={doubaoEnabled} fishEnabled={fishEnabled} breezeEnabled={breezeEnabled} externalAvailable={externalAvailable} externalName={externalName} minimal={minimal} writable={writable} showHoloCards={showHoloCards} onChange={onProviderChange} />
    </div>
  </section>
}
