import { useSyncExternalStore } from 'react'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuPhone } from 'react-icons/lu'
import type { Translate } from '../localization.js'

// The dock owns the call for its lifetime. Both launcher surfaces address that same session.
export class CallEntry {
  private readonly listeners = new Set<() => void>()
  private active: {
    sessionId: string
    calling: boolean
    open: (anchor?: HTMLElement | null) => void
    close: () => void
  } | null = null
  getSnapshot = () => this.active
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private notify() { for (const listener of this.listeners) listener() }
  register(sessionId: string, open: (anchor?: HTMLElement | null) => void, close: () => void, calling = false) {
    const entry = { sessionId, calling, open, close }
    this.active = entry
    this.notify()
    return () => {
      if (this.active !== entry && this.active?.open !== open) return
      this.active = null
      this.notify()
    }
  }
  setCalling(sessionId: string, calling: boolean) {
    if (!this.active || this.active.sessionId !== sessionId || this.active.calling === calling) return
    this.active = { ...this.active, calling }
    this.notify()
  }
}

export function VoiceCallButton({ sessionId, entry, t }: { sessionId: string; entry: CallEntry; t: Translate }) {
  const active = useSyncExternalStore(entry.subscribe, entry.getSnapshot, entry.getSnapshot)
  if (active?.sessionId !== sessionId) return null
  const calling = active.calling
  const label = t(calling ? 'call.end' : 'call.start')
  return <Tooltip label={label} side="top" portal>
    <Button type="button" size="sm" className="xmimo-call-launch" aria-label={label} aria-pressed={calling}
      data-active={calling} data-xmimo-call-cue={calling ? 'close' : 'open'}
      onMouseDown={event => event.preventDefault()}
      onClick={event => {
        if (calling) {
          active.close()
          return
        }
        const seat = event.currentTarget.closest('[data-composer-seat]')
        active.open(seat instanceof HTMLElement ? seat : null)
      }}><LuPhone size={17} aria-hidden="true" /></Button>
  </Tooltip>
}
