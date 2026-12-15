import { LuPhone } from 'react-icons/lu'
import type { CallAvatarMode } from '../../types/voice-call.js'

export interface CallLoadingStageProps {
  avatarMode?: CallAvatarMode
  overlay?: boolean
}

export function CallLoadingStage({ avatarMode = 'whale', overlay = false }: CallLoadingStageProps) {
  const content = <>
    <div className="xmimo-call-aura">
      <span className="xmimo-call-glow" />
      <span className="xmimo-call-ring xmimo-call-ring-pulse" />
      <span className="xmimo-call-ring xmimo-call-ring-pulse xmimo-call-ring-pulse-delay" />
    </div>
    <div className="xmimo-call-calling-center">
      <span className="xmimo-call-phone-badge">
        <LuPhone className="xmimo-call-phone-ringing" size={26} aria-hidden="true" />
      </span>
    </div>
  </>

  if (overlay) return <div className="xmimo-call-loading-overlay" aria-hidden="true">{content}</div>

  return <div className="xmimo-call-stage xmimo-call-stage-loading" data-state="connecting" data-avatar={avatarMode} aria-hidden="true">
    {content}
  </div>
}
