import { useState } from 'react'
import type { CallSettings } from '../../types/voice-call.js'
import { CallHoldButton, CallWindowActions, CallWindowHeader, CallWindowStage } from '../call/call-window-surface.js'
import callStyle from '../call/call.css?raw'
import type { Translate } from '../localization.js'
import { ReadingCaptions } from '../playback/reading-captions.js'
import { useClientStyle } from '../style/inject.js'

type PreviewSettings = Pick<CallSettings, 'voiceCallAvatar' | 'voiceCallModel' | 'voiceCallImmersive' | 'voiceCallShowHoldButton'>
const silent = () => 0

export function CallWindowPreview({ draft, t, label }: { draft: PreviewSettings; t: Translate; label: string }) {
  useClientStyle('call', callStyle)
  const [captions] = useState(() => new ReadingCaptions())
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const immersive = draft.voiceCallImmersive
  const idle = immersive && !hovered && !focused
  return <div className="xmimo-work-call-preview" role="img" aria-label={label} tabIndex={immersive ? 0 : undefined}
    onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
    <div className="xmimo-call" inert aria-hidden="true" data-mode="call" data-state="idle" data-mini="false" data-configuring="false"
      data-immersive={immersive} data-immersive-idle={idle}>
      <CallWindowHeader t={t} state="idle" label={t('call.idle')} immersive={immersive} immersiveIdle={idle} readLevel={silent} />
      <CallWindowStage t={t} state="idle" avatarMode={draft.voiceCallAvatar} modelName={draft.voiceCallModel} captions={captions} />
      <div className="xmimo-call-meta">
        <div className="xmimo-call-caption-slot">
          <div className="xmimo-call-timer"><time>00:00</time></div>
        </div>
      </div>
      <footer className="xmimo-call-footer">
        <CallWindowActions t={t} />
        {draft.voiceCallShowHoldButton && <div className="xmimo-call-bottom"><CallHoldButton t={t} /></div>}
      </footer>
    </div>
  </div>
}
