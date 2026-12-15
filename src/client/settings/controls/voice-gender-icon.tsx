import type { ReactElement } from 'react'
import { coreZh } from '../../core-localization.js'
import type { Translate } from '../../localization.js'
import type { VoiceGender } from '../../shared.js'

export function VoiceGenderIcon({ gender, t }: { gender: VoiceGender; t?: Translate }): ReactElement {
  const isFemale = gender === 'female'
  const key = isFemale ? 'settings.voiceFemale' : 'settings.voiceMale'
  const label = t ? t(key) : coreZh[key]
  return <span
    role="img"
    className={`xmimo-tts-voice-gender xmimo-tts-voice-gender-${gender}`}
    title={label}
    aria-label={label}
  >
    {isFemale
      ? <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="6" r="3.6" /><path d="M8 9.6v4.6M5.8 12.1h4.4" /></svg>
      : <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.6" cy="9.4" r="3.6" /><path d="M9.2 6.8 13.4 2.6M10.1 2.6h3.3v3.3" /></svg>}
  </span>
}
