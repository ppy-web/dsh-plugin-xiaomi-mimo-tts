import { CALL_PRESENCE_HEARTBEAT_MS, CALL_PRESENCE_ROUTE, TTS_DESKTOP_WRITE_HEADER } from '../../constants.js'
import { hostRoute } from '../host-route.js'

export async function connectCallPresence(sessionId: string, signal: AbortSignal, onLost: () => void): Promise<void> {
  signal.throwIfAborted()
  const callId = crypto.randomUUID()
  const send = (action: 'begin' | 'renew' | 'end') => fetch(hostRoute(CALL_PRESENCE_ROUTE), {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', [TTS_DESKTOP_WRITE_HEADER]: '1' },
    body: JSON.stringify({ action, sessionId, callId }), keepalive: action === 'end',
    ...(action !== 'end' ? { signal: AbortSignal.timeout(7000) } : {}),
  }).then(response => { if (!response.ok) throw new Error('call-presence-rejected') })
  let timer: ReturnType<typeof setTimeout> | undefined
  const end = () => { clearTimeout(timer); void send('end').catch(() => {}) }
  try { await send('begin'); signal.throwIfAborted() } catch (error) { end(); throw error }
  signal.addEventListener('abort', end, { once: true })
  const renew = () => {
    timer = setTimeout(() => {
      void send('renew').then(() => { if (!signal.aborted) renew() }, () => { if (!signal.aborted) onLost() })
    }, CALL_PRESENCE_HEARTBEAT_MS)
  }
  renew()
}
