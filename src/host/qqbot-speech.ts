import { TTS_TOOLS } from '../tool-names.js'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { RUN_CODE_NAME, type ToolStep } from '@deepseek-ai/dsh-tools'
import { AgentToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import type { SpeechArtifact, SpeechDeliveryContext, SpeechDeliveryResult, SpeechRequest } from '../host-api.js'
import { observeSpeech, qqSpeechPolicy, registerSpeak, speechOwner } from '../speech-agent.js'
import { abortable } from './abortable.js'
import type { QqIdentityReader } from './qqbot-identity.js'
import { QQBOT_FILE_TOOL } from './qqbot-delivery-signal.js'
import { qqbotSendTool, resolveQqbotMediaRoot } from './qqbot-media.js'
import { writeSpeechArtifact } from './speech-files.js'
import { TtsProviderError } from './provider-error.js'
import { qqCompanionNamespace } from './qqbot-identity.js'
import { QqVoiceStore } from './qqbot-voice-store.js'
import { QqVoices, type QqVoiceInput } from './qqbot-voices.js'
import type { QqLastTurnStatus, QqToolStatus } from '../types/qqbot-status.js'
interface QqbotSpeech {
  admitted(agent: Agent, turn?: number): boolean; visible(agent: Agent): boolean; voicePrompt(agent: Agent, toolStep?: ToolStep): string; lastTurn(): QqLastTurnStatus | null
  isQqTurn(agent: Agent): boolean
  qqTurnValidator(agent: Agent): SpeechDeliveryContext['validateRoute']
  say(agent: Agent, request: SpeechRequest): Promise<SpeechDeliveryResult>
  exportAudio?(agent: Agent, request: SpeechRequest): Promise<SpeechArtifact>
}
declare module '@deepseek-ai/cordis' {
  interface Context { qqbotSpeech: QqbotSpeech }
}
export const QQ_PRESET_ID = 'qq-speech-assistant'
export function registerQqbotSpeech(ctx: Context, identity: QqIdentityReader, directory = resolveQqbotMediaRoot()): void {
  const speech = ctx.speechSynthesis; const input = new WeakMap<Agent, { turn: number; candidate: boolean; verifiedKey?: string; pending?: Promise<boolean> }>()
  let lastTurn: QqLastTurnStatus | null = null; const policy = qqSpeechPolicy(ctx, true); let voices: QqVoices
  policy.voiceForTurn = (agent, turn, signal) => voices.resolve(agent, turn, signal)
  const session = observeSpeech(ctx, policy, { accepts: (agent, source) => agent.session === source, global: true })
  voices = new QqVoices(new QqVoiceStore(qqCompanionNamespace(ctx, 'speech-delivery-qqbot')), identity, speech,
    () => ctx.get('qqbotSpeechRules')?.current().voices ?? [],
    (agent, turn) => ctx.agents.get(agent.id) === agent && session.admitted(agent) && session.admitted(agent, turn),
    provider => provider.startsWith('external:') || ctx.get('qqbotSpeechRules')?.current().providers?.[provider as 'xiaomi' | 'doubao' | 'fish' | 'breeze'] !== false,
    (provider, model) => provider.startsWith('external:') || ctx.get('qqbotSpeechRules')?.current().models?.[provider as 'xiaomi' | 'doubao' | 'fish' | 'breeze'] === model)
  ctx.effect(() => () => voices.dispose()); const available = (agent: Agent) => session.admitted(agent) && speech.hasDelivery('qqbot') && !!qqbotSendTool(ctx, agent)
  const lifecycle = new AbortController(); ctx.effect(() => () => lifecycle.abort())
  const reasonForUnavailable = (agent: Agent): string => {
    if (!speech.hasDelivery('qqbot')) return 'delivery-unavailable'; if (!qqbotSendTool(ctx, agent)) return 'send-tool-unavailable'; if (!input.get(agent)?.candidate) return 'no-qq-input'
    return 'not-admitted'
  }
  const say = async (agent: Agent, request: SpeechRequest): Promise<SpeechDeliveryResult> => {
    if (!available(agent)) { const checkSignal = request.signal ? AbortSignal.any([request.signal, lifecycle.signal]) : lifecycle.signal; await admit(agent, checkSignal) }
    if (!available(agent)) {
      ctx.logger.warn(`QQ voice unavailable for agent=${agent.id}: reason=${reasonForUnavailable(agent)}`)
      throw new TtsProviderError('qqbot-voice-unavailable', 'This turn has no QQ voice delivery route.', 409)
    }
    return session.say(agent, request)
  }
  const recordInput = (agent: Agent, turn: number, message: { source: { kind: string } }): boolean => {
    const existing = input.get(agent); if (agent.session.header.origin === 'subagent' || (existing?.turn ?? -1) > turn) return false; const source = message.source
    const isRpcUser = (source.kind === 'user' || source.kind === 'retry') && 'rpcId' in source; const isPlainQqUser = source.kind === 'user' && !('rpcId' in source)
    if (existing?.turn === turn) {
      if (isRpcUser) { existing.candidate = false; delete existing.verifiedKey; delete existing.pending; session.revoke(agent, turn) } else if (isPlainQqUser) {
        const route = identity.inspectSync(agent.id); existing.candidate = true; if (route.kind === 'qqbot') existing.verifiedKey = route.identity.key; else delete existing.verifiedKey
      }
      return existing.candidate
    }
    const route = isPlainQqUser ? identity.inspectSync(agent.id) : undefined
    input.set(agent, { turn, candidate: isPlainQqUser, ...(route?.kind === 'qqbot' ? { verifiedKey: route.identity.key } : {}) }); return isPlainQqUser
  }
  // PTC exposes only run_code through get(), even when the preset already registered speech.
  const existingSpeak = typeof ctx.tools.getRegistration === 'function'
    ? ctx.tools.getRegistration(TTS_TOOLS.speak)
    : ctx.tools.get(TTS_TOOLS.speak)
  const speakRegistry = existingSpeak ? undefined : new AgentToolRegistry()
  if (speakRegistry) { registerSpeak(ctx, (request, exec) => say(speechOwner(exec), request), true, speakRegistry); ctx.tools.include(speakRegistry) }
  const voiceRegistry = new AgentToolRegistry()
  voiceRegistry.register({
    name: TTS_TOOLS.qqbotVoice,
    description: `List or choose the voices allowed by the QQ relay owner. Use the ID from the current voice catalog or call list. Select scope turn for this reply only, or conversation for future replies in this QQ private chat or group. Reset with the same scope to use the Host default. Never guess an ID; ask the user if names are ambiguous. Select before speaking; automatic and ${TTS_TOOLS.speak} delivery both use the selection.`,
    parameters: { type: 'object', properties: {
      action: { type: 'string', enum: ['list', 'status', 'select', 'reset'] }, scope: { type: 'string', enum: ['turn', 'conversation'] },
      voiceId: { type: 'string', description: 'Catalog ID required for select (up to 200 characters).' },
    }, required: ['action'], additionalProperties: false },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args, exec) {
      const agent = speechOwner(exec); if (!available(agent)) await admit(agent, AbortSignal.any([exec.signal, lifecycle.signal])); const turn = input.get(agent)?.turn
      if (turn === undefined) throw new TtsProviderError('qqbot-voice-unavailable'); return voices.execute(agent, turn, args as QqVoiceInput, exec.signal)
    },
  })
  ctx.tools.include(voiceRegistry)
  const verifiedInput = (agent: Agent) => {
    const claimed = input.get(agent)
    if (claimed?.candidate && claimed.verifiedKey && agent.session.header.origin !== 'subagent' && ctx.agents.get(agent.id) === agent) return claimed
  }
  const visible = (agent: Agent): boolean => !!verifiedInput(agent) && speech.hasDelivery('qqbot') && !!qqbotSendTool(ctx, agent)
  const qqTurnValidator = (agent: Agent): SpeechDeliveryContext['validateRoute'] => {
    const claimed = verifiedInput(agent)
    if (!claimed) return undefined
    const key = claimed.verifiedKey
    return async signal => {
      const route = await identity.inspect(agent.id, signal)
      signal.throwIfAborted()
      if (verifiedInput(agent) !== claimed || claimed.verifiedKey !== key || route.kind !== 'qqbot' || route.identity.key !== key) {
        throw new TtsProviderError('qqbot-identity-unavailable', 'The QQ conversation or turn has changed.', 409)
      }
    }
  }
  const syncSpeak = (agent: Agent): void => { speakRegistry?.set(agent, visible(agent) ? [TTS_TOOLS.speak] : []); voiceRegistry.set(agent, visible(agent) ? [TTS_TOOLS.qqbotVoice] : []) }
  const voicePrompt = (agent: Agent, toolStep?: ToolStep): string => {
    if (!visible(agent)) return ''
    const declared = toolStep?.agent === agent
      ? toolStep.declarations.some(tool => tool.name === TTS_TOOLS.qqbotVoice || tool.name === RUN_CODE_NAME)
      : !!ctx.tools.get(TTS_TOOLS.qqbotVoice, agent) || !!ctx.tools.get(RUN_CODE_NAME, agent)
    if (!declared) return ''
    return '当前 QQ 会话可选音色（仅包含已启用且可用的声音）：' + JSON.stringify(voices.catalog())
      + `\n用户明确指定声音时，在 ${TTS_TOOLS.speak} 或最终回复之前调用 ${TTS_TOOLS.qqbotVoice} 的 select，voiceId 必须使用上表 ID；仅这次或未说明时使用 scope turn，要求以后持续使用 scope conversation。用户要恢复默认时调用 reset 并选择对应 scope。询问可选声音时按上表回答，必要时调用 list 刷新；同名且无法判断时询问用户。不要把音色名称仅当成语气描述。未指定声音时沿用当前会话选择，没有选择或不可用时使用宿主默认音色。`
  }
  const exportAudio = async (_agent: Agent, request: SpeechRequest): Promise<SpeechArtifact> => {
    const signal = request.signal ? AbortSignal.any([request.signal, lifecycle.signal]) : lifecycle.signal
    signal.throwIfAborted()
    const audio = await speech.synthesize({ ...request, signal })
    signal.throwIfAborted()
    const artifact = await writeSpeechArtifact(audio, directory)
    if (signal.aborted) {
      await artifact.remove().catch(() => {})
      throw new TtsProviderError('tts-canceled', 'Speech synthesis canceled.', 499)
    }
    return artifact
  }
  ctx.provide('qqbotSpeech', {
    admitted: (agent, turn) => session.admitted(agent, turn), visible, voicePrompt, lastTurn: () => lastTurn,
    isQqTurn: agent => !!verifiedInput(agent), qqTurnValidator, say, exportAudio,
  })
  ctx.on('agent/inbox/claimed', ({ agent, turn, message }) => {
    const candidate = recordInput(agent, turn, message); syncSpeak(agent); if (candidate && !session.admitted(agent)) { void admit(agent, lifecycle.signal) }
  }, { global: true })
  ctx.on('session/event', (source, event) => {
    const agent = ctx.agents.get(source.id); if (!agent || agent.session !== source) return; const claimed = input.get(agent)
    if (event.type === 'assistant/message' && claimed?.candidate && claimed.verifiedKey && claimed.turn === event.data.turn) {
      const route = identity.inspectSync(agent.id); const header = source.requestHeader()
      if (route.kind === 'qqbot' && route.identity.key === claimed.verifiedKey && header) {
        const names = new Set(header.tools?.map(tool => tool.name) ?? [])
        const state = (name: string): QqToolStatus => names.has(name) ? 'available' : names.has(RUN_CODE_NAME) ? 'unknown' : 'missing'
        lastTurn = { time: event.time, sender: state(QQBOT_FILE_TOOL), voice: state(TTS_TOOLS.qqbotVoice) }
      }
    }
    if (event.type !== 'turn/start' && event.type !== 'turn/end') return
    if (claimed && (claimed.turn < event.data.turn || (event.type === 'turn/end' && claimed.turn === event.data.turn))) { input.delete(agent); syncSpeak(agent) }
  }, { global: true })
  ctx.on('agent/disposed', ({ agent }) => { input.delete(agent); voices.release(agent) })
  async function admit(agent: Agent, signal: AbortSignal): Promise<boolean> {
    signal.throwIfAborted(); if (available(agent)) { syncSpeak(agent); return true } const candidate = input.get(agent); if (!candidate?.candidate) return false
    const delivery = speech.conversationDelivery?.('qqbot'); if (!delivery) { ctx.logger.debug(`QQ speech route skipped for agent=${agent.id}: delivery unavailable`); return false }
    const routeSignal = lifecycle.signal; let check = candidate.pending
    if (!check) {
      let passed = false
      const pendingCheck = (async () => {
        if (!await delivery.policy.supports(agent, routeSignal)) { ctx.logger.debug(`QQ speech route skipped for agent=${agent.id}: policy unsupported`); return false }
        const route = await identity.inspect(agent.id, routeSignal)
        if (route.kind !== 'qqbot') { ctx.logger.debug(`QQ speech route skipped for agent=${agent.id}: identity=${route.kind}`); return false } routeSignal.throwIfAborted()
        if (input.get(agent) !== candidate || !candidate.candidate) return false
        const admitted = session.admit(agent, candidate.turn, async admitSignal => {
          const current = await identity.inspect(agent.id, admitSignal)
          if (ctx.agents.get(agent.id) !== agent || current.kind !== 'qqbot' || current.identity.key !== route.identity.key) { throw new TtsProviderError('qqbot-identity-unavailable') }
        })
        if (!admitted) ctx.logger.debug(`QQ speech route skipped for agent=${agent.id}: session turn=${candidate.turn} not active`); passed = admitted; if (admitted) syncSpeak(agent)
        return admitted
      })().catch((error: unknown) => { if (routeSignal.aborted) return false; ctx.logger.warn(`QQ speech route check failed for agent=${agent.id}`, error); return false }).finally(() => { if (!passed && candidate.pending === pendingCheck) delete candidate.pending })
      candidate.pending = check = pendingCheck
    }
    const admitted = await abortable(check, signal); syncSpeak(agent); return admitted
  }
  ctx.on('agent/pre-step', async ({ agent, signal, turn, messages }, next) => {
    for (const message of messages) recordInput(agent, turn, message); if (input.get(agent)?.turn === turn) await admit(agent, signal); else syncSpeak(agent); return next()
  }, { global: true })
  ctx.inject(['systemPrompt'], child => {
    child.systemPrompt.context({
      name: 'xiaomi:qqbot-speech', order: 310, required: true, interpolate: false,
      text: ({ agent, toolStep }) => {
        if (!agent || !visible(agent)) return ''; const automatic = speech.isAutomaticDeliveryEnabled('qqbot')
        const speak = toolStep !== undefined && toolStep.agent === agent ? toolStep.declarations.find(tool => tool.name === TTS_TOOLS.speak) : ctx.tools.get(TTS_TOOLS.speak, agent)
        return (automatic ? 'QQ 会自动朗读本轮的最终回复。普通聊天直接输出正文。' : '')
          + (speak ? `用户要求语音时直接调用 ${TTS_TOOLS.speak}，把完整语音正文放在 text，不要先发文字铺垫。自动朗读开启时，用户明确指定语气、情绪或方言也可调用 ${TTS_TOOLS.speak}，并传入 speechInstruction。语音送达后本轮会结束；只有用户同时要求文字时才设 replyWithText: true，接着发所需正文。` : '')
          + `用户指定音色时，按可用音色列表先调用 ${TTS_TOOLS.qqbotVoice} 选择，再朗读；自动朗读和 ${TTS_TOOLS.speak} 都会使用选择。`
      },
    })
    child.systemPrompt.context({
      name: 'xiaomi:qqbot-voice-catalog', order: 311, required: true, interpolate: false, text: ({ agent, toolStep }) => agent ? voicePrompt(agent, toolStep) : '',
    })
  })
}
