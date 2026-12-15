import { useSyncExternalStore } from 'react'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuPhone } from 'react-icons/lu'
import type { Translate } from '../localization.js'

// The dock owns the call for its lifetime. Both launcher surfaces address that same session.
export class CallEntry {
  private readonly listeners = new Set<() => void>()
  private active: { sessionId: string; open: (anchor?: HTMLElement | null) => void } | null = null
  getSnapshot = () => this.active
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  register(sessionId: string, open: (anchor?: HTMLElement | null) => void) {
    const entry = { sessionId, open }
    this.active = entry
    for (const listener of this.listeners) listener()
    return () => {
      if (this.active !== entry) return
      this.active = null
      for (const listener of this.listeners) listener()
    }
  }
}

export function VoiceCallButton({ sessionId, entry, t }: { sessionId: string; entry: CallEntry; t: Translate }) {
  const active = useSyncExternalStore(entry.subscribe, entry.getSnapshot, entry.getSnapshot)
  if (active?.sessionId !== sessionId) return null
  return <Tooltip label={t('call.start')} side="top" portal>
    <Button type="button" size="sm" className="xmimo-call-launch" aria-label={t('call.start')} data-xmimo-call-cue="open"
      onMouseDown={event => event.preventDefault()}
      onClick={event => {
        const seat = event.currentTarget.closest('[data-composer-seat]')
        active.open(seat instanceof HTMLElement ? seat : null)
      }}><LuPhone size={17} aria-hidden="true" /></Button>
  </Tooltip>
}
