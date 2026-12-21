import { Button, SegmentedControl, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useId, useRef } from 'react'
import { LuAudioLines, LuCaptions, LuHeadphones, LuOrbit, LuRainbow, LuSparkles, LuUserRound, LuVolume2 } from 'react-icons/lu'
import { FieldInfo } from './controls/field-info.js'
import { resolveSoundEffectsScope, SOUND_PACKS, SOUND_EFFECTS_SCOPES, TTS_SOUND_EFFECTS_CHARACTER_ASSET_ROUTE, TTS_WORKBENCH_ART } from '../shared.js'
import { hostRoute } from '../host-route.js'
import type { SoundEffectsScope, SoundPack } from '../shared.js'
import type { LocaleKey, Translate } from '../localization.js'
import { CaptionVisualPicker } from '../conversation/caption-visual.js'
import { AvatarStyleCards } from './controls/avatar-style-cards.js'
import { ReadAloudWaveCards } from './controls/read-aloud-wave-cards.js'
import { LensSlider } from './controls/lens-slider.js'
import { SettingFieldHeading } from './field-heading.js'
import type { SoundEffectsController, SoundCue } from '../sound-effects/types.js'
import { QuickSwitches } from './workbench-controls.js'
import type { SwitchModuleProps } from './switch-module.js'
import { SoundEffectIcon } from '../sound-effects/sound-effect-icon.js'
import { SoundPackIcon } from '../sound-effects/sound-pack-icon.js'
import { useSettingsSearch } from './settings-search-context.js'
import type { SettingField, SettingsValues } from './types.js'
export const PERSONALIZATION_FIELDS = ['showHoloCards', 'showAvatarStyle', 'avatarStyle', 'showReadingCaptions', 'showAudioResponse', 'audioResponseStyle', 'customizeReadAloudWave', 'readAloudWaveStyle', 'readAloudWaveRainbow'] as const satisfies readonly SettingField[]
export type PersonalizationField = typeof PERSONALIZATION_FIELDS[number]

const DISPLAY_OPTIONS = [
  ['showHoloCards', 'holoCards', 'settings.holoCardsTitle', 'settings.holoCardsHint', LuSparkles],
  ['showAvatarStyle', 'avatarStyle', 'settings.avatarStyle', 'settings.avatarStyleHint', LuUserRound],
  ['showReadingCaptions', 'settings.readingCaptions', 'settings.readingCaptions', 'settings.readingCaptionsHint', LuCaptions],
  ['showAudioResponse', 'settings.audioResponse', 'settings.audioResponse', 'settings.audioResponseHint', LuOrbit],
  ['customizeReadAloudWave', 'settings.readAloudWave', 'settings.readAloudWave', 'settings.readAloudWaveHint', LuAudioLines],
  ['readAloudWaveRainbow', 'settings.readAloudWaveRainbow', 'settings.readAloudWaveRainbowLabel', 'settings.readAloudWaveRainbowHint', LuRainbow],
] as const

interface DisplayProps {
  t: Translate
  draft: Pick<SettingsValues, PersonalizationField>
  overrides: readonly SettingField[]
  minimal: boolean
  writable: boolean
  change<K extends PersonalizationField>(field: K, value: SettingsValues[K]): void
  resetField(field: PersonalizationField): void
}

const STYLE_OPTIONS = DISPLAY_OPTIONS.slice(0, 2)
const FEEDBACK_OPTIONS = DISPLAY_OPTIONS.slice(2)

function DisplayPreviewCard({ t, draft, minimal }: Pick<DisplayProps, 't' | 'draft' | 'minimal'>) {
  const orbIndex = draft.audioResponseStyle === 'siri-wave-line' ? 1 : draft.audioResponseStyle === 'siri-sheet' ? 2 : 0
  const waveIndex = draft.readAloudWaveStyle === 'stagger' ? 1 : draft.readAloudWaveStyle === 'dots' ? 2 : draft.readAloudWaveStyle === 'wave' ? 3 : 0
  const backdrop = minimal ? undefined : {
    backgroundImage: `linear-gradient(rgb(23 27 43 / 0%), rgb(27 31 56 / 22%)), light-dark(url("${hostRoute(TTS_WORKBENCH_ART.coast[0])}"), url("${hostRoute(TTS_WORKBENCH_ART.coast[1])}"))`,
  }
  return <section className="xmimo-work-panel xmimo-work-look-demo" aria-label={t('workbench.lookPreview')}>
    <div className="xmimo-work-look-demo-head">
      <strong><LuHeadphones size={16} aria-hidden="true" /><span>{t('workbench.lookPreview')}</span></strong>
    </div>
    <div className="xmimo-work-sample-screen" data-minimal={minimal || undefined} style={backdrop}>
      <div className="xmimo-work-sample-talk">
        <div className="xmimo-work-preview-bubble">
          {draft.showAudioResponse && <div className={`xmimo-work-orb o${orbIndex}`} aria-hidden="true"><i /><b /></div>}
          {draft.showReadingCaptions && <b>{t('workbench.lookPreviewSample')}</b>}
        </div>
        <div className="xmimo-work-read-sample">
          <span>{t('workbench.lookPreviewTitle')}</span>
          {draft.customizeReadAloudWave
            ? <div className={`xmimo-work-bars type${waveIndex}${draft.readAloudWaveRainbow ? ' rainbow' : ''}`} aria-hidden="true">
              {Array.from({ length: waveIndex === 3 ? 19 : 7 }, (_, n) => (
                <i key={n} style={{ '--n': n, '--h': `${7 + Math.abs(Math.sin((n + 1) * (waveIndex === 3 ? 0.32 : 1.35))) * 21}px` } as React.CSSProperties} />
              ))}
            </div>
            : <LuVolume2 size={17} aria-hidden="true" />}
        </div>
      </div>
    </div>
  </section>
}

export function DisplayPanel({ t, draft, writable, minimal, overrides, change, resetField, split = false }: DisplayProps & { split?: boolean }) {
  const { hide } = useSettingsSearch()
  const { showAvatarStyle, avatarStyle, showAudioResponse, audioResponseStyle, customizeReadAloudWave, readAloudWaveStyle, readAloudWaveRainbow } = draft
  const fieldOverridden = (field: PersonalizationField) => overrides.includes(field)
  const renderRows = (list: readonly typeof DISPLAY_OPTIONS[number][]) => list
    .filter(([field, key]) => !(minimal && field === 'showHoloCards') && !hide(key))
    .map(([field, key, title, hint, Icon]) => <div key={key} className="xmimo-work-row">
      {!minimal && <Icon size={18} data-active={draft[field]} aria-hidden="true" />}
      <span>{t(title)}<FieldInfo label={t(title)} text={t(hint)} /></span>
      <Switch checked={draft[field]} disabled={!writable} label={t(title)} onChange={next => change(field, next)} />
    </div>)
  const styleRows = STYLE_OPTIONS.filter(([field, key]) => !(minimal && field === 'showHoloCards') && !hide(key))
  const feedbackRows = FEEDBACK_OPTIONS.filter(([, key]) => !hide(key))
  if (!styleRows.length && !feedbackRows.length) return null
  const styleChanged = styleRows.map(([field]) => field).filter(fieldOverridden)
  const feedbackChanged = feedbackRows.map(([field]) => field).filter(fieldOverridden)

  if (!split) {
    const changed = [...styleChanged, ...feedbackChanged]
    return <section className="xmimo-work-panel xmimo-work-display">
      <h2><SettingFieldHeading label={t('workbench.caption')} overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')}
        overridden={changed.length > 0} resettable disabled={!writable} onReset={() => changed.forEach(resetField)} /></h2>
      {renderRows(DISPLAY_OPTIONS)}
      {showAvatarStyle && !hide('avatarStyle') ? <>
        <SettingFieldHeading label={t('settings.avatarStyle')} overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')} overridden={fieldOverridden('avatarStyle')} resettable disabled={!writable} onReset={() => resetField('avatarStyle')} />
        <AvatarStyleCards value={avatarStyle} disabled={!writable} t={t} onChange={next => change('avatarStyle', next)} />
      </> : null}
      {showAudioResponse && !hide('settings.audioResponse') ? <>
        <SettingFieldHeading label={t('settings.audioResponseEffects')} disabled={!writable} overridden={fieldOverridden('audioResponseStyle')} resettable overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')} onReset={() => resetField('audioResponseStyle')} />
        <CaptionVisualPicker label={t('settings.audioResponseEffects')} hideLabel value={audioResponseStyle} disabled={!writable} onChange={next => change('audioResponseStyle', next)} />
      </> : null}
      {customizeReadAloudWave && !hide('settings.readAloudWave') ? <>
        <SettingFieldHeading label={t('settings.readAloudWaveEffects')} disabled={!writable} overridden={fieldOverridden('readAloudWaveStyle')} resettable overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')} onReset={() => resetField('readAloudWaveStyle')} />
        <ReadAloudWaveCards value={readAloudWaveStyle} disabled={!writable} rainbow={readAloudWaveRainbow} t={t} onChange={next => change('readAloudWaveStyle', next)} />
      </> : null}
    </section>
  }

  return <div className="xmimo-work-columns xmimo-work-even xmimo-work-appearance">
    <div className="xmimo-work-stack">
      {styleRows.length > 0 && <section className="xmimo-work-panel xmimo-work-display">
        <h2><SettingFieldHeading label={t('workbench.styleGroup')} overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')}
          overridden={styleChanged.length > 0} resettable disabled={!writable} onReset={() => styleChanged.forEach(resetField)} /></h2>
        {renderRows(STYLE_OPTIONS)}
        {showAvatarStyle && !hide('avatarStyle') ? <>
          <SettingFieldHeading label={t('settings.avatarStyle')} overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')} overridden={fieldOverridden('avatarStyle')} resettable disabled={!writable} onReset={() => resetField('avatarStyle')} />
          <AvatarStyleCards value={avatarStyle} disabled={!writable} t={t} onChange={next => change('avatarStyle', next)} />
        </> : null}
      </section>}
      <DisplayPreviewCard t={t} draft={draft} minimal={minimal} />
    </div>
    {feedbackRows.length > 0 && <section className="xmimo-work-panel xmimo-work-display">
      <h2><SettingFieldHeading label={t('workbench.feedbackGroup')} overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')}
        overridden={feedbackChanged.length > 0} resettable disabled={!writable} onReset={() => feedbackChanged.forEach(resetField)} /></h2>
      {renderRows(FEEDBACK_OPTIONS)}
      {showAudioResponse && !hide('settings.audioResponse') ? <>
        <SettingFieldHeading label={t('settings.audioResponseEffects')} disabled={!writable} overridden={fieldOverridden('audioResponseStyle')} resettable overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')} onReset={() => resetField('audioResponseStyle')} />
        <CaptionVisualPicker label={t('settings.audioResponseEffects')} hideLabel value={audioResponseStyle} disabled={!writable} onChange={next => change('audioResponseStyle', next)} />
      </> : null}
      {customizeReadAloudWave && !hide('settings.readAloudWave') ? <>
        <SettingFieldHeading label={t('settings.readAloudWaveEffects')} disabled={!writable} overridden={fieldOverridden('readAloudWaveStyle')} resettable overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')} onReset={() => resetField('readAloudWaveStyle')} />
        <ReadAloudWaveCards value={readAloudWaveStyle} disabled={!writable} rainbow={readAloudWaveRainbow} t={t} onChange={next => change('readAloudWaveStyle', next)} />
      </> : null}
    </section>}
  </div>
}

export interface SoundEffectsPanelProps {
  switches: SwitchModuleProps
  controller: SoundEffectsController
  draft: Pick<SettingsValues, 'soundEnabled' | 'soundVolume' | 'soundPack' | 'taskSounds' | 'clickSounds'>
  onScopeChange(scope: SoundEffectsScope): void
  onVolumeChange(volume: number): void
  onPackChange(pack: SoundPack): void
}

const PREVIEW_CUES = ['start', 'complete', 'success', 'error', 'notification', 'press', 'select', 'toggle-on', 'toggle-off', 'send', 'open', 'close', 'delete', 'stop', 'queued'] as const satisfies readonly SoundCue[]

export function SoundEffectsPanel({ switches, controller, draft, onScopeChange, onVolumeChange, onPackChange }: SoundEffectsPanelProps) {
  const { t, writable } = switches
  const { soundEnabled: enabled, soundVolume: volume, soundPack: pack, taskSounds, clickSounds } = draft
  const { hide } = useSettingsSearch()
  const id = useId()
  const packOptionRefs = useRef<Array<HTMLButtonElement | null>>([])
  const scope = resolveSoundEffectsScope(taskSounds, clickSounds)
  const selectPack = (nextPack: typeof SOUND_PACKS[number]): void => {
    if (!writable || !enabled) return
    if (nextPack === pack) { controller.preview('press'); return }
    controller.update({ enabled, volume, pack: nextPack, taskSounds, clickSounds })
    onPackChange(nextPack)
    controller.play('press')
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
  if (hide('soundEnabled', 'soundScope', 'soundVolume', 'soundPack', 'soundPreview')) return null
  return <section className="xmimo-work-panel xmimo-tts-sound-effects">
    <h2>{t('workbench.sound')}</h2>
    <QuickSwitches settings={switches} only="soundEnabled" />
    {enabled ? <div className="xmimo-tts-sound-layout">
      <div className="xmimo-tts-sound-scope-section" hidden={hide('soundScope')}>
        <span>{t('settings.soundEffectsScope')}</span>
        <SegmentedControl
          id={id + '-scope'} value={scope} label={t('settings.soundEffectsScope')} disabled={!writable}
          onChange={onScopeChange} className="xmimo-tts-settings-segmented xmimo-tts-sound-scope"
          options={SOUND_EFFECTS_SCOPES.map(value => ({ value, label: t(value === 'all' ? 'settings.soundEffectsOn' : value === 'click' ? 'settings.soundEffectsClickOnly' : 'settings.soundEffectsTaskOnly') }))}
        />
      </div>
      <label className="xmimo-tts-sound-volume" hidden={hide('soundVolume')}>
        <span>{t('settings.soundEffectsVolume')}</span>
        <LensSlider minimal={switches.minimal} value={volume} label={t('settings.soundEffectsVolume')} disabled={!writable || !enabled} commitOnEnd onChange={onVolumeChange} onPreviewChange={controller.setVolume} onInteractionCancel={() => controller.setVolume(volume)} onInteractionEnd={() => controller.previewVolume()} />
      </label>
      <div className="xmimo-tts-sound-pack" hidden={hide('soundPack')}>
        <span id={id + '-pack'}>{t('settings.soundEffectsPack')}</span>
        <div className="xmimo-tts-sound-pack-grid" role="radiogroup" aria-labelledby={id + '-pack'}>
          {SOUND_PACKS.map((option, index) => <Button variant="outline"
            key={option} ref={node => { packOptionRefs.current[index] = node }} type="button" role="radio"
            data-xmimo-sound-pack-option="true"
            aria-checked={pack === option} tabIndex={pack === option ? 0 : -1}
            className={`xmimo-tts-sound-pack-option${pack === option ? ' xmimo-tts-sound-pack-option-selected' : ''}`}
            disabled={!writable || !enabled} onClick={() => selectPack(option)} onKeyDown={event => handlePackKeyDown(event, index)}
          >
            <SoundPackIcon pack={option} /><span className="xmimo-tts-sound-pack-name">{option}</span>
          </Button>)}
        </div>
      </div>
      <div className="xmimo-tts-sound-preview-section" hidden={hide('soundPreview')}>
        <span id={id + '-preview'}>{t('settings.soundEffectsPreviewLabel')}</span>
        <div className="xmimo-tts-sound-previews" role="group" aria-labelledby={id + '-preview'}>
          {PREVIEW_CUES.map(cue => <Button variant="outline" key={cue} type="button" data-xmimo-sound-preview="true" disabled={!enabled} aria-label={previewLabel(cue)} onClick={() => controller.preview(cue)}>
            <SoundEffectIcon cue={cue} /><span>{previewLabel(cue)}</span>
          </Button>)}
        </div>
      </div>
    </div> : !switches.minimal ? <div className="xmimo-tts-sound-empty">
      <span
        className="xmimo-tts-sound-empty-art"
        style={{ backgroundImage: `url("${hostRoute(TTS_SOUND_EFFECTS_CHARACTER_ASSET_ROUTE)}")` }}
        aria-hidden="true"
      />
      <p>{t('workbench.soundEmptyHint')}</p>
      <Button type="button" variant="outline" size="sm" disabled={!writable} onClick={() => switches.onSoundEnabledChange(true)}>
        {t('workbench.enableSound')}
      </Button>
    </div> : null}
  </section>
}
