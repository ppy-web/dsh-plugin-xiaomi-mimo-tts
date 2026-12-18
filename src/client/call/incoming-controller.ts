import { CALL_CONTROL_ROUTE, CALL_EVENTS_ROUTE, TTS_DESKTOP_WRITE_HEADER } from '../../constants.js'
import type { IncomingCall } from '../../types/call-invitation.js'
import { hostRoute } from '../host-route.js'
import type { CallEntry } from './call-entry.js'

interface Options {
  entry: CallEntry
  navigate(id: string): void
  greet(call: IncomingCall, text: string): void
  display(call: IncomingCall | null): void
  failed(): void
  eligible?(): boolean
}
async function control(client: string, action: string, callId = '', signal?: AbortSignal, extra?: object) {
  const timeout = AbortSignal.timeout(6000)
  const response = await fetch(hostRoute(CALL_CONTROL_ROUTE), {
    method: 'POST', headers: { 'content-type': 'application/json', [TTS_DESKTOP_WRITE_HEADER]: '1' },
    body: JSON.stringify(extra ? { client, action, ...extra } : { client, action, callId }), signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    keepalive: action === 'end',
  })
  if (!response.ok) throw new Error('call-unavailable')
  return response.json()
}

export function listenForCalls({ entry, display, navigate, greet, failed, eligible }: Options) {
  let client = ''
  let pending: IncomingCall | null = null
  let owner: IncomingCall | null = null
  let connecting = false
  let expiry: ReturnType<typeof setTimeout>
  let stopWaiting: (() => void) | undefined
  let launchTimeout: ReturnType<typeof setTimeout>
  const connectionId = crypto.randomUUID()
  const stream = new EventSource(hostRoute(CALL_EVENTS_ROUTE) + '?client=' + encodeURIComponent(connectionId))
  const activity = new AbortController()
  let lastInput = 0
  function report(interacted = false) {
    if (!client || !eligible || typeof document === 'undefined') return
    void control(client, 'presence', '', activity.signal, {
      eligible: eligible(), visible: document.visibilityState === 'visible' && document.hasFocus(), interacted,
    }).catch(() => {})
  }
  const input = () => { const now = Date.now(); if (now - lastInput >= 3000) { lastInput = now; report(true) } }
  const reportVisibility = () => report()
  const heartbeat = eligible ? setInterval(reportVisibility, 10000) : undefined
  if (eligible && typeof document !== 'undefined') {
    for (const event of ['pointerdown', 'keydown']) document.addEventListener(event, input, { capture: true, signal: activity.signal })
    document.addEventListener('visibilitychange', reportVisibility, { signal: activity.signal })
    for (const event of ['focus', 'blur']) window.addEventListener(event, reportVisibility, { signal: activity.signal })
  }
  const clear = () => { pending = null; clearTimeout(expiry); display(null) }
  const release = () => {
    if (owner) clear()
    clearTimeout(launchTimeout)
    stopWaiting?.()
    stopWaiting = undefined
    if (owner) void control(client, 'end', owner.callId).catch(() => {})
    owner = null
  }
  const reset = () => {
    clear()
    if (owner && entry.getSnapshot()?.sessionId === owner.sessionId) entry.getSnapshot()?.close()
    release()
    client = ''
  }
  let busy = false
  const sync = () => {
    const next = !!entry.getSnapshot()?.calling
    if (!client || busy === next) return
    busy = next
    if (busy) clear()
    void control(client, busy ? 'busy' : 'idle').catch(() => {})
  }
  const off = entry.subscribe(sync)
  stream.onmessage = event => {
    const data: { client: string; call: IncomingCall | null; revoked?: string } = JSON.parse(event.data)
    if (client !== data.client) { client = data.client; busy = false; sync(); report() }
    if (data.revoked && data.revoked === owner?.callId) {
      if (entry.getSnapshot()?.sessionId === owner.sessionId) entry.getSnapshot()?.close()
      release()
      return
    }
    if (!data.call && (connecting || owner)) return
    clear()
    if (!data.call || busy || owner || data.call.expiresAt <= Date.now()) return
    pending = data.call
    display(pending)
    expiry = setTimeout(clear, Math.max(0, pending.expiresAt - Date.now()))
  }
  // EventSource 会自动重连；断线只收起未接的来电显示，不释放已接通的通话。
  stream.onerror = () => { clear() }
  stream.onopen = () => { report(); if (client && entry.getSnapshot()?.calling) void control(client, 'busy').catch(() => {}) }

  async function presented(call: IncomingCall) {
    if (!client || pending?.callId !== call.callId) return
    const claimant = client
    if (call.delivery !== 'notify') { void control(claimant, 'rang', call.callId).catch(() => {}); return }
    try {
      const result = await control(claimant, 'notify', call.callId)
      if (claimant !== client || pending?.callId !== call.callId) return
      void control(claimant, 'notified', call.callId).catch(() => {})
      if (typeof result.opening === 'string' && result.opening.trim()) greet(call, result.opening)
    } catch { /* The text card remains available if speech is unavailable. */ }
  }

  async function answer(call: IncomingCall, accept: boolean) {
    if (!client || call !== pending || busy || owner || connecting) return
    pending = null
    clearTimeout(expiry)
    display(accept ? { ...call, status: 'connecting' } : null)
    const current = client
    connecting = true
    try {
      const result = await control(current, accept ? 'accept' : 'decline', call.callId)
      if (!accept || current !== client) return
      const { callId, sessionId } = call
      owner = call
      if (entry.getSnapshot()?.calling) throw new Error('busy')
      navigate(sessionId)
      const launch = () => {
        const target = entry.getSnapshot()
        if (owner !== call || !target || target.sessionId !== sessionId || target.calling) return
        clearTimeout(launchTimeout)
        stopWaiting?.()
        launchTimeout = setTimeout(() => {
          if (owner === call) { target.close(); release(); failed() }
        }, 22000)
        target.open({
          async connected(signal) {
            if (owner !== call) throw new Error('call-ended')
            await control(current, 'connected', callId, signal)
            clearTimeout(launchTimeout)
          },
          greet: () => { if (owner === call) greet(call, result.opening) },
          end: () => { if (owner === call) release() },
        })
      }
      stopWaiting = entry.subscribe(launch)
      launchTimeout = setTimeout(() => { release(); failed() }, 6000)
      launch()
    } catch {
      if (client === current) {
        clear(); release(); failed()
        if (accept && call.delivery === 'notify' && call.expiresAt > Date.now()) {
          pending = call; display(call); expiry = setTimeout(clear, call.expiresAt - Date.now())
        }
      }
    } finally { connecting = false }
  }
  return { answer, presented, dispose() { activity.abort(); clearInterval(heartbeat); stream.close(); off(); reset() } }
}
