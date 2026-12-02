import { TTS_QQ_STATUS_ROUTE } from '../../constants.js'
import type { QqbotStatus, QqToolStatus } from '../../types/qqbot-status.js'
import { hostRoute } from '../host-route.js'

const toolStatus = (value: unknown): value is QqToolStatus => value === 'available' || value === 'missing' || value === 'unknown'

export async function loadQqbotStatus(signal: AbortSignal): Promise<QqbotStatus> {
  const response = await fetch(hostRoute(TTS_QQ_STATUS_ROUTE), { credentials: 'same-origin', cache: 'no-store', signal })
  if (!response.ok) throw new Error('qq-status-unavailable')
  const value = await response.json() as Partial<QqbotStatus>
  const turn = value.lastTurn
  if (typeof value.toolsReady !== 'boolean' || typeof value.relayReady !== 'boolean' || !toolStatus(value.sender)
    || turn !== null && (!turn || typeof turn.time !== 'number' || !Number.isFinite(new Date(turn.time).getTime()) || !toolStatus(turn.sender) || !toolStatus(turn.voice))) {
    throw new Error('qq-status-invalid')
  }
  return value as QqbotStatus
}
