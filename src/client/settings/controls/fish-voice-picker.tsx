import type { ReactElement } from 'react'
import { useEffect, useState } from 'react'
import { FISH_VOICE_PRESETS } from '../../../types/providers.js'
import type { Translate } from '../../localization.js'
import { VoicePresetPicker } from './built-in-voice-picker.js'
import type { VoicePickerPreset } from './built-in-voice-picker.js'
import { VoiceAvatar } from './voice-avatar.js'
import { VoiceIdInput } from './voice-id-input.js'

const CUSTOM_VOICE = '__custom__'

export function FishVoicePicker({ value, disabled, t, onChange }: {
  value: string
  disabled: boolean
  t: Translate
  onChange: (value: string) => void
}): ReactElement {
  const trimmed = value.trim()
  const known = trimmed === '' || FISH_VOICE_PRESETS.some(item => item.value === trimmed)
  const [custom, setCustom] = useState(!known)
  useEffect(() => { if (known) setCustom(false) }, [known])
  const customSelected = custom || !known
  const customLabel = t('settings.fishCustomVoice')
  const defaultLabel = t('settings.fishDefaultVoice')
  const presets: VoicePickerPreset[] = [
    {
      id: CUSTOM_VOICE,
      value: CUSTOM_VOICE,
      label: customLabel,
      summary: t('settings.fishCustomVoiceHint'),
      fullWidth: true,
      avatar: <VoiceAvatar voice={known || !trimmed ? undefined : { provider: 'fish', id: trimmed }} label={customLabel} fallback="+" />,
    },
    {
      id: '__default__',
      value: '',
      label: defaultLabel,
      summary: t('settings.fishDefaultVoiceHint'),
      avatar: <VoiceAvatar label={defaultLabel} fallback="F" />,
    },
    ...FISH_VOICE_PRESETS.map(voice => ({
      id: voice.value,
      value: voice.value,
      label: voice.name,
      summary: voice.language,
      avatar: <VoiceAvatar voice={{ provider: 'fish', id: voice.value }} label={voice.name} />,
    })),
  ]
  return <div className="xmimo-tts-breeze-voice-picker">
    <VoicePresetPicker presets={presets} label={t('settings.voice')} value={customSelected ? CUSTOM_VOICE : trimmed} disabled={disabled} onChange={next => {
      if (next === CUSTOM_VOICE) setCustom(true)
      else { setCustom(false); onChange(next) }
    }} />
    {customSelected ? <VoiceIdInput kind="fish" value={value} disabled={disabled} label={t('settings.fishVoiceHint')} historyLabel={t('settings.fishVoiceHistory')} t={t} onChange={onChange} /> : trimmed ? <small>{trimmed}</small> : null}
  </div>
}
