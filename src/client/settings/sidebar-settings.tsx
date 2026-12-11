import type { ReactElement } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { RiPushpinFill, RiPushpinLine } from '../icons.js'
import type { Translate } from '../localization.js'
export interface SidebarSettingsProps { t: Translate; value: boolean; disabled: boolean; matched?: boolean; onToggle: () => void }
export function SidebarSettings({ t, value, disabled, matched = false, onToggle }: SidebarSettingsProps): ReactElement {
  const Icon = value ? RiPushpinFill : RiPushpinLine
  const label = t(value ? 'settings.unmountSidebar' : 'settings.mountSidebar')
  return <Tooltip label={`${label} · ${t('settings.sidebarPlacementHint')}`} side="bottom" align="end" portal>
    <button
      type="button"
      className="xmimo-voice-reading-action xmimo-tts-sidebar-toggle"
      disabled={disabled}
      aria-label={label}
      aria-pressed={value}
      data-search-match={matched ? 'true' : undefined}
      onClick={onToggle}
    >
      <Icon size={16} aria-hidden="true" focusable="false" />
    </button>
  </Tooltip>
}
