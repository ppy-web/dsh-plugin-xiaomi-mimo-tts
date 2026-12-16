import { Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { FieldInfo } from './field-info.js'

interface ReadingSettingLabelProps {
  label: string
  badge?: string
  infoLabel: string
  hint: string
}

export function ReadingSettingLabel({ label, badge, infoLabel, hint }: ReadingSettingLabelProps) {
  return <span className="xmimo-tts-reading-label">
    {label}
    {badge && <Tag tone="warning">{badge}</Tag>}
    <FieldInfo label={infoLabel} text={hint} />
  </span>
}
