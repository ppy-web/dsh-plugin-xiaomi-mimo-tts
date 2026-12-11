import { TTS_DESKTOP_WRITE_HEADER, TTS_QQ_MEME_PACKS_ROUTE } from '../../constants.js'
import type { MemePacksSnapshot } from '../../types/meme-packs.js'
import { hostRoute } from '../host-route.js'

export class MemePackRequestError extends Error {
  readonly code: string
  readonly snapshot?: MemePacksSnapshot
  constructor(code: string, snapshot?: MemePacksSnapshot) {
    super(code)
    this.code = code
    if (snapshot !== undefined) this.snapshot = snapshot
  }
}

export async function loadMemePacks(signal?: AbortSignal): Promise<MemePacksSnapshot> {
  const response = await fetch(hostRoute(TTS_QQ_MEME_PACKS_ROUTE), {
    credentials: 'same-origin',
    cache: 'no-store',
    ...(signal ? { signal } : {}),
  })
  if (!response.ok) throw new MemePackRequestError('meme-packs-unavailable')
  return response.json() as Promise<MemePacksSnapshot>
}

export async function runMemePackAction(
  body: { action: 'check' | 'install' | 'cancel' | 'remove'; packId?: string },
  signal?: AbortSignal,
): Promise<MemePacksSnapshot> {
  const response = await fetch(hostRoute(TTS_QQ_MEME_PACKS_ROUTE), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', [TTS_DESKTOP_WRITE_HEADER]: '1' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  })
  const payload = await response.json().catch(() => ({})) as MemePacksSnapshot & { error?: string; snapshot?: MemePacksSnapshot }
  if (!response.ok) {
    throw new MemePackRequestError(typeof payload.error === 'string' ? payload.error : 'pack-request-failed', payload.snapshot)
  }
  return payload
}
