import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { scopeOf, type ScopeKey } from '@deepseek-ai/dsh-scope'
import { AgentToolRegistry, NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { RUN_CODE_NAME } from '@deepseek-ai/dsh-tools'
import { MEME_MOODS } from './types/meme-packs.js'
import { isQqbotDelivery } from './host/qqbot-delivery-signal.js'
import { sendWhaleMeme } from './host/qqbot-media.js'
import { TtsProviderError } from './host/provider-error.js'
import type { QqMemoryInput } from './host/qqbot-companion.js'
import { cachedWhalePersona } from './host/whale-persona.js'
import type {} from './qqbot.js'
export { buildQqbotPersona, cleanupQqbotMemes } from './host/qqbot-media.js'
export const name = 'qqbot-whale-memes'
export const inject = ['tools']
/** 桌面/终端/计划类工具：QQ 里既用不上又有风险，直接从工具列表移除。 */
const UNSUPPORTED_TOOLS = [
  'enter_worktree', 'exit_worktree',
  'terminal_open', 'terminal_close', 'terminal_read', 'terminal_send', 'terminal_signal', 'terminal_list',
  'user_terminal_list', 'user_terminal_read',
  'timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply',
]
export function apply(ctx: Context): void {
  const allowed = new Set(['speak', 'synthesize_speech', 'web_search', 'web_fetch', 'ask_user_question'])
  try { ctx.tools.restrict({ deny: UNSUPPORTED_TOOLS }) } catch { /* 非作用域上下文时忽略；下方 guard 仍会拦截 */ }
  ctx.tools.guard(exec => !exec.agent || exec.agent.session.header.origin === 'subagent'
    ? 'A QQ conversation is required.'
    : allowed.has(exec.name) || exec.name.startsWith('qqbot_') || exec.name === RUN_CODE_NAME && isQqbotDelivery(exec) ? undefined : 'Desktop workspace tools are unavailable in QQ.')
  ctx.inject(['systemPrompt', 'qqbotMemes', 'qqbotCompanion', 'qqbotSettings'], registerQqbotFeatures)
}
function registerQqbotFeatures(ctx: Context): void {
  const persona = cachedWhalePersona(
    () => ctx.qqbotSettings.current(),
    () => ({
      signature: ctx.qqbotMemes.promptSignature(),
      available: ctx.qqbotMemes.available(),
      summary: ctx.qqbotMemes.promptSummary(),
    }),
  )
  const personaWithoutMemes = cachedWhalePersona(() => ({ ...ctx.qqbotSettings.current(), memes: { enabled: false } }))
  ctx.systemPrompt.section({
    name: 'deployment:persona-prefix', order: ctx.systemPrompt.getSectionOrder?.('DEPLOYMENT_PERSONA_PREFIX') ?? 0, complete: true, interpolate: false,
    text: ({ agent, toolStep }) => {
      const bridge = ctx.get('qqbotSpeech')
      const text = agent && !bridge?.isQqTurn(agent) ? personaWithoutMemes() : persona()
      const voices = agent ? bridge?.voicePrompt(agent, toolStep) : ''
      return voices ? `${text}\n\n${voices}` : text
    },
  })
  ctx.systemPrompt.context({ name: 'xiaomi:qqbot-voice-catalog', order: 311, required: true, interpolate: false, text: '' })
  ctx.systemPrompt.context({ name: 'xiaomi:qqbot-memory', order: 300, required: true, interpolate: false, text: ({ agent }) => agent ? ctx.qqbotCompanion.context(agent) : '' })
  ctx.systemPrompt.context({
    name: 'xiaomi:qqbot-speech', order: 310, required: true, interpolate: false,
    text: ({ agent }) => {
      const speech = ctx.get('speechSynthesis'); const bridge = ctx.get('qqbotSpeech'); if (agent && bridge && (!bridge.visible(agent) || !speech?.hasDelivery('qqbot'))) return ''
      const provider = speech?.currentProvider?.() ?? 'xiaomi'; const engine = speech?.engineState?.()
      const external = engine?.external ?? (engine?.provider.startsWith('external:') ? engine : undefined)
      const externalTags = external?.models?.filter(model => model.audioTags?.length).map(model => ({ model: model.id, tags: model.audioTags!.map(tag => tag.value) })) ?? []
      return JSON.stringify({ automaticSpeech: speech?.isAutomaticDeliveryEnabled?.('qqbot') === true, delivery: 'qqbot', provider, voice: 'selected-qq-voice-or-saved-host-settings' })
        + '\n'
        + '用户指定音色时，先按当前可选音色列表调用 qqbot_voice 的 select，再朗读；自动朗读和 speak 都会使用该选择。'
        + 'automaticSpeech 为 true 时，输出最终正文，宿主在本轮成功结束后自动发送语音，不要另调 speak；但用户明确要求本轮换一种语气、情绪、方言或表达方式时例外：调用 speak 并传入 speechInstruction，它会取代本轮自动语音。为 false 时普通聊天回复文字。用户明确要求语音时调用 speak，传正文；若同时指定了语气、情绪、方言或表达方式，再传 speechInstruction（与正文同语言，简洁描述），使用 QQ 已选音色或宿主默认音色。合成失败且尚未发送音频时，允许增加 provider 参数，在 xiaomi、doubao、fish 与 breeze 之间切换服务商重试一次（仅使用已配置的服务商），新服务商支持语音指令时保留 speechInstruction；移除原供应商标签，再按新供应商能力决定是否添加标签。所选服务商已保存的模型和音色不变。'
        + (provider === 'breeze'
          ? '当前服务商是 Breeze：仅在 speak 的 text 中，可按实际情绪或动作在自然停顿处加入 speak 工具说明里 Breeze audio tags 清单中的标签，每次少量、不要堆叠；中文正文用方括号标签，英文正文用圆括号标签，不混用，只使用清单内的精确拼写。普通聊天回复和自动语音正文都不要写标签。'
          : provider.startsWith('external:') && speech?.supportsAudioTags?.() === true
            ? '当前外部模型支持音频标签：仅使用当前模型目录中列出的标签，按需少量放入 speak 的 text。'
          : provider === 'xiaomi' && speech?.supportsAudioTags?.() === true
            ? '当前服务商是小米 MiMo 预置音色：仅在 speak 的 text 中按需使用 Xiaomi MiMo audio tags。句首可用 (温柔 俏皮) 指定整体风格，句内可用 [轻笑]、（紧张，深呼吸）等标签；支持中英文、自定义声音描述及组合，只写可听见的语气、情绪、呼吸或哭笑，不写身体动作，少量不堆叠。唱歌必须在 text 最开头放 (唱歌)、(sing) 或 (singing)。普通聊天回复和自动语音正文不要写标签。'
            : '当前服务商或模型不支持音频标签：speak 的 text 和普通回复都只写可朗读的正文，用 speechInstruction 描述语气；小米 VoiceDesign 也遵守此规则。')
        + (externalTags.length ? `已接入外部音色可用的模型标签：${JSON.stringify(externalTags)}。选择对应外部音色时只使用该模型列出的标签。` : '')
        + '已取消、发送受限、已发送部分音频或发送结果不明时不要自动重发。发语音时直接调用 speak，正文放在 text，不要先发文字铺垫。语音送达后本轮会结束；只有用户同时要求文字时才设 replyWithText: true，接着发所需正文。重试仍失败时使用文字回复。'
    },
  })
  ctx.on('agent/pre-step', async ({ agent }, next) => {
    if (ctx.qqbotSettings.current().memory.enabled) { try { await ctx.qqbotCompanion.prepare(agent) } catch { /* Memory reports its diagnostic; voice and text remain available. */ } }
    return next()
  })
  ctx.on('agent/disposed', ({ agent }) => { ctx.qqbotCompanion.release(agent) }); registerQqbotMemeTool(ctx); registerQqbotCompanionTools(ctx)
}
export function registerQqbotCompanionTools(ctx: Context): void {
  const output = { schema: { type: 'object' as const, additionalProperties: true }, render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }] }
  const registry = new AgentToolRegistry()
  registry.register({
    name: 'qqbot_memory',
    description: 'Manage local memory for this QQ conversation only. Save explicit stable requirements/preferences during normal chat; update by ID, list, forget, clear, pause or resume. Topics are short labels to continue during a later normal conversation; they do not schedule messages. Group memory is public to this group, not individual profiles. No background model calls. Confirm saving only after success.',
    parameters: { type: 'object', properties: {
      action: { type: 'string', enum: ['save', 'list', 'forget', 'clear', 'pause', 'resume'] }, id: { type: 'string', maxLength: 64 },
      kind: { type: 'string', enum: ['preference', 'requirement', 'topic'] }, text: { type: 'string', minLength: 1, maxLength: 300 },
      expiresInDays: { type: 'number', exclusiveMinimum: 0, maximum: 30 },
    }, required: ['action'], additionalProperties: false },
    output,
    execute(args, exec) {
      if (!exec.agent) throw new TtsProviderError('qqbot-agent-required')
      if (!ctx.qqbotSettings.current().memory.enabled) throw new TtsProviderError('qqbot-memory-disabled', 'QQ memory is disabled in settings.', 409)
      return ctx.qqbotCompanion.memory(exec.agent, args as QqMemoryInput, exec.signal)
    },
  })
  ctx.tools.include(registry); const checks = new WeakMap<Agent, object>()
  const sync = async (agent: Agent, signal?: AbortSignal): Promise<void> => {
    const token = {}; checks.set(agent, token); if (!ctx.qqbotSettings.current().memory.enabled) { registry.set(agent, []); return }
    const route = await ctx.qqbotCompanion.identity.inspect(agent.id, signal); signal?.throwIfAborted(); if (checks.get(agent) !== token) return
    registry.set(agent, route.kind === 'qqbot' && ctx.qqbotSettings.current().memory.enabled ? ['qqbot_memory'] : [])
  }
  const syncInBackground = (agent: Agent): void => { void sync(agent).catch(() => {}) }; const scoped = scopeOf(ctx) as Agent | undefined; if (scoped) syncInBackground(scoped)
  for (const agent of ctx.get('agents')?.list?.() ?? []) syncInBackground(agent); ctx.on('agent/created', async ({ agent, signal }) => { await sync(agent, signal) })
  ctx.on('agent/inbox/claimed', ({ agent }) => { syncInBackground(agent) }); ctx.on('agent/pre-step', async ({ agent, signal }, next) => { await sync(agent, signal); return next() })
}
const MAX_RECENT_MEMES = 6
export function registerQqbotMemeTool(ctx: Context, options: { directory?: string } = {}): void {
  const memes = ctx.qqbotMemes
  const enabled = () => ctx.qqbotSettings.current().memes?.enabled !== false
  const lifetime = new AbortController()
  const pending = new Set<Promise<unknown>>()
  const recentByAgent = new WeakMap<Agent, string[]>()
  ctx.effect(() => async () => { lifetime.abort(); await Promise.allSettled(pending) })
  const registry = new NativeToolRegistry()
  registry.register({
    name: 'qqbot_send_meme',
    description: 'Send one Whale Girl reaction image in a turn prompted from QQ by mood tag and optional short scene description.',
    parameters: {
      type: 'object',
      properties: {
        tag: { type: 'string', enum: [...MEME_MOODS], description: 'Emotion bucket: happy, angry, sad, shy, confused, or daily.' },
        query: { type: 'string', maxLength: 100, description: 'Optional short Chinese caption or keyword describing the scene.' },
      },
      required: ['tag'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          adapter: { type: 'string' },
          tag: { type: 'string' },
          caption: { type: 'string' },
          pack: { type: 'string' },
          messageId: { type: 'string' },
          target: { type: 'string' },
        },
        required: ['adapter', 'tag', 'caption'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const agent = exec.agent
      const validateRoute = agent && ctx.get('qqbotSpeech')?.qqTurnValidator(agent)
      if (!agent || !validateRoute) throw new TtsProviderError('qqbot-agent-required', 'Send memes in a turn prompted from QQ.', 400)
      if (!enabled()) throw new TtsProviderError('qqbot-memes-disabled', 'QQ Whale Girl memes are disabled in settings.', 409)
      if (!memes.available()) throw new TtsProviderError('qqbot-meme-unavailable', 'No meme pack is currently installed.', 409)
      const payload = (args && typeof args === 'object' ? args : {}) as { tag?: unknown; query?: unknown }
      const tag = typeof payload.tag === 'string' ? payload.tag : ''
      const query = typeof payload.query === 'string' ? payload.query : ''
      const recent = recentByAgent.get(agent) ?? []
      const picked = memes.pick({ tag, query, excludePaths: recent })
      if (!picked) throw new TtsProviderError('qqbot-meme-unavailable', 'No matching meme is available right now.', 404)
      const signal = AbortSignal.any([exec.signal, lifetime.signal])
      const task = sendWhaleMeme(ctx, picked, { agent, signal, validateRoute }, options.directory).then(result => {
        const nextRecent = [...recent.filter(item => item !== picked.path), picked.path].slice(-MAX_RECENT_MEMES)
        recentByAgent.set(agent, nextRecent)
        return { ...result, tag: picked.tag, caption: picked.caption, pack: picked.packId }
      })
      pending.add(task)
      const done = () => { pending.delete(task) }
      void task.then(done, done)
      return task
    },
  })
  const visible = (scope?: ScopeKey): boolean => scope === undefined
    || (enabled() && memes.available() && ctx.get('qqbotSpeech')?.isQqTurn(scope as Agent) === true)
  ctx.tools.include({
    get: (name, scope) => visible(scope) ? registry.get(name, scope) : undefined,
    getAll: scope => visible(scope) ? registry.getAll(scope) : [],
  })
}
