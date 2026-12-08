import type { KeyboardEvent as ReactKeyboardEvent, ReactElement } from 'react'
import { memo, useCallback, useId, useRef } from 'react'
import { IconChevronDownOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { BuiltinVoice, VoiceDisplayMeta, VoiceGender } from '../../shared.js'
import { XIAOMI_VOICE_CATALOG } from '../../shared.js'
import { usePresetDropdown } from './use-preset-dropdown.js'
import { VoiceAvatar } from './voice-avatar.js'

export interface VoicePickerPreset {
  id: string
  value: string
  label: string
  summary: string
  gender?: VoiceGender | undefined
  languageBadge?: string | undefined
  ageBadge?: string | undefined
  avatar: ReactElement
  fullWidth?: boolean | undefined
}

export function toVoicePickerPreset(voice: BuiltinVoice, avatar: ReactElement, meta?: VoiceDisplayMeta): VoicePickerPreset {
  const display = meta ?? voice.toDisplayMeta()
  return {
    id: voice.id,
    value: voice.value,
    label: voice.name,
    summary: display.description,
    gender: display.gender,
    languageBadge: display.languageBadge,
    ageBadge: display.ageBadge,
    avatar,
  }
}

export function VoiceGenderIcon({ gender }: { gender: VoiceGender }): ReactElement {
  const isFemale = gender === 'female'
  return <span
    className={`xmimo-tts-voice-gender xmimo-tts-voice-gender-${gender}`}
    title={isFemale ? '女性' : '男性'}
    aria-label={isFemale ? '女性' : '男性'}
  >
    {isFemale
      ? <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="6" r="3.6" /><path d="M8 9.6v4.6M5.8 12.1h4.4" /></svg>
      : <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.6" cy="9.4" r="3.6" /><path d="M9.2 6.8 13.4 2.6M10.1 2.6h3.3v3.3" /></svg>}
  </span>
}

export const VoiceOptionCopy = memo(function VoiceOptionCopy({ label, summary, gender, languageBadge, ageBadge, minimal = false }: {
  label: string
  summary: string
  gender?: VoiceGender | undefined
  languageBadge?: string | undefined
  ageBadge?: string | undefined
  minimal?: boolean | undefined
}): ReactElement {
  return <span className="xmimo-tts-builtin-voice-copy">
    <span className="xmimo-tts-builtin-voice-heading">
      <strong title={label}>{label}</strong>
      {gender ? <VoiceGenderIcon gender={gender} /> : null}
      {!minimal && (languageBadge || ageBadge) ? <span className="xmimo-tts-builtin-voice-badges">
        {languageBadge ? <span className="xmimo-tts-voice-badge xmimo-tts-voice-badge-lang">{languageBadge}</span> : null}
        {ageBadge ? <span className="xmimo-tts-voice-badge xmimo-tts-voice-badge-age">{ageBadge}</span> : null}
      </span> : null}
    </span>
    <small title={summary}>{summary}</small>
  </span>
})

const VoicePresetOption = memo(function VoicePresetOption({ preset, index, selected, disabled, minimal, onRef, onChoose, onKeyDown }: {
  preset: VoicePickerPreset
  index: number
  selected: boolean
  disabled: boolean
  minimal: boolean
  onRef: (index: number, node: HTMLButtonElement | null) => void
  onChoose: (value: string) => void
  onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => void
}): ReactElement {
  return <button
    ref={(node) => { onRef(index, node) }}
    type="button"
    role="option"
    aria-selected={selected}
    disabled={disabled}
    className={`xmimo-tts-builtin-voice-option${selected ? ' xmimo-tts-builtin-voice-option-selected' : ''}${preset.fullWidth ? ' xmimo-tts-builtin-voice-option-custom' : ''}`}
    onClick={() => { onChoose(preset.value) }}
    onKeyDown={(event) => { onKeyDown(event, index) }}
  >
    {!minimal && selected ? <SelectedCheck /> : null}
    {minimal ? null : preset.avatar}
    <VoiceOptionCopy label={preset.label} summary={preset.summary} gender={preset.gender} languageBadge={preset.languageBadge} ageBadge={preset.ageBadge} minimal={minimal} />
  </button>
})

const BUILT_IN_PRESETS: VoicePickerPreset[] = XIAOMI_VOICE_CATALOG.map(voice => toVoicePickerPreset(
  voice,
  <VoiceAvatar voice={{ provider: 'xiaomi', id: voice.value }} label={voice.name} />,
))

function SelectedCheck(): ReactElement {
  return <svg className="xmimo-tts-builtin-voice-check" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" /><path d="m4.8 8.1 2 2 4.4-4.5" /></svg>
}

interface BuiltInVoicePickerProps { value: string; disabled: boolean; label: string; minimal?: boolean; onChange: (value: string) => void }

export function BuiltInVoicePicker({ value, disabled, label, minimal = false, onChange }: BuiltInVoicePickerProps): ReactElement {
  return <VoicePresetPicker value={value} disabled={disabled} label={label} minimal={minimal} onChange={onChange} presets={BUILT_IN_PRESETS} />
}

export function VoicePresetPicker({ value, disabled, label, minimal = false, onChange, presets }: BuiltInVoicePickerProps & { presets: readonly VoicePickerPreset[] }): ReactElement {
  const { open, setOpen, rootRef } = usePresetDropdown(minimal, disabled)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])
  const listboxId = useId()
  const selectedIndex = presets.findIndex((preset) => preset.value === value)
  const selected = presets[selectedIndex < 0 ? 0 : selectedIndex]!
  const focusOption = useCallback((index: number): void => { const normalized = (index + presets.length) % presets.length; requestAnimationFrame(() => optionRefs.current[normalized]?.focus()) }, [presets.length])
  const choose = useCallback((next: string): void => { onChange(next); if (minimal) return; setOpen(false); requestAnimationFrame(() => triggerRef.current?.focus()) }, [onChange, minimal, setOpen])
  const setOptionRef = useCallback((index: number, node: HTMLButtonElement | null): void => { optionRefs.current[index] = node }, [])
  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); focusOption(selectedIndex < 0 ? 0 : selectedIndex) } else if (event.key === 'Home') { event.preventDefault(); setOpen(true); focusOption(0) } else if (event.key === 'End') { event.preventDefault(); setOpen(true); focusOption(presets.length - 1) }
  }
  const handleOptionKeyDown = useCallback((event: ReactKeyboardEvent<HTMLButtonElement>, index: number): void => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { event.preventDefault(); focusOption(index + 1) } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { event.preventDefault(); focusOption(index - 1) } else if (event.key === 'Home') { event.preventDefault(); focusOption(0) } else if (event.key === 'End') { event.preventDefault(); focusOption(presets.length - 1) } else if (event.key === 'Escape') { event.preventDefault(); setOpen(false); triggerRef.current?.focus() } else if (event.key === 'Tab') { setOpen(false) }
  }, [focusOption, presets.length, setOpen])
  return <div className="xmimo-tts-builtin-voice-picker" ref={rootRef}>
    {!minimal ? <button
      ref={triggerRef}
      type="button"
      className="xmimo-tts-builtin-voice-trigger"
      disabled={disabled}
      aria-label={label}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={open ? listboxId : undefined}
      onClick={() => { setOpen((current) => !current) }}
      onKeyDown={handleTriggerKeyDown}
    >
      {selected.avatar}
      <VoiceOptionCopy label={selected.label} summary={selected.summary} gender={selected.gender} languageBadge={selected.languageBadge} ageBadge={selected.ageBadge} />
      {minimal
        ? <span className="xmimo-tts-voice-picker-text-caret" aria-hidden="true">⌄</span>
        : <IconChevronDownOutlineMedium className={open ? 'xmimo-tts-voice-picker-chevron xmimo-tts-voice-picker-chevron-open' : 'xmimo-tts-voice-picker-chevron'} size={14} />}
    </button> : null}
    {(minimal || open) ? <div id={listboxId} className="xmimo-tts-builtin-voice-menu" role="listbox" aria-label={label}>
      {presets.map((preset, index) => <VoicePresetOption
        key={preset.id}
        preset={preset}
        index={index}
        selected={preset.value === value}
        disabled={disabled}
        minimal={minimal}
        onRef={setOptionRef}
        onChoose={choose}
        onKeyDown={handleOptionKeyDown}
      />)}
    </div> : null}
  </div>
}
