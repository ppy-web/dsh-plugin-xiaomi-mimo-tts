import { Button, IconInfoOutlineRegular, Tag, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Translate } from '../../localization.js'

export function SavingReplayLabel({ enabled, t }: { enabled: boolean; t: Translate }) {
  return <span className="xmimo-tts-saving-replay-label">
    {t('settings.savingReplay')}
    <Tag tone="warning">{t('settings.experimental')}</Tag>
    <Tooltip label={t(enabled ? 'settings.savingReplayHint' : 'settings.savingReplayOffHint')} side="top" maxWidth={300} openOnClick portal>
      <Button variant="ghost" size="sm" aria-label={t('settings.savingReplayInfo')}>
        <IconInfoOutlineRegular size={14} aria-hidden="true" />
      </Button>
    </Tooltip>
  </span>
}
