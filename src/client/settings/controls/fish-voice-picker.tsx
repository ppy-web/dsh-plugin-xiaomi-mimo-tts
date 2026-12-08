import type { ReactElement } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { FISH_VOICE_CATALOG } from '../../../types/providers.js'
import type { Translate } from '../../localization.js'
import { VoicePresetPicker, toVoicePickerPreset } from './built-in-voice-picker.js'
import type { VoicePickerPreset } from './built-in-voice-picker.js'
import { VoiceAvatar } from './voice-avatar.js'
import { VoiceIdInput } from './voice-id-input.js'

const CUSTOM_VOICE = '__custom__'
const FISH_PRESETS: readonly VoicePickerPreset[] = FISH_VOICE_CATALOG.map(voice => toVoicePickerPreset(
  voice,
  <VoiceAvatar voice={{ provider: 'fish', id: voice.value }} label={voice.name} />,
))

export function FishVoicePicker({ value, disabled, t, onChange }: { value: string; disabled: boolean; t: Translate; onChange: (value: string) => void }): ReactElement {
  const trimmed = value.trim()
  const known = trimmed === '' || FISH_VOICE_CATALOG.has(trimmed)
  const [custom, setCustom] = useState(!known)
  useEffect(() => { if (known) setCustom(false) }, [known])
  const customSelected = custom || !known
  const customLabel = t('settings.fishCustomVoice')
  const customHint = t('settings.fishCustomVoiceHint')
  const customVoiceId = known || !trimmed ? '' : trimmed
  const presets = useMemo<readonly VoicePickerPreset[]>(() => [
    {
      id: CUSTOM_VOICE, value: CUSTOM_VOICE, label: customLabel, summary: customHint, fullWidth: true,
      avatar: <VoiceAvatar voice={customVoiceId ? { provider: 'fish', id: customVoiceId } : undefined} label={customLabel} fallback="+" />,
    },
    ...FISH_PRESETS,
  ], [customLabel, customHint, customVoiceId])
  return <div className="xmimo-tts-breeze-voice-picker">
    <VoicePresetPicker presets={presets} label={t('settings.voice')} value={customSelected ? CUSTOM_VOICE : trimmed} disabled={disabled} onChange={next => {
      if (next === CUSTOM_VOICE) setCustom(true); else { setCustom(false); onChange(next) }
    }} />
    {customSelected ? <VoiceIdInput kind="fish" value={value} disabled={disabled} label={t('settings.fishVoiceHint')} historyLabel={t('settings.fishVoiceHistory')} t={t} onChange={onChange} /> : trimmed ? <small>{trimmed}</small> : null}
  </div>
}
