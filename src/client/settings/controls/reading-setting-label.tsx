import { FieldInfo } from './field-info.js'

interface ReadingSettingLabelProps {
  label: string
  infoLabel: string
  hint: string
}

export function ReadingSettingLabel({ label, infoLabel, hint }: ReadingSettingLabelProps) {
  return <span className="xmimo-tts-reading-label">
    {label}
    <FieldInfo label={infoLabel} text={hint} />
  </span>
}
