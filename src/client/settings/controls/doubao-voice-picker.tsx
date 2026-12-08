import type { ReactElement } from 'react'
import { useMemo, useState } from 'react'
import { DOUBAO_VOICE_CATALOG } from '../../../doubao-voices.js'
import type { Translate } from '../../localization.js'
import { VoicePresetPicker, toVoicePickerPreset } from './built-in-voice-picker.js'
import type { VoicePickerPreset } from './built-in-voice-picker.js'
import { VoiceAvatar } from './voice-avatar.js'
import { VoiceIdInput } from './voice-id-input.js'

const CUSTOM_VOICE = '__custom__'
const MINIMAL_VOICE_IDS = new Set(['zh_female_vv_uranus_bigtts', 'zh_female_xiaohe_uranus_bigtts', 'zh_male_m191_uranus_bigtts', 'zh_male_taocheng_uranus_bigtts'])
const MINIMAL_DOUBAO_VOICES = DOUBAO_VOICE_CATALOG.filter(voice => MINIMAL_VOICE_IDS.has(voice.value))
const DOUBAO_AVATARS = new Map<string, ReactElement>(
  DOUBAO_VOICE_CATALOG.map(voice => [voice.value, <VoiceAvatar voice={{ provider: 'doubao', id: voice.value }} label={voice.name} />]),
)

export function DoubaoVoicePicker({ value, disabled, minimal = false, onChange, t }: { value: string; disabled: boolean; minimal?: boolean; onChange: (value: string) => void; t: Translate }): ReactElement {
  const [custom, setCustom] = useState(!DOUBAO_VOICE_CATALOG.has(value))
  const voices = minimal ? MINIMAL_DOUBAO_VOICES : DOUBAO_VOICE_CATALOG.items
  const known = voices.some(voice => voice.matches(value))
  const customLabel = t('settings.doubaoCustomVoice')
  const customHint = t('settings.doubaoCustomVoiceHint')
  const customVoiceId = known ? '' : value
  const presets = useMemo<readonly VoicePickerPreset[]>(() => [{
    id: CUSTOM_VOICE, value: CUSTOM_VOICE, label: customLabel, summary: customHint, fullWidth: true,
    avatar: <VoiceAvatar voice={customVoiceId ? { provider: 'doubao', id: customVoiceId } : undefined} label={customLabel} fallback="+" />,
  }, ...voices.map(voice => {
    const sceneLabel = t(voice.scene === '角色' ? 'settings.doubaoVoiceSceneRole' : voice.scene === '配音' ? 'settings.doubaoVoiceSceneDubbing' : voice.scene === '阅读' ? 'settings.doubaoVoiceSceneReading' : 'settings.doubaoVoiceSceneGeneral')
    return toVoicePickerPreset(
      voice,
      DOUBAO_AVATARS.get(voice.value)!,
      voice.toDisplayMeta(sceneLabel),
    )
  })], [voices, t, customLabel, customHint, customVoiceId])
  return <div className="xmimo-tts-doubao-voice-picker">
    <VoicePresetPicker presets={presets} label={t('settings.voice')} value={custom || !known ? CUSTOM_VOICE : value} disabled={disabled} minimal={minimal} onChange={next => {
      if (next === CUSTOM_VOICE) setCustom(true); else { setCustom(false); onChange(next) }
    }} />
    {custom || !known ? <VoiceIdInput kind="standard" value={value} disabled={disabled} label={t('settings.doubaoVoiceId')} historyLabel={t('settings.doubaoStandardVoiceHistory')} t={t} onChange={onChange} /> : <small>{value}</small>}
  </div>
}
