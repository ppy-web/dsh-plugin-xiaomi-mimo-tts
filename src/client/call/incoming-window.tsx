import { Suspense, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { LuPhone, LuPhoneIncoming } from 'react-icons/lu'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { CallAvatarMode, CallWindowPosition, CallTone } from '../../types/voice-call.js'
import type { IncomingCall } from '../../types/call-invitation.js'
import type { Translate } from '../localization.js'
import type { ReadingCaptions } from '../playback/reading-captions.js'
import type { SoundEffectsController } from '../sound-effects/types.js'
import { useClientStyle } from '../style/inject.js'
import { CallStage } from './call-stage.js'
import { CallLoadingStage } from './call-loading-stage.js'
import { CallLive2dStage, useFloatingWindow } from './call-window.js'
import style from './call.css?raw'

export interface IncomingWindowProps {
  t: Translate
  call: IncomingCall
  title: string
  avatar: CallAvatarMode
  modelName: string
  position: CallWindowPosition
  captions: ReadingCaptions
  soundEffects: Pick<SoundEffectsController, 'playRingtone'>
  soundEnabled: boolean
  tone: CallTone
  answer(accept: boolean): void
}

export function IncomingWindow({ t, call, title, avatar, modelName, position, captions, soundEffects, soundEnabled, tone, answer }: IncomingWindowProps) {
  useClientStyle('call', style)
  const { panel, handle } = useFloatingWindow(position)
  const connecting = call.status === 'connecting'
  useEffect(() => {
    if (connecting || !soundEnabled) return
    return soundEffects.playRingtone(tone)
  }, [soundEffects, soundEnabled, tone, call.callId, connecting])
  return createPortal(<aside ref={panel} className="xmimo-call xmimo-incoming" role="dialog" aria-label={t('call.incoming')}>
    <header className="xmimo-call-header" {...handle}>
      <div className="xmimo-call-header-center">
        <LuPhoneIncoming size={14} aria-hidden="true" />
        <span className="xmimo-call-status-text">{connecting ? t('call.connecting') : t(`call.${call.source}`)}</span>
      </div>
    </header>
    {avatar === 'whale' ? <CallStage state="idle" captions={captions} /> :
      <Suspense fallback={<CallLoadingStage avatarMode={avatar} />}>
        <CallLive2dStage key={modelName} t={t} mode={avatar} modelName={modelName} state="idle" captions={captions} />
      </Suspense>}
    <div className="xmimo-call-meta" role="alert">
      <strong title={title}>{title}</strong>
      <div className="xmimo-call-caption" title={call.reason}>{call.reason}</div>
    </div>
    <footer className="xmimo-call-footer">
      <div className="xmimo-call-actions">
        {([false, true] as const).map(accept => {
          const label = t(accept ? 'call.accept' : 'call.decline')
          return <div key={label} className="xmimo-call-action">
            <Button className={`xmimo-call-circle ${accept ? 'xmimo-call-answer' : 'xmimo-call-hangup'}`}
              disabled={connecting} aria-label={label} data-xmimo-call-cue={accept ? 'open' : 'close'} onClick={() => answer(accept)}>
              <LuPhone size={19} fill="currentColor" aria-hidden="true" />
            </Button>
            <span className="xmimo-call-action-label">{label}</span>
          </div>
        })}
      </div>
    </footer>
  </aside>, document.body)
}
