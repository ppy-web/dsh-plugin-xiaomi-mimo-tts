import type { ReactElement } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { BREEZE_VOICE_CATALOG } from '../../../types/providers.js'
import type { Translate } from '../../localization.js'
import { VoicePresetPicker, toVoicePickerPreset } from './built-in-voice-picker.js'
import type { VoicePickerPreset } from './built-in-voice-picker.js'
import { VoiceAvatar } from './voice-avatar.js'
import { VoiceIdInput } from './voice-id-input.js'

const CUSTOM_VOICE = '__custom__'
const BREEZE_PRESETS: readonly VoicePickerPreset[] = BREEZE_VOICE_CATALOG.map(voice => toVoicePickerPreset(
  voice,
  <VoiceAvatar voice={{ provider: 'breeze', id: voice.value }} label={voice.name} />,
))

export function BreezeVoicePicker({ value, disabled, t, onChange }: { value: string; disabled: boolean; t: Translate; onChange: (value: string) => void }): ReactElement {
  const known = BREEZE_VOICE_CATALOG.has(value)
  const [custom, setCustom] = useState(!known)
  useEffect(() => { if (known) setCustom(false) }, [known])
  const customSelected = custom || !known
  const customLabel = t('settings.breezeCustomVoice')
  const customHint = t('settings.breezeCustomVoiceHint')
  const customVoiceId = known ? '' : value
  const presets = useMemo<readonly VoicePickerPreset[]>(() => [
    {
      id: CUSTOM_VOICE, value: CUSTOM_VOICE, label: customLabel, summary: customHint, fullWidth: true,
      avatar: <VoiceAvatar voice={customVoiceId ? { provider: 'breeze', id: customVoiceId } : undefined} label={customLabel} fallback="+" />,
    },
    ...BREEZE_PRESETS,
  ], [customLabel, customHint, customVoiceId])
  return <div className="xmimo-tts-breeze-voice-picker">
    <VoicePresetPicker presets={presets} label={t('settings.voice')} value={customSelected ? CUSTOM_VOICE : value} disabled={disabled} onChange={next => {
      if (next === CUSTOM_VOICE) setCustom(true); else { setCustom(false); onChange(next) }
    }} />
    {customSelected ? <VoiceIdInput kind="breeze" value={value} disabled={disabled} label={t('settings.breezeVoiceHint')} historyLabel={t('settings.breezeVoiceHistory')} t={t} onChange={onChange} /> : <small>{value}</small>}
  </div>
}
