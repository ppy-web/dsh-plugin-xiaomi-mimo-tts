import { SegmentedControl, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactElement } from 'react'
import { useRef } from 'react'
import { RiDiscLine } from '../icons.js'
import { resolveSoundEffectsMode, resolveSoundEffectsScope, SOUND_PACKS, SOUND_EFFECTS_SCOPES } from '../shared.js'
import type { SoundEffectsScope, SoundPack, TtsAvatarStyle } from '../shared.js'
import type { AudioResponseStyle, ReadAloudWaveStyle } from '../../types/settings.js'
import type { LocaleKey, Translate } from '../localization.js'
import type { TtsProvider } from '../../types/providers.js'
import { CaptionVisualPicker } from '../conversation/caption-visual.js'
import { AnimatedAudioLines } from '../conversation/animated-audio-lines.js'
import { AvatarStyleCards } from './controls/avatar-style-cards.js'
import { ReadAloudWaveCards } from './controls/read-aloud-wave-cards.js'
import { LensSlider } from './controls/lens-slider.js'
import { SettingFieldHeading } from './field-heading.js'
import type { SoundEffectsController, SoundCue } from '../sound-effects/types.js'
import { CollapsibleModule } from './collapsible-module.js'
import { SoundEffectIcon } from '../sound-effects/sound-effect-icon.js'
import { SoundPackIcon } from '../sound-effects/sound-pack-icon.js'
import { useSettingsSearch } from './settings-search-context.js'
import type { SettingField } from './types.js'
export const PERSONALIZATION_FIELDS = ['showHoloCards', 'showAvatarStyle', 'avatarStyle', 'showReadingCaptions', 'showAudioResponse', 'audioResponseStyle', 'customizeReadAloudWave', 'readAloudWaveStyle', 'readAloudWaveRainbow'] as const satisfies readonly SettingField[]
export type PersonalizationField = typeof PERSONALIZATION_FIELDS[number]
interface SoundEffectsPanelProps {
  t: Translate; controller: SoundEffectsController; enabled: boolean; volume: number; pack: SoundPack; taskSounds: boolean; clickSounds: boolean; showHoloCards?: boolean | undefined; showAvatarStyle?: boolean | undefined; avatarStyle?: TtsAvatarStyle | undefined; showReadingCaptions?: boolean | undefined; showAudioResponse?: boolean | undefined; audioResponseStyle?: AudioResponseStyle | undefined; overrides?: readonly SettingField[] | undefined; writable: boolean; minimal: boolean; provider: TtsProvider; open: boolean; onToggle: () => void; onScopeChange: (scope: SoundEffectsScope) => void; onVolumeChange: (volume: number) => void; onPackChange: (pack: SoundPack) => void; onShowHoloCardsChange?: ((enabled: boolean) => void) | undefined
  onShowAvatarStyleChange?: ((enabled: boolean) => void) | undefined; onAvatarStyleChange?: ((style: TtsAvatarStyle) => void) | undefined
  onShowReadingCaptionsChange?: ((enabled: boolean) => void) | undefined; onShowAudioResponseChange?: ((enabled: boolean) => void) | undefined
  customizeReadAloudWave?: boolean | undefined; readAloudWaveStyle?: ReadAloudWaveStyle | undefined; readAloudWaveRainbow?: boolean | undefined
  onCustomizeReadAloudWaveChange?: ((enabled: boolean) => void) | undefined; onReadAloudWaveStyleChange?: ((style: ReadAloudWaveStyle) => void) | undefined
  onReadAloudWaveRainbowChange?: ((enabled: boolean) => void) | undefined
  onAudioResponseStyleChange?: ((style: AudioResponseStyle) => void) | undefined; onResetField?: ((field: PersonalizationField) => void) | undefined
}
const PREVIEW_CUES = ['start', 'complete', 'success', 'error', 'notification', 'press', 'select', 'toggle-on', 'toggle-off', 'send', 'open', 'close', 'delete', 'stop', 'queued'] as const satisfies readonly SoundCue[]
const SOUND_PACK_COLORS: Record<SoundPack, string> = {
  minimal: '#8793a6', soft: '#4fb7a5', glass: '#6c8de7', arcade: '#e58d4f', mechanical: '#c97465', organic: '#72ad61', dreamy: '#b27fd0', scifi: '#5d9bd4', rubber: '#d2a044', cinematic: '#7c77c6', studio: '#71808e', zen: '#58a6b0',
}
const SWITCH_FIELDS = ['showHoloCards', 'showAvatarStyle', 'showReadingCaptions', 'showAudioResponse', 'customizeReadAloudWave', 'readAloudWaveRainbow'] as const
export function SoundEffectsPanel({
  t, controller, enabled, volume, pack, taskSounds, clickSounds,
  showHoloCards = false, showAvatarStyle = false, avatarStyle = 'default', showReadingCaptions = false, showAudioResponse = false, audioResponseStyle = 'aura-field',
  customizeReadAloudWave = false, readAloudWaveStyle = 'default', readAloudWaveRainbow = false, overrides = [],
  writable, minimal, open, onToggle, onScopeChange, onVolumeChange, onPackChange,
  onShowHoloCardsChange, onShowAvatarStyleChange, onAvatarStyleChange, onShowReadingCaptionsChange, onShowAudioResponseChange, onAudioResponseStyleChange,
  onCustomizeReadAloudWaveChange, onReadAloudWaveStyleChange, onReadAloudWaveRainbowChange, onResetField,
}: SoundEffectsPanelProps): ReactElement {
  const { result: search, hide } = useSettingsSearch(); const fieldOverridden = (field: PersonalizationField): boolean => overrides.includes(field)
  const packOptionRefs = useRef<Array<HTMLButtonElement | null>>([])
  const mode = resolveSoundEffectsMode(enabled, taskSounds, clickSounds)
  const modeLabel = t(mode === 'all' ? 'settings.soundEffectsOn' : mode === 'off' ? 'settings.soundEffectsOff' : mode === 'click' ? 'settings.soundEffectsClickOnly' : 'settings.soundEffectsTaskOnly')
  const scope = resolveSoundEffectsScope(taskSounds, clickSounds)
  const selectPack = (nextPack: typeof SOUND_PACKS[number]): void => {
    if (!writable || !enabled) return; if (nextPack === pack) { controller.preview('press'); return } controller.update({ enabled, volume, pack: nextPack, taskSounds, clickSounds })
    onPackChange(nextPack); controller.play('press')
  }
  const focusPackOption = (index: number): void => {
    const normalized = (index + SOUND_PACKS.length) % SOUND_PACKS.length; requestAnimationFrame(() => packOptionRefs.current[normalized]?.focus())
  }
  const handlePackKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number): void => {
    const next = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? index + 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? index - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? SOUND_PACKS.length - 1 : null
    if (next === null) return; event.preventDefault(); focusPackOption(next)
  }
  const previewLabel = (cue: SoundCue): string => t(`settings.soundEffectsPreview.${cue}` as LocaleKey)
  const switchRows: Array<{ field: typeof SWITCH_FIELDS[number]; show: boolean; key: 'holoCards' | 'avatarStyle' | 'settings.readingCaptions' | 'settings.audioResponse' | 'settings.readAloudWave' | 'settings.readAloudWaveRainbow'; title: LocaleKey; hint: LocaleKey; checked: boolean; onChange?: ((v: boolean) => void) | undefined }> = [
    { field: 'showHoloCards', show: !minimal, key: 'holoCards', title: 'settings.holoCardsTitle', hint: 'settings.holoCardsHint', checked: showHoloCards, onChange: onShowHoloCardsChange },
    { field: 'showAvatarStyle', show: !minimal || !!search?.visible.has('avatarStyle'), key: 'avatarStyle', title: 'settings.avatarStyle', hint: 'settings.avatarStyleHint', checked: showAvatarStyle, onChange: onShowAvatarStyleChange },
    { field: 'showReadingCaptions', show: !minimal || !!search?.visible.has('settings.readingCaptions'), key: 'settings.readingCaptions', title: 'settings.readingCaptions', hint: 'settings.readingCaptionsHint', checked: showReadingCaptions, onChange: onShowReadingCaptionsChange },
    { field: 'showAudioResponse', show: !minimal || !!search?.visible.has('settings.audioResponse'), key: 'settings.audioResponse', title: 'settings.audioResponse', hint: 'settings.audioResponseHint', checked: showAudioResponse, onChange: onShowAudioResponseChange },
    { field: 'customizeReadAloudWave', show: !minimal || !!search?.visible.has('settings.readAloudWave'), key: 'settings.readAloudWave', title: 'settings.readAloudWave', hint: 'settings.readAloudWaveHint', checked: customizeReadAloudWave, onChange: onCustomizeReadAloudWaveChange },
    { field: 'readAloudWaveRainbow', show: !minimal || !!search?.visible.has('settings.readAloudWaveRainbow'), key: 'settings.readAloudWaveRainbow', title: 'settings.readAloudWaveRainbowLabel', hint: 'settings.readAloudWaveRainbowHint', checked: readAloudWaveRainbow, onChange: onReadAloudWaveRainbowChange },
  ]
  const visibleSwitchFields = switchRows.filter(row => row.show && !hide(row.key)).map(row => row.field)
  const switchOverridden = visibleSwitchFields.some(fieldOverridden)
  return <CollapsibleModule
    className="xmimo-tts-settings-module xmimo-tts-sound-effects xmimo-ui-module"
    title={<span className="xmimo-ui-module-title"><RiDiscLine size={14} aria-hidden="true" focusable="false" /><span>{t(minimal ? 'settings.soundEffectsTitle' : 'settings.personalizationTitle')}</span><span className="xmimo-ui-module-subtitle">{t(minimal ? 'settings.soundEffectsSubtitle' : 'settings.personalizationSubtitle')}</span></span>}
    ariaLabel={t(minimal ? 'settings.soundEffectsTitle' : 'settings.personalizationTitle')}
    searchGroups={['sound', 'portraits']} open={open} onToggle={onToggle}
    summary={<span className="xmimo-tts-sound-summary xmimo-ui-summary">
      {!minimal && showHoloCards ? <span>{t('settings.holoCardsTitle')}</span> : null}
      {showAvatarStyle ? <span>{t('settings.avatarStyle')}</span> : null}
      {showReadingCaptions ? <span>{t('settings.readingCaptions')}</span> : null}
      {showAudioResponse ? <span>{t('settings.audioResponse')}</span> : null}
      {customizeReadAloudWave ? <span>{t('settings.readAloudWave')}</span> : null}
      {readAloudWaveRainbow ? <span>{t('settings.readAloudWaveRainbow')}</span> : null}
      <span>{modeLabel}</span><span>{t('settings.soundEffectsVolume')} {Math.round(volume * 100)}%</span><span>{pack}</span>
    </span>}
  >
    <div className="xmimo-tts-sound-body xmimo-ui-module-body">
      {!minimal || search?.visible.has('avatarStyle') || search?.visible.has('settings.readingCaptions') || search?.visible.has('settings.audioResponse') || search?.visible.has('settings.readAloudWave') || search?.visible.has('settings.readAloudWaveRainbow') ? <div className="xmimo-tts-format" hidden={hide('holoCards', 'avatarStyle', 'settings.readingCaptions', 'settings.audioResponse', 'settings.readAloudWave', 'settings.readAloudWaveRainbow')}>
        <div className="xmimo-tts-switch-grid">
          <SettingFieldHeading label={t('settings.personalizationSwitches')} overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')} overridden={switchOverridden} resettable disabled={!writable} onReset={() => {
            for (const field of visibleSwitchFields) if (fieldOverridden(field)) onResetField?.(field)
          }} />
          {switchRows.map(row => row.show ? <div key={row.key} className="xmimo-tts-announcement-source" hidden={hide(row.key)}>
            <div><span>{t(row.title)}{row.key === 'settings.readAloudWaveRainbow' && row.checked ? <AnimatedAudioLines className="xmimo-tts-rainbow-inline" size={16} variant={customizeReadAloudWave ? readAloudWaveStyle : 'default'} rainbow /> : null}</span><small>{t(row.hint)}</small></div>
            <Switch checked={row.checked} disabled={!writable} label={t(row.title)} onChange={next => row.onChange?.(next)} />
          </div> : null)}
        </div>
        {showAvatarStyle && (open || search !== null) && !hide('avatarStyle') ? <>
          <SettingFieldHeading label={t('settings.avatarStyle')} overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')} overridden={fieldOverridden('avatarStyle')} resettable disabled={!writable} onReset={() => onResetField?.('avatarStyle')} />
          <AvatarStyleCards value={avatarStyle} disabled={!writable} t={t} onChange={next => onAvatarStyleChange?.(next)} />
        </> : null}
        {showAudioResponse && (open || search !== null) && !hide('settings.audioResponse') ? <>
          <SettingFieldHeading label={t('settings.audioResponseEffects')} disabled={!writable} overridden={fieldOverridden('audioResponseStyle')} resettable overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')} onReset={() => onResetField?.('audioResponseStyle')} />
          <CaptionVisualPicker label={t('settings.audioResponseEffects')} hideLabel value={audioResponseStyle} disabled={!writable} onChange={next => onAudioResponseStyleChange?.(next)} />
        </> : null}
        {customizeReadAloudWave && (open || search !== null) && !hide('settings.readAloudWave') ? <>
          <SettingFieldHeading label={t('settings.readAloudWaveEffects')} disabled={!writable} overridden={fieldOverridden('readAloudWaveStyle')} resettable overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')} onReset={() => onResetField?.('readAloudWaveStyle')} />
          <ReadAloudWaveCards value={readAloudWaveStyle} disabled={!writable} rainbow={readAloudWaveRainbow} t={t} onChange={next => onReadAloudWaveStyleChange?.(next)} />
        </> : null}
      </div> : null}
      {enabled ? <div className="xmimo-tts-sound-layout">
        <div className="xmimo-tts-sound-scope-section" hidden={hide('soundScope')}>
          <span>{t('settings.soundEffectsScope')}</span>
          <SegmentedControl
            id="xmimo-tts-sound-scope" value={scope} label={t('settings.soundEffectsScope')} disabled={!writable}
            onChange={onScopeChange} className="xmimo-tts-settings-segmented xmimo-tts-sound-scope"
            options={SOUND_EFFECTS_SCOPES.map(value => ({ value, label: t(value === 'all' ? 'settings.soundEffectsOn' : value === 'click' ? 'settings.soundEffectsClickOnly' : 'settings.soundEffectsTaskOnly') }))}
          />
        </div>
        <label className="xmimo-tts-sound-volume" hidden={hide('soundVolume')}>
          <span>{t('settings.soundEffectsVolume')}</span>
          <LensSlider value={volume} label={t('settings.soundEffectsVolume')} minimal={minimal} disabled={!writable || !enabled} commitOnEnd onChange={onVolumeChange} onPreviewChange={controller.setVolume} onInteractionCancel={() => controller.setVolume(volume)} onInteractionEnd={() => controller.previewVolume()} />
        </label>
        <div className="xmimo-tts-sound-pack" hidden={hide('soundPack')}>
          <span id="xmimo-tts-sound-pack-label">{t('settings.soundEffectsPack')}</span>
          <div className="xmimo-tts-sound-pack-grid" role="radiogroup" aria-labelledby="xmimo-tts-sound-pack-label">
            {SOUND_PACKS.map((option, index) => <button
              key={option} ref={node => { packOptionRefs.current[index] = node }} type="button" role="radio"
              data-xmimo-sound-pack-option="true" style={{ '--xmimo-sound-pack-accent': SOUND_PACK_COLORS[option] } as CSSProperties}
              aria-checked={pack === option} tabIndex={pack === option ? 0 : -1}
              className={`xmimo-tts-sound-pack-option${pack === option ? ' xmimo-tts-sound-pack-option-selected' : ''}`}
              disabled={!writable || !enabled} onClick={() => selectPack(option)} onKeyDown={event => handlePackKeyDown(event, index)}
            >
              <SoundPackIcon pack={option} /><span className="xmimo-tts-sound-pack-name">{option}</span>
            </button>)}
          </div>
        </div>
        <div className="xmimo-tts-sound-preview-section" hidden={hide('soundPreview')}>
          <span id="xmimo-tts-sound-preview-label">{t('settings.soundEffectsPreviewLabel')}</span>
          <div className="xmimo-tts-sound-previews" role="group" aria-labelledby="xmimo-tts-sound-preview-label">
            {PREVIEW_CUES.map(cue => <button key={cue} type="button" data-xmimo-sound-preview="true" disabled={!enabled} aria-label={previewLabel(cue)} onClick={() => controller.preview(cue)}>
              <SoundEffectIcon cue={cue} /><span>{previewLabel(cue)}</span>
            </button>)}
          </div>
        </div>
      </div> : null}
      {!writable ? <small>{t('settings.readOnly')}</small> : null}
    </div>
  </CollapsibleModule>
}
