import type { ReactElement } from 'react'
import { useMemo } from 'react'
import { BREEZE_VOICE_CATALOG } from '../../../types/providers.js'
import type { Translate } from '../../localization.js'
import { toVoicePickerPreset } from './built-in-voice-picker.js'
import type { CatalogPreview } from './voice-catalog.js'
import type { VoicePickerPreset } from './built-in-voice-picker.js'
import { VoiceAvatar } from './voice-avatar.js'
import { CUSTOM_VOICE, VoiceIdPicker } from './voice-id-input.js'

const BREEZE_PRESETS: readonly VoicePickerPreset[] = BREEZE_VOICE_CATALOG.map(voice => toVoicePickerPreset(
  voice,
  <VoiceAvatar voice={{ provider: 'breeze', id: voice.value }} label={voice.name} />,
))

export function BreezeVoicePicker({ preview, value, disabled, t, onChange }: { preview?: CatalogPreview | undefined; value: string; disabled: boolean; t: Translate; onChange: (value: string) => void }): ReactElement {
  const known = BREEZE_VOICE_CATALOG.has(value)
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
  return <VoiceIdPicker kind="breeze" value={value} disabled={disabled} known={known} preview={preview} presets={presets}
    label={t('settings.breezeVoiceHint')} historyLabel={t('settings.breezeVoiceHistory')} t={t} onChange={onChange} />
}
