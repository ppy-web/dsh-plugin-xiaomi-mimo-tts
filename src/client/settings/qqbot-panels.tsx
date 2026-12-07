import { useMemo, type ReactElement } from 'react'
import type { QqbotSpeechSettingsProps } from './qqbot-settings.js'
import { QqbotSpeechSettings as BaseQqbotSpeechSettings } from './qqbot-settings.js'
import { QQBOT_CLIENT_STYLES } from '../style/qqbot-styles.js'
import { useClientStyle } from '../style/inject.js'
import { extendTranslate } from '../core-localization.js'
import { useSettingsTranslation } from './scope.js'
import { whaleEn, whaleZh } from './whale-copy.js'
const QQ_DICTS = { zh: whaleZh, en: whaleEn }
export function QqbotSpeechSettings(props: QqbotSpeechSettingsProps): ReactElement {
  useClientStyle('qqbot', QQBOT_CLIENT_STYLES); const baseT = useSettingsTranslation(props.t, props.localeRevision); const t = useMemo(() => extendTranslate(baseT, QQ_DICTS), [baseT]); return <BaseQqbotSpeechSettings {...props} t={t} />
}
