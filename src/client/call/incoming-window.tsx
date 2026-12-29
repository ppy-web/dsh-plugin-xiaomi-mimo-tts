import { Suspense, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { LuPhone, LuPhoneIncoming } from 'react-icons/lu'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { CallAvatarMode, CallTone } from '../../types/voice-call.js'
import type { IncomingCall } from '../../types/call-invitation.js'
import type { Translate } from '../localization.js'
import type { ReadingCaptions } from '../playback/reading-captions.js'
import type { SoundEffectsController } from '../sound-effects/types.js'
import { useClientStyle } from '../style/inject.js'
import { CallStage } from './call-stage.js'
import { CallLoadingStage } from './call-loading-stage.js'
import { CallLive2dStage } from './call-window-surface.js'
import { useFloatingWindow } from './use-floating-window.js'
import style from './call-styles.js'

export interface IncomingWindowProps {
  t: Translate
  call: IncomingCall
  title: string
  avatar: CallAvatarMode
  modelName: string
  captions: ReadingCaptions
  soundEffects: Pick<SoundEffectsController, 'playRingtone'>
  soundEnabled: boolean
  tone: CallTone
  answer(accept: boolean): void
  onPresented?(call: IncomingCall): void
}

export function IncomingWindow({ t, call, title, avatar, modelName, captions, soundEffects, soundEnabled, tone, answer, onPresented }: IncomingWindowProps) {
  useClientStyle('call', style)
  const { panel, handle } = useFloatingWindow()
  const connecting = call.status === 'connecting'
  const notification = call.delivery === 'notify'
  useEffect(() => {
    if (connecting || notification || !soundEnabled) return
    return soundEffects.playRingtone(tone)
  }, [soundEffects, soundEnabled, tone, call.callId, connecting, notification])
  useEffect(() => { if (!connecting) onPresented?.(call) }, [call, connecting, onPresented])
  return createPortal(<aside ref={panel} className="xmimo-call xmimo-incoming" role="dialog" aria-label={t('call.incoming')} {...handle}>
    <header className="xmimo-call-header">
      <div className="xmimo-call-header-center">
        <LuPhoneIncoming size={14} aria-hidden="true" />
        <span className="xmimo-call-status-text">{connecting ? t('call.connecting') : t(`call.${call.source}`)}</span>
      </div>
    </header>
    {avatar === 'whale' ? <CallStage state="idle" captions={captions} /> :
      <Suspense fallback={<CallLoadingStage avatarMode={avatar} />}>
        <CallLive2dStage key={modelName} t={t} mode={avatar} modelName={modelName} state="idle" randomExpressions={false} captions={captions} />
      </Suspense>}
    <div className="xmimo-call-meta" role="alert">
      <strong title={title}>{title}</strong>
      <div className="xmimo-call-caption" title={call.reason}>{call.reason}</div>
    </div>
    <footer className="xmimo-call-footer">
      <div className="xmimo-call-actions">
        {([false, true] as const).map(accept => {
           const label = t(accept ? notification ? 'call.openCall' : 'call.accept' : notification ? 'call.dismissNotice' : 'call.decline')
          return <div key={label} className="xmimo-call-action">
            <Button className={`xmimo-call-circle ${accept ? 'xmimo-call-answer' : 'xmimo-call-hangup'}`}
               disabled={connecting} aria-label={label} data-xmimo-call-cue={notification ? undefined : accept ? 'open' : 'close'} onClick={() => answer(accept)}>
              <LuPhone size={19} fill="currentColor" aria-hidden="true" />
            </Button>
            <span className="xmimo-call-action-label">{label}</span>
          </div>
        })}
      </div>
    </footer>
  </aside>, document.body)
}
