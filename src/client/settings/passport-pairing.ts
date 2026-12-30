import { useEffect, useState } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { TTS_DESKTOP_WRITE_HEADER } from '../../constants.js'
import { PASSPORT_TOKEN_COPY_ROUTE, pairingDigits } from '../../types/passport.js'
import type { PassportSettings } from '../../types/passport.js'
import { hostRoute } from '../host-route.js'

interface SavedCode {
  scope: ConfigForm<PassportSettings>
  revision: number | undefined
  digits: string
}

// The regular status subscription and the configuration form deliberately redact secrets.
// Only the writable connector form needs the saved four digits, once per revision.
export function usePairingCode(scope: ConfigForm<PassportSettings>, revision: number | undefined, configured: boolean, enabled: boolean, raw: string) {
  const [saved, setSaved] = useState<SavedCode>()
  const current = saved?.scope === scope && saved.revision === revision ? saved.digits : undefined
  const digits = pairingDigits(raw)
  useEffect(() => {
    if (!enabled || !configured || digits || current !== undefined) return
    const request = new AbortController()
    void fetch(hostRoute(PASSPORT_TOKEN_COPY_ROUTE), {
      method: 'POST', cache: 'no-store', credentials: 'same-origin', signal: request.signal,
      headers: { [TTS_DESKTOP_WRITE_HEADER]: '1', 'x-dsh-pairing-only': '1' },
    }).then(async response => {
      if (!response.ok) return
      const data = await response.json() as { token?: unknown }
      if (!request.signal.aborted && scope.getSnapshot().revision === revision) {
        setSaved({ scope, revision, digits: pairingDigits(data.token) })
      }
    }).catch(() => { /* Keep the saved-credential hint when the host is unavailable. */ })
    return () => request.abort()
  }, [scope, revision, configured, enabled, digits, current])
  const remember = (value: string) => {
    setSaved({ scope, revision: scope.getSnapshot().revision, digits: pairingDigits(value) })
  }
  return [enabled && configured ? digits || current || '' : '', remember] as const
}
