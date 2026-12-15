import type { Translate } from '../../localization.js'
import { ReadingSettingLabel } from './reading-setting-label.js'

export function SavingReplayLabel({ enabled, t }: { enabled: boolean; t: Translate }) {
  return <ReadingSettingLabel label={t('settings.savingReplay')} badge={t('settings.experimental')}
    infoLabel={t('settings.savingReplayInfo')} hint={t(enabled ? 'settings.savingReplayHint' : 'settings.savingReplayOffHint')} />
}
