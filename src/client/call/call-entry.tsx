import { useSyncExternalStore } from 'react'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuPhone } from 'react-icons/lu'
import type { Translate } from '../localization.js'
import { CallEntry } from './call-manager.js'

export { CallEntry }
export type { ActiveCall, CallEntrySnapshot } from './call-manager.js'

export function VoiceCallButton({ sessionId, entry, t, useAccess }: { sessionId: string; entry: CallEntry; t: Translate; useAccess: (action: 'session/prompt') => boolean }) {
  const allowed = useAccess('session/prompt')
  const active = useSyncExternalStore(entry.subscribe, entry.getSnapshot, entry.getSnapshot)
  if (active?.sessionId !== sessionId || (!active.calling && !allowed)) return null
  const calling = active.calling
  const label = t(calling ? 'call.end' : 'call.start')
  return <Tooltip label={label} side="top" portal>
    <Button type="button" size="sm" className="xmimo-call-launch" aria-label={label} aria-pressed={calling}
      data-active={calling} data-xmimo-call-cue={calling ? 'close' : 'open'}
      onMouseDown={event => event.preventDefault()}
      onClick={() => {
        if (calling) active.close()
        else active.open()
      }}><LuPhone size={17} aria-hidden="true" /></Button>
  </Tooltip>
}
