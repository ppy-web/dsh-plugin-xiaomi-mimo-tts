import type { ReactElement } from 'react'
import type { QqbotSpeechSettingsProps } from './qqbot-settings.js'
import { QqbotSpeechSettings as BaseQqbotSpeechSettings } from './qqbot-settings.js'
import { QQBOT_CLIENT_STYLES } from '../style/qqbot-styles.js'
import { useClientStyle } from '../style/inject.js'

export function QqbotSpeechSettings(props: QqbotSpeechSettingsProps): ReactElement {
  useClientStyle('qqbot', QQBOT_CLIENT_STYLES)
  return <BaseQqbotSpeechSettings {...props} />
}
