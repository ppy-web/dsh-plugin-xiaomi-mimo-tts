import type { ReactElement } from 'react'
import { Button, IconInfoOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'

export function FieldInfo({ label, text }: { label: string; text: string }): ReactElement {
  return <Tooltip label={text} side="top" maxWidth={300} openOnClick portal>
    <Button type="button" variant="ghost" size="sm" className="xmimo-tts-field-info-button" aria-label={label}>
      <IconInfoOutlineRegular size={14} aria-hidden="true" />
    </Button>
  </Tooltip>
}
