import { useSyncExternalStore } from 'react'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuPhone } from 'react-icons/lu'
import { CompanionDollIcon } from '../core-icons.js'
import type { Translate } from '../localization.js'
import { CallEntry } from './call-manager.js'

export { CallEntry }
export type { ActiveCall, CallEntrySnapshot } from './call-manager.js'

export function VoiceCallButton({ sessionId, entry, t, useAccess }: { sessionId: string; entry: CallEntry; t: Translate; useAccess: (action: 'session/prompt') => boolean }) {
  const allowed = useAccess('session/prompt')
  const active = useSyncExternalStore(entry.subscribe, entry.getSnapshot, entry.getSnapshot)
  if (active?.sessionId !== sessionId) return null
  const calling = active.calling
  const companion = active.companion
  const companionPreferred = active.companionPreferred
  const canOpenCall = active.callsEnabled && allowed
  if (!calling && !companionPreferred && !canOpenCall) return null
  const showDoll = !calling && companionPreferred
  const pressed = calling || (showDoll && companion)
  const label = t(calling ? 'call.end' : showDoll ? (companion ? 'call.closeCompanion' : 'call.startCompanion') : 'call.start')
  return <Tooltip label={label} side="top" portal>
    <Button type="button" size="sm" className="xmimo-call-launch" aria-label={label} aria-pressed={pressed}
      data-active={pressed} data-xmimo-call-cue={pressed ? 'close' : 'open'}
      onMouseDown={event => event.preventDefault()}
      onClick={() => {
        if (calling) active.close()
        else if (showDoll) {
          if (companion) active.close()
          else active.openCompanion()
        } else active.open()
      }}>{showDoll ? <CompanionDollIcon size={17} aria-hidden="true" /> : <LuPhone size={17} aria-hidden="true" />}</Button>
  </Tooltip>
}
