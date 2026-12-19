import type { ReactElement, RefObject } from 'react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { DOUBAO_VOICE_PRESETS } from '../../../doubao-voices.js'
import { BREEZE_VOICE_PRESETS } from '../../../types/providers.js'
import { subscribeVoiceIds, voiceIdRevision, forgetVoiceId, readVoiceIdHistory, readVoiceIdNames, rememberVoiceId, writeVoiceIdHistory, writeVoiceIdNames } from '../voice-id-history.js'
import type { VoiceIdHistoryKind } from '../voice-id-history.js'
import type { Translate } from '../../localization.js'
import { VoiceIdField } from './workbench-input.js'
import { VoiceIdTag } from './voice-id-tag.js'
import { VoicePresetPicker, type VoicePickerPreset } from './built-in-voice-picker.js'
import type { CatalogPreview } from './voice-catalog.js'

const STANDARD_VOICE_NAMES = new Map<string, string>([...DOUBAO_VOICE_PRESETS.map(voice => [voice.value, voice.name] as const), ...BREEZE_VOICE_PRESETS.map(voice => [voice.value, voice.name] as const)])

export const CUSTOM_VOICE = '__custom__'
interface VoiceIdProps {
  kind: VoiceIdHistoryKind
  value: string
  disabled: boolean
  label: string
  historyLabel: string
  t: Translate
  onChange(value: string): void
}

export function VoiceIdPicker({ preview, presets, known, minimal = false, ...field }: VoiceIdProps & {
  preview?: CatalogPreview | undefined
  presets: readonly VoicePickerPreset[]
  known: boolean
  minimal?: boolean
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [manualValue, setManualValue] = useState<string | null>(null)
  const manual = !known || manualValue === field.value
  const preset = field.kind === 'fish' ? field.value.trim() : field.value

  function choose(next: string) {
    if (next === CUSTOM_VOICE) {
      setManualValue(field.value)
      requestAnimationFrame(() => inputRef.current?.select())
    } else {
      setManualValue(null)
      field.onChange(next)
    }
  }
  return <div className="xmimo-tts-voice-id-picker">
    {manual && <VoiceIdInput {...field} fieldRef={inputRef} onChange={next => {
      setManualValue(next)
      field.onChange(next)
    }} />}
    <VoicePresetPicker preview={preview} presets={presets} label={field.t('workbench.voiceLabel')} value={manual ? CUSTOM_VOICE : preset}
      disabled={field.disabled} minimal={minimal} onChange={choose} />
    {!manual && preset && <small>{preset}</small>}
  </div>
}

export function VoiceIdInput({ value, disabled, onChange, kind, label, historyLabel, t, fieldRef }: VoiceIdProps & {
  fieldRef?: RefObject<HTMLInputElement | null>
}): ReactElement {
  const [history, setHistory] = useState(() => readVoiceIdHistory(kind))
  const [names, setNames] = useState(() => readVoiceIdNames(kind))
  const localRef = useRef<HTMLInputElement>(null)
  const inputRef = fieldRef ?? localRef
  const initialValue = useRef(value.trim()); const tagRefs = useRef(new Map<string, HTMLButtonElement>()); const revision = useSyncExternalStore(subscribeVoiceIds, voiceIdRevision, () => 0)
  useEffect(() => { setHistory(readVoiceIdHistory(kind)); setNames(readVoiceIdNames(kind)) }, [kind, revision])
  const remember = (voice: string): void => { const next = rememberVoiceId(readVoiceIdHistory(kind), voice); setHistory(next); writeVoiceIdHistory(kind, next) }
  const remove = (voice: string): void => {
    const index = history.indexOf(voice); const next = history[index + 1] ?? history[index - 1]; const remaining = forgetVoiceId(history, names, voice); setHistory(remaining.history)
    setNames(remaining.names); writeVoiceIdHistory(kind, remaining.history); writeVoiceIdNames(kind, remaining.names)
    requestAnimationFrame(() => { (next ? tagRefs.current.get(next) : inputRef.current)?.focus() })
  }
  return <>
    <VoiceIdField ref={inputRef} value={value} disabled={disabled}
      aria-label={label} placeholder={label} aria-invalid={kind !== 'fish' && !value.trim()}
      onFocus={() => { initialValue.current = value.trim() }}
      onChange={event => onChange(event.target.value)}
      onBlur={() => { if (!disabled && initialValue.current !== value.trim()) remember(value) }}
      onKeyDown={event => { if (!disabled && event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); initialValue.current = value.trim(); remember(value) } }} />
    {history.length > 0 ? <div className="xmimo-tts-voice-id-history" role="group" aria-label={historyLabel}>
      {history.map(voice => {
        const officialName = kind === 'standard' ? STANDARD_VOICE_NAMES.get(voice) : undefined; const remark = Object.hasOwn(names, voice) ? names[voice] ?? '' : ''
        const name = remark.trim() || officialName
        return <VoiceIdTag key={voice} voice={voice} name={name} selected={value.trim() === voice} disabled={disabled} t={t}
          selectRef={element => { if (element) tagRefs.current.set(voice, element); else tagRefs.current.delete(voice) }}
          onSelect={() => { onChange(voice); remember(voice) }}
          onSave={next => { const saved = { ...readVoiceIdNames(kind), [voice]: next.trim() }; setNames(saved); writeVoiceIdNames(kind, saved) }}
          onRemove={() => remove(voice)} />
      })}
    </div> : null}
  </>
}
