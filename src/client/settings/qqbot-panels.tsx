import { useMemo, type ReactElement } from 'react'
import type { QqbotSpeechSettingsProps } from './qqbot-settings.js'
import { QqbotSpeechSettings as BaseQqbotSpeechSettings } from './qqbot-settings.js'
import { QQBOT_CLIENT_STYLES } from '../style/qqbot-styles.js'
import { useClientStyle } from '../style/inject.js'
import { extendTranslate } from '../core-localization.js'
import { whaleEn, whaleZh } from './whale-copy.js'
const QQ_DICTS = { zh: whaleZh, en: whaleEn }
export function QqbotSpeechSettings(props: QqbotSpeechSettingsProps): ReactElement {
  useClientStyle('qqbot', QQBOT_CLIENT_STYLES); const t = useMemo(() => extendTranslate(props.t, QQ_DICTS), [props.t]); return <BaseQqbotSpeechSettings {...props} t={t} />
}
