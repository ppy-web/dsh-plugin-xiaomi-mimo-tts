import { Button, IconInfoOutlineRegular, Tag, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'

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
    <Tooltip label={hint} side="top" maxWidth={300} openOnClick portal>
      <Button variant="ghost" size="sm" aria-label={infoLabel}>
        <IconInfoOutlineRegular size={14} aria-hidden="true" />
      </Button>
    </Tooltip>
  </span>
}
