import type { ReactElement } from 'react'
import { useMemo } from 'react'
import { FISH_VOICE_CATALOG } from '../../../types/providers.js'
import type { Translate } from '../../localization.js'
import { toVoicePickerPreset } from './built-in-voice-picker.js'
import type { CatalogPreview } from './voice-catalog.js'
import type { VoicePickerPreset } from './built-in-voice-picker.js'
import { VoiceAvatar } from './voice-avatar.js'
import { CUSTOM_VOICE, VoiceIdPicker } from './voice-id-input.js'

const FISH_PRESETS: readonly VoicePickerPreset[] = FISH_VOICE_CATALOG.map(voice => toVoicePickerPreset(
  voice,
  <VoiceAvatar voice={{ provider: 'fish', id: voice.value }} label={voice.name} />,
))

export function FishVoicePicker({ preview, value, disabled, t, onChange }: { preview?: CatalogPreview | undefined; value: string; disabled: boolean; t: Translate; onChange: (value: string) => void }): ReactElement {
  const trimmed = value.trim()
  const known = trimmed === '' || FISH_VOICE_CATALOG.has(trimmed)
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
  return <VoiceIdPicker kind="fish" value={value} disabled={disabled} known={known} preview={preview} presets={presets}
    label={t('settings.fishVoiceHint')} historyLabel={t('settings.fishVoiceHistory')} t={t} onChange={onChange} />
}
