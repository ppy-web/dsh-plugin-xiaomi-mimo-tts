import type { Context } from '@deepseek-ai/cordis'
import { RUN_CODE_NAME, ToolRegistryUnavailableError } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { TTS_QQ_STATUS_ROUTE } from '../constants.js'
import type { QqbotStatus, QqToolStatus } from '../types/qqbot-status.js'
import { json, sameOriginRequest } from './http.js'
import { QQBOT_FILE_TOOL } from './qqbot-delivery-signal.js'
import type {} from './qqbot-speech.js'
import type {} from './speech-service.js'

/** Do not mistake a PTC program entry for proof that its QQ sender binding exists. */
export function readQqbotStatus(ctx: Context): QqbotStatus {
  const tools = ctx.get('tools')
  const speech = ctx.get('speechSynthesis')
  const relay = ctx.get('qqbotSpeech')
  let toolsReady = !!tools
  let sender: QqToolStatus = 'unknown'
  if (tools) {
    try {
      sender = tools.get(QQBOT_FILE_TOOL) ? 'available' : tools.get(RUN_CODE_NAME) ? 'unknown' : 'missing'
    } catch (error) {
      if (error instanceof ToolRegistryUnavailableError) toolsReady = false
      // Other lookup failures cannot establish whether QQBot registered the sender.
    }
  }
  return {
    toolsReady,
    relayReady: !!relay && speech?.hasDelivery('qqbot') === true,
    sender,
    lastTurn: relay?.lastTurn() ?? null,
  }
}

export function registerQqbotStatusRoute(ctx: Context): void {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: TTS_QQ_STATUS_ROUTE,
    handler(req, res) {
      if (!sameOriginRequest(req)) { json(res, 403, { error: 'cross-origin-denied' }); return }
      if (req.method !== 'GET') { res.setHeader('allow', 'GET'); json(res, 405, { error: 'method-not-allowed' }); return }
      json(res, 200, readQqbotStatus(ctx))
    },
  }), 'dsh-xiaomi-tts: QQ voice status route')
}
