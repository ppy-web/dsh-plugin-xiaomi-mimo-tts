import type { ReactElement } from 'react'
import { useMemo } from 'react'
import { DOUBAO_V3_MODEL, type DoubaoTtsModel } from '../../../types/providers.js'
import { DOUBAO_VOICE_CATALOG, DOUBAO_V3_VOICE_CATALOG } from '../../../doubao-voices.js'
import type { Translate } from '../../localization.js'
import { toVoicePickerPreset } from './built-in-voice-picker.js'
import type { CatalogPreview } from './voice-catalog.js'
import type { VoicePickerPreset } from './built-in-voice-picker.js'
import { VoiceAvatar } from './voice-avatar.js'
import { CUSTOM_VOICE, VoiceIdPicker } from './voice-id-input.js'

const MINIMAL_VOICE_IDS = new Set(['zh_female_vv_uranus_bigtts', 'zh_female_xiaohe_uranus_bigtts', 'zh_male_m191_uranus_bigtts', 'zh_male_taocheng_uranus_bigtts'])
const MINIMAL_DOUBAO_VOICES = DOUBAO_VOICE_CATALOG.filter(voice => MINIMAL_VOICE_IDS.has(voice.value))
const MINIMAL_V3_VOICES = DOUBAO_V3_VOICE_CATALOG.items.slice(0, 4)
const SCENE_LABELS = {
  '通用': 'settings.doubaoVoiceSceneGeneral', '角色': 'settings.doubaoVoiceSceneRole',
  '配音': 'settings.doubaoVoiceSceneDubbing', '阅读': 'settings.doubaoVoiceSceneReading',
  '客服': 'settings.doubaoVoiceSceneSupport', '教学': 'settings.doubaoVoiceSceneTeaching',
  '陪聊': 'settings.doubaoVoiceSceneCompanion', '口音': 'settings.doubaoVoiceSceneAccents',
} as const
const DOUBAO_AVATARS = new Map<string, ReactElement>(
  [...DOUBAO_VOICE_CATALOG.items, ...DOUBAO_V3_VOICE_CATALOG.items].map(voice => [voice.value, <VoiceAvatar voice={{ provider: 'doubao', id: voice.value }} label={voice.name} />]),
)

export function DoubaoVoicePicker({ model, preview, value, disabled, minimal = false, onChange, t }: { model: DoubaoTtsModel; preview?: CatalogPreview | undefined; value: string; disabled: boolean; minimal?: boolean; onChange: (value: string) => void; t: Translate }): ReactElement {
  const v3 = model === DOUBAO_V3_MODEL
  const voices = v3 ? minimal ? MINIMAL_V3_VOICES : DOUBAO_V3_VOICE_CATALOG.items
    : minimal ? MINIMAL_DOUBAO_VOICES : DOUBAO_VOICE_CATALOG.items
  const known = voices.some(voice => voice.matches(value))
  const customLabel = t('settings.doubaoCustomVoice')
  const customHint = t('settings.doubaoCustomVoiceHint')
  const customVoiceId = known ? '' : value
  const presets = useMemo<readonly VoicePickerPreset[]>(() => [{
    id: CUSTOM_VOICE, value: CUSTOM_VOICE, label: customLabel, summary: customHint, fullWidth: true,
    avatar: <VoiceAvatar voice={customVoiceId ? { provider: 'doubao', id: customVoiceId } : undefined} label={customLabel} fallback="+" />,
  }, ...voices.map(voice => {
    const sceneLabel = t(SCENE_LABELS[voice.scene])
    return toVoicePickerPreset(
      voice,
      DOUBAO_AVATARS.get(voice.value)!,
      voice.toDisplayMeta(sceneLabel),
    )
  })], [voices, t, customLabel, customHint, customVoiceId])
  return <VoiceIdPicker kind={v3 ? 'doubaoV3' : 'standard'} value={value} disabled={disabled} known={known} preview={preview} presets={presets} minimal={minimal}
    label={t('settings.doubaoVoiceId')} historyLabel={t(v3 ? 'settings.doubaoV3VoiceHistory' : 'settings.doubaoStandardVoiceHistory')} t={t} onChange={onChange} />
}
