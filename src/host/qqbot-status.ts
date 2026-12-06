import type { Context } from '@deepseek-ai/cordis'
import { RUN_CODE_NAME, ToolRegistryUnavailableError } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { TTS_QQ_STATUS_ROUTE } from '../constants.js'
import type { QqbotStatus, QqToolStatus } from '../types/qqbot-status.js'
import { json } from './http.js'
import { registerSameOriginRoute } from './route-kit.js'
import { QQBOT_FILE_TOOL } from './qqbot-delivery-signal.js'
import type {} from './qqbot-speech.js'
import type {} from './speech-service.js'
export function readQqbotStatus(ctx: Context): QqbotStatus {
  const tools = ctx.get('tools'); const speech = ctx.get('speechSynthesis'); const relay = ctx.get('qqbotSpeech'); let toolsReady = !!tools; let sender: QqToolStatus = 'unknown'
  if (tools) {
    try {
      sender = tools.get(QQBOT_FILE_TOOL) ? 'available' : tools.get(RUN_CODE_NAME) ? 'unknown' : 'missing'
    } catch (error) {
      if (error instanceof ToolRegistryUnavailableError) toolsReady = false
      // Other lookup failures cannot establish whether QQBot registered the sender.
    }
  }
  return {
    toolsReady, relayReady: !!relay && speech?.hasDelivery('qqbot') === true, sender, lastTurn: relay?.lastTurn() ?? null,
  }
}
export function registerQqbotStatusRoute(ctx: Context): void {
  registerSameOriginRoute(ctx, {
    path: TTS_QQ_STATUS_ROUTE, methods: ['GET'], description: 'dsh-xiaomi-tts: QQ voice status route', handler(_req, res) { json(res, 200, readQqbotStatus(ctx)) },
  })
}
