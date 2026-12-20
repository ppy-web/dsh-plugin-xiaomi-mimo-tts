import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { PassportSettings } from '../../types/passport.js'
import type { WhaleSettings } from '../../types/whale.js'

export type ComponentSettingsId = 'qqbot' | 'qqbot-persona' | 'passport'

export interface ComponentSettingsAccess {
  qqbotScope: ConfigForm<WhaleSettings>
  passportScope: ConfigForm<PassportSettings>
  openPluginSettings: () => void
  openHostAsrSettings: () => void
}
