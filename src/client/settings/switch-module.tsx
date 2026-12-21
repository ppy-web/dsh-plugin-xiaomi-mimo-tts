import type { ReactElement } from 'react'
import { useState } from 'react'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuArrowLeftRight } from 'react-icons/lu'
import { RiPlugLine } from '../icons.js'
import {
  nextSelectableProvider, TTS_PROVIDER_LOGO_ASSET_ROUTES,
  TTS_SOUND_EFFECTS_CHARACTER_ASSET_ROUTE, TTS_TOGGLE_CHARACTER_ASSET_ROUTE,
} from '../shared.js'
import type { SelectableTtsProvider } from '../../types/providers.js'
import type { Translate } from '../localization.js'
import { hostRoute } from '../host-route.js'
import { providerLabelKey } from './provider-label.js'
import { useHoloHover } from './use-holo-hover.js'

const loadHoloRenderer = () => import('./holo-card-renderer.js').then(m => m.HOLO_RENDERER)
interface CharacterToggleProps {
  kind: 'voice' | 'autoplay' | 'sound'; checked: boolean; disabled: boolean; label: string; stateLabel: string; tooltip: string; showHoloCards: boolean
  onChange: (checked: boolean) => void
}
const CARD_HOLO_PRESET = { voice: 'bursts', autoplay: 'stars', sound: 'cosmos' } as const
function CharacterToggle({ kind, checked, disabled, label, stateLabel, tooltip, showHoloCards, onChange }: CharacterToggleProps): ReactElement {
  const state = checked ? 'on' : 'off'
  return <Tooltip label={tooltip} side="top" gap={4} portal>
    <Button type="button" role="switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
      className={`xmimo-tts-character-toggle xmimo-tts-character-toggle-${state}`}
      data-xmimo-sound-toggle={kind}
      data-xmimo-holo-preset={showHoloCards ? CARD_HOLO_PRESET[kind] : undefined}
    >
      <span className="xmimo-tts-character-control">
        <span
          className={`xmimo-tts-character-portrait xmimo-tts-character-${kind}-${state}`}
          style={{ backgroundImage: `url(${hostRoute(kind === 'sound' ? TTS_SOUND_EFFECTS_CHARACTER_ASSET_ROUTE : TTS_TOGGLE_CHARACTER_ASSET_ROUTE)})` }}
          aria-hidden="true"
        />
        {showHoloCards ? <canvas className="xmimo-tts-holo-canvas" aria-hidden="true" /> : null}
        <span className="xmimo-tts-character-copy">
          <span className="xmimo-tts-character-name">{label}</span>
          <span className="xmimo-tts-character-state" aria-hidden="true"><span />{stateLabel}</span>
        </span>
      </span>
      {showHoloCards ? <span className="xmimo-tts-holo-shadow" aria-hidden="true" /> : null}
    </Button>
  </Tooltip>
}
function ProviderToggle({ t, provider, doubaoEnabled, fishEnabled = true, breezeEnabled, externalAvailable, externalName, writable, showHoloCards, onChange, onOpenPicker }: {
  t: Translate; provider: SelectableTtsProvider; doubaoEnabled: boolean; fishEnabled?: boolean; breezeEnabled: boolean; writable: boolean; externalAvailable: boolean
  externalName?: string | undefined; showHoloCards: boolean; onChange: (provider: SelectableTtsProvider) => void; onOpenPicker?: (() => void) | undefined
}): ReactElement {
  const external = provider === 'external'
  const identity = external ? `external/${externalName ?? ''}` : provider
  const [portrait, setPortrait] = useState(() => ({ identity, turns: 0, front: provider, back: provider }))
  if (portrait.identity !== identity) {
    const turns = portrait.turns + 1
    setPortrait({ identity, turns, front: turns % 2 === 0 ? provider : portrait.front, back: turns % 2 === 1 ? provider : portrait.back })
  }
  const renderFace = (target: SelectableTtsProvider) => target === 'external'
    ? <span className="xmimo-tts-provider-face-icon" data-external="true"><RiPlugLine size={24} focusable="false" /></span>
    : <span className="xmimo-tts-provider-face-icon"><img src={hostRoute(TTS_PROVIDER_LOGO_ASSET_ROUTES[target])} alt="" /></span>
  const nextProvider = nextSelectableProvider(provider, doubaoEnabled, fishEnabled, breezeEnabled, externalAvailable)
  const label = provider === 'external' ? externalName ?? t('settings.acceptExternalProviders') : t(providerLabelKey(provider))
  const nextLabel = nextProvider === 'external' ? externalName ?? t('settings.acceptExternalProviders') : t(providerLabelKey(nextProvider))
  const hasNextProvider = nextProvider !== provider
  const switchLabel = onOpenPicker ? t('workbench.providerDialogTitle') : hasNextProvider ? `${t('settings.provider')}: ${label} · ${t('settings.switchProvider')}: ${nextLabel}` : `${t('settings.provider')}: ${label}`
  const disabled = !writable || (!onOpenPicker && !hasNextProvider)
  const change = (): void => {
    if (disabled) return
    if (onOpenPicker) onOpenPicker()
    else onChange(nextProvider)
  }
  return <Tooltip label={switchLabel} side="top" gap={4} portal>
    <Button
      type="button"
      className="xmimo-tts-character-toggle xmimo-tts-character-toggle-on xmimo-tts-provider-toggle"
      data-provider={provider}
      data-external={external ? 'true' : undefined}
      data-single-provider={!external && !hasNextProvider ? 'true' : undefined}
      data-xmimo-sound-toggle="provider"
      data-xmimo-holo-preset={showHoloCards ? 'shards' : undefined}
      aria-haspopup={onOpenPicker ? 'dialog' : undefined}
      aria-label={switchLabel}
      disabled={disabled}
      onClick={change}
    >
      <span className="xmimo-tts-character-control">
        <span className="xmimo-tts-character-portrait xmimo-tts-provider-portrait" aria-hidden="true">
          <span className="xmimo-tts-provider-flipper" style={{ transform: `rotateY(${portrait.turns * 180}deg)` }}>
            <span className="xmimo-tts-provider-face">{renderFace(portrait.front)}</span>
            <span className="xmimo-tts-provider-face xmimo-tts-provider-face-back">{renderFace(portrait.back)}</span>
          </span>
        </span>
        {showHoloCards ? <canvas className="xmimo-tts-holo-canvas" aria-hidden="true" /> : null}
        <span className="xmimo-tts-character-copy">
          <span className="xmimo-tts-character-name">{label}</span>
          {(onOpenPicker || hasNextProvider) && <span className="xmimo-tts-character-state" aria-hidden="true">
            <LuArrowLeftRight size={14} />{t('workbench.switchProviderShort')}
          </span>}
        </span>
      </span>
      {showHoloCards ? <span className="xmimo-tts-holo-shadow" aria-hidden="true" /> : null}
    </Button>
  </Tooltip>
}
export interface SwitchModuleProps {
  doubaoEnabled: boolean; fishEnabled?: boolean; breezeEnabled: boolean; t: Translate; provider: SelectableTtsProvider; externalAvailable?: boolean; externalName?: string | undefined
  voiceCallEnabled: boolean; autoPlay: boolean; soundEnabled: boolean; showHoloCards?: boolean | undefined; minimal: boolean; writable: boolean
  onProviderChange: (provider: SelectableTtsProvider) => void; onVoiceCallEnabledChange: (next: boolean) => void; onAutoPlayChange: (next: boolean) => void
  onSoundEnabledChange: (next: boolean) => void; onOpenProviderPicker?: (() => void) | undefined
}
export function SwitchModule(props: SwitchModuleProps): ReactElement {
  const { t, provider, doubaoEnabled, fishEnabled = true, breezeEnabled, externalAvailable = false, externalName,
    voiceCallEnabled, autoPlay, soundEnabled, showHoloCards = false, writable, onOpenProviderPicker } = props
  const rowRef = useHoloHover(writable && showHoloCards, { tilt: 14, hoverScale: 1.035, holo: loadHoloRenderer })
  const toggles = [
    ['autoplay', autoPlay, 'workbench.autoplay', 'settings.autoPlayToggleTooltip', props.onAutoPlayChange],
    ['voice', voiceCallEnabled, 'workbench.call', 'call.hint', props.onVoiceCallEnabledChange],
    ['sound', soundEnabled, 'workbench.sound', 'settings.soundToggleTooltip', props.onSoundEnabledChange],
  ] as const
  return <div ref={rowRef} className="xmimo-tts-switch-module xmimo-tts-switch-row">
    {toggles.map(([kind, checked, label, hint, onChange]) => <CharacterToggle key={kind} kind={kind} checked={checked}
      disabled={!writable} label={t(label)} stateLabel={t(checked ? 'settings.stateOn' : 'settings.stateOff')}
      tooltip={t(hint)} showHoloCards={showHoloCards} onChange={onChange} />)}
    <ProviderToggle t={t} provider={provider} doubaoEnabled={doubaoEnabled} fishEnabled={fishEnabled} breezeEnabled={breezeEnabled}
      externalAvailable={externalAvailable} externalName={externalName} writable={writable} showHoloCards={showHoloCards}
      onChange={props.onProviderChange} onOpenPicker={onOpenProviderPicker} />
  </div>
}
