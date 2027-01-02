import type { Context } from '@deepseek-ai/cordis'
import AgentPreset from '@deepseek-ai/dsh-agent-preset'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-settings'
import type { ServerResponse } from 'node:http'
import { TTS_QQ_MEMORY_ROUTE } from './constants.js'
import { json, readJsonBody, sameOriginRequest, isJsonContentType } from './host/http.js'
import { QqMemoryAdmin } from './host/qqbot-memory-admin.js'
import { createQqCompanion } from './host/qqbot-companion-host.js'
import { whaleConfigFields, readWhaleConfig } from './host/whale-config.js'
import type { WhaleConfig } from './host/whale-config.js'
import type { WhaleSettings } from './types/whale.js'
import type { SpeechDeliveryAdapter } from './host-api.js'
import { cleanupSpeechArtifacts, writeSpeechArtifact } from './host/speech-files.js'
import { TtsProviderError } from './host/provider-error.js'
import { cleanupQqbotMemes, resolveQqbotMediaRoot, sendQqbotFile, qqbotSendTool } from './host/qqbot-media.js'
import { registerQqbotMemeRoutes } from './host/qqbot-meme-routes.js'
import { QqbotMemeStore, readDshMemeService } from './host/qqbot-meme-store.js'
import { QQ_PRESET_ID, registerQqbotSpeech } from './host/qqbot-speech.js'
export { QqCompanion } from './host/qqbot-companion.js'
export { QqMemoryStore, parseQqIdentity } from './host/qqbot-memory.js'
export { QqIdentityReader, resolveQqbotHome } from './host/qqbot-identity.js'
export { QqMemoryAdmin } from './host/qqbot-memory-admin.js'
export { QqVoiceStore } from './host/qqbot-voice-store.js'
export { QqVoices } from './host/qqbot-voices.js'
export { QqbotMemeStore } from './host/qqbot-meme-store.js'
export { DEFAULT_WHALE_PERSONA } from './types/whale.js'
export const name = 'speech-delivery-qqbot'
export const inject = ['speechSynthesis', 'tools', 'agentPresets']
const supportsHiddenPreset = AgentPreset.Config.dict?.availability?.list?.some(option => option.value === 'hidden') === true
export const Config = z.object(whaleConfigFields(supportsHiddenPreset))
export type Config = WhaleConfig
declare module '@deepseek-ai/cordis' {
  interface Context { qqbotSettings: { current(): WhaleSettings } }
}
export function createQqbotSpeechDelivery(ctx: Context, directory = resolveQqbotMediaRoot()): SpeechDeliveryAdapter {
  return {
    id: 'qqbot', format: 'silk',
    conversation: {
      supports(agent, signal) { signal.throwIfAborted(); return agent.session.header.origin !== 'subagent' && !!qqbotSendTool(ctx, agent) },
      limits: () => ctx.get('qqbotSpeechRules')?.current() ?? { maxAutoCharacters: 0, maxDurationMs: 0 },
    },
    check({ agent, signal }) {
      signal.throwIfAborted(); if (!qqbotSendTool(ctx, agent)) throw new TtsProviderError('qqbot-send-tool-unavailable', 'Enable QQBot before sending speech.', 409)
    },
    async send(audio, context) {
      const { agent, signal } = context; signal.throwIfAborted()
      if (!qqbotSendTool(ctx, agent)) throw new TtsProviderError('qqbot-send-tool-unavailable', 'Enable QQBot before sending speech.', 409)
      const artifact = await writeSpeechArtifact(audio, directory)
      try { signal.throwIfAborted(); return await sendQqbotFile(ctx, artifact.path, context) } finally { await artifact.remove().catch(() => { ctx.logger.warn('QQ speech artifact cleanup failed.') }) }
    },
  }
}
export function apply(ctx: Context, config: Config): void {
  const mediaRoot = resolveQqbotMediaRoot()
  ctx.inject(['settings'], child => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber), 'speech-delivery-qqbot: custom settings page') })
  const current = () => readWhaleConfig(config); ctx.provide('qqbotSettings', { current }); const companion = createQqCompanion(ctx, current); ctx.provide('qqbotCompanion', companion)
  ctx.effect(() => () => companion.dispose()); const admin = new QqMemoryAdmin(companion.store, companion.identity); ctx.provide('qqbotMemoryAdmin', admin)
  const memeStore = new QqbotMemeStore({ externalService: () => readDshMemeService(ctx), logger: ctx.logger })
  ctx.provide('qqbotMemes', memeStore)
  ctx.effect(() => () => memeStore.dispose())
  ctx.inject(['webServer'], child => {
    child.effect(() => child.webServer.register({
      kind: 'exact', path: TTS_QQ_MEMORY_ROUTE,
      async handler(req, res: ServerResponse) {
        if (!sameOriginRequest(req, req.method === 'POST')) { json(res, 403, { error: 'cross-origin-denied' }); return }
        if (req.method === 'GET') { json(res, 200, { peers: await admin.list() }); return }
        if (req.method !== 'POST') { res.setHeader('allow', 'GET, POST'); json(res, 405, { error: 'method-not-allowed' }); return }
        if (!isJsonContentType(req)) { json(res, 415, { error: 'unsupported-media-type' }); return }
        try {
          const body = await readJsonBody(req, 64 * 1024); const updated = await admin.update(body as Parameters<typeof admin.update>[0]); companion.invalidate(updated.key)
          json(res, 200, updated)
        } catch (error) {
          if (error instanceof TtsProviderError) { json(res, error.status, { error: error.code }); return } const large = error instanceof Error && error.message === 'request-body-too-large'
          json(res, large ? 413 : 400, { error: large ? 'request-body-too-large' : 'qqbot-memory-update-failed' })
        }
      },
    }), 'dsh-xiaomi-tts: QQ memory route')
    registerQqbotMemeRoutes(child, memeStore)
  })
  ctx.effect(() => ctx.speechSynthesis.registerDelivery(createQqbotSpeechDelivery(ctx, mediaRoot)))
  ctx.inject(['agents'], child => { registerQqbotSpeech(child, companion.identity, mediaRoot) })
  ctx.plugin(AgentPreset, {
    id: QQ_PRESET_ID, name: 'QQ 语音助手', description: '可自定义人设的 QQ 助手，支持自动语音、可选表情包与隔离记忆。', order: 42,
    // Apply on activation. Remounting a live preset could interrupt active QQ sessions.
    ...(supportsHiddenPreset && config.showPresetInPicker?.get() === false ? { availability: 'hidden' as const } : {}),
    plugins: [
      { id: 'qq-persona', name: 'dsh-xiaomi-tts/qqbot-agent' }, { id: 'time-context', name: '@deepseek-ai/dsh-time-context' },
      { id: 'speech-agent', name: 'dsh-xiaomi-tts/speech-agent', config: { delivery: 'qqbot' } },
      { id: 'tool-web', name: '@deepseek-ai/dsh-tool-web', config: { fetch: true, searchTimeoutMs: 60000 } },
      { id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' },
    ],
  })
  ctx.effect(() => {
    const clean = () => Promise.all([cleanupSpeechArtifacts(mediaRoot), cleanupQqbotMemes(mediaRoot)]).catch(() => { ctx.logger.warn('QQ media cleanup failed.') }); void clean()
    const timer = setInterval(() => { void clean() }, 60 * 60 * 1000); timer.unref(); return () => clearInterval(timer)
  })
}
