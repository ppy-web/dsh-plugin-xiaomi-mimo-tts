import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Sessions from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Agents, { agentEvents } from '@deepseek-ai/dsh-agent'
import Presets from '@deepseek-ai/dsh-agent-preset-registry'
import ToolsService from '@deepseek-ai/dsh-tools'
import { AgentToolRegistry, NativeToolRegistry, ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { createScope } from '@deepseek-ai/dsh-scope'
import { createQqbotSpeechDelivery } from '../lib/qqbot.js'
import * as qqbotSpeech from '../lib/qqbot.js'
import * as speechAgent from '../lib/speech-agent.js'
import * as whaleAgent from '../lib/whale-agent.js'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadClientModule } from './helpers/client-modules.mjs'
import { readFileSync } from 'node:fs'
import * as yaml from 'js-yaml'

const settle = () => new Promise(resolve => setImmediate(resolve))

async function setup(run) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-qq-speech-'))
  const ctx = new Context()
  ctx.provide('systemPrompt', { tools() {} })
  ctx.plugin(ToolsService)
  await settle()
  assert.ok(ctx.tools)
  ctx.tools.setRoot(new NativeToolRegistry())
  const agent = { id: 'qq-agent' }
  const scope = createScope(ctx, agent)
  agent.ctx = scope.ctx
  const audio = { data: Buffer.from('\x02#!SILK_V3payload'), text: 'hello', format: 'silk', provider: 'xiaomi', contentType: 'audio/silk', durationMs: 100 }
  const adapter = createQqbotSpeechDelivery(ctx, directory)
  const signal = new AbortController().signal
  try { await run({ ctx, agent, audio, adapter, signal, directory }) } finally {
    await scope.dispose()
    await ctx.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
}

function registerSender(ctx, execute) {
  ctx.tools.register({
    name: 'qqbot_send_file', description: 'test QQ sender',
    parameters: { type: 'object', properties: { file_path: { type: 'string' } }, required: ['file_path'], additionalProperties: false },
    output: { schema: { type: 'object', properties: { messageId: { type: 'string' }, target: { type: 'string' } }, required: ['messageId', 'target'], additionalProperties: false }, render: () => [] },
    execute,
  })
}

test('QQ adapter passes the real Agent through the shared pipeline and cleans audio after the sender settles', async () => {
  await setup(async ({ ctx, agent, audio, adapter, signal, directory }) => {
    let sentPath
    registerSender(ctx, async (args, exec) => {
      assert.equal(exec.agent, agent)
      assert.deepEqual(Object.keys(args), ['file_path'])
      sentPath = args.file_path
      assert.deepEqual(await readFile(sentPath), audio.data)
      return { messageId: 'qq-message', target: 'c2c:current-peer' }
    })
    const results = []
    agent.ctx.on('tools/result', (exec, result) => { results.push({ exec, result }) })
    assert.deepEqual(await adapter.send(audio, { agent, signal }), { adapter: 'qqbot', messageId: 'qq-message', target: 'c2c:current-peer' })
    assert.equal(results.length, 1, 'delivery participates in normal tool policies and result observation')
    assert.equal(results[0].exec.name, 'qqbot_send_file')
    assert.equal(results[0].result.isError, false)
    await assert.rejects(readFile(sentPath), { code: 'ENOENT' })
    assert.deepEqual(await readdir(directory), [])
  })
})

test('a step-conditional QQ sender stays usable for out-of-band deliveries', async () => {
  await setup(async ({ ctx, agent, audio, adapter, signal }) => {
    const senderRegistry = new AgentToolRegistry()
    senderRegistry.register({
      name: 'qqbot_send_file', description: 'test QQ sender',
      parameters: { type: 'object', properties: { file_path: { type: 'string' } }, required: ['file_path'], additionalProperties: false },
      output: { schema: { type: 'object', properties: { messageId: { type: 'string' }, target: { type: 'string' } }, required: ['messageId', 'target'], additionalProperties: false }, render: () => [] },
      execute: async () => ({ messageId: 'conditional', target: 'group:peer' }),
    })
    ctx.tools.include(senderRegistry)
    senderRegistry.set(agent, ['qqbot_send_file'])
    await settle()
    assert.deepEqual(await adapter.send(audio, { agent, signal }), { adapter: 'qqbot', messageId: 'conditional', target: 'group:peer' })
  })
})

test('scoped policies can block QQ delivery; failure cleans temporary files without retrying', async () => {
  await setup(async ({ ctx, agent, audio, adapter, signal, directory }) => {
    let calls = 0
    registerSender(ctx, async () => { calls++; return { messageId: 'should-not-send', target: 'group:peer' } })
    agent.ctx.inject(['tools'], scoped => { scoped.tools.guard(() => 'denied by conversation policy') })
    await settle()
    await assert.rejects(adapter.send(audio, { agent, signal }), error => error.code === 'qqbot-send-failed')
    assert.equal(calls, 0)
    assert.deepEqual(await readdir(directory), [])
  })
  await setup(async ({ ctx, agent, audio, adapter, signal, directory }) => {
    let calls = 0
    registerSender(ctx, async () => { calls++; throw new Error('network result unknown') })
    await assert.rejects(adapter.send(audio, { agent, signal }), error => error.code === 'qqbot-send-failed')
    assert.equal(calls, 1)
    assert.deepEqual(await readdir(directory), [])
  })
})

test('missing, restricted or canceled QQ senders never produce a delivery', async () => {
  await setup(async ({ ctx, agent, audio, adapter, signal, directory }) => {
    await assert.rejects(adapter.send(audio, { agent, signal }), error => error.code === 'qqbot-send-tool-unavailable')
    registerSender(ctx, async () => assert.fail('must not send'))
    agent.ctx.inject(['tools'], scoped => { scoped.tools.restrict({ deny: ['qqbot_send_file'] }) })
    await settle()
    await assert.rejects(adapter.send(audio, { agent, signal }), error => error.code === 'qqbot-send-tool-unavailable')
    const controller = new AbortController(); controller.abort()
    await assert.rejects(adapter.send(audio, { agent, signal: controller.signal }))
    assert.deepEqual(await readdir(directory), [])
  })
})

test('QQ relay owns its adapter and separate preset and withdraws both on unload', async () => {
  const ctx = new Context(), adapters = new Map(), presets = new Map()
  ctx.provide('agentPresets', { async register(config) { presets.set(config.id, config); return () => presets.delete(config.id) } })
  ctx.provide('systemPrompt', { tools() {} })
  ctx.provide('speechSynthesis', { registerDelivery(adapter) { adapters.set(adapter.id, adapter); return () => adapters.delete(adapter.id) } })
  ctx.plugin(ToolsService)
  await settle()
  const plugin = ctx.plugin(qqbotSpeech)
  try {
    await plugin.await()
    assert.ok(adapters.has('qqbot'))
    const preset = presets.get('qq-speech-assistant')
    assert.ok(preset)
    assert.equal(preset.plugins.find(row => row.name === 'dsh-xiaomi-tts/speech-agent').config.delivery, 'qqbot')
    assert.ok(ctx.qqbotSettings.current().persona.name)
    await plugin.dispose()
    assert.equal(adapters.size, 0)
    assert.equal(presets.size, 0)
    const schema = new yaml.Schema([...yaml.JSON_SCHEMA.tags, yaml.defineScalarTag('tag:yaml.org,2002:js', { resolve: value => value })])
    const patch = yaml.load(readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8'), { schema })
    const entries = patch.flatMap(row => row.insert ?? [])
    assert.deepEqual(entries.filter(entry => entry.name === 'dsh-xiaomi-tts/qqbot').map(entry => entry.disabled), [true])
  } finally { await ctx.fiber.dispose() }
})

test('the Host advertises QQ voice capabilities for the lifetime of the relay', async () => {
  const { HostSpeechService } = await loadClientModule('src/host/speech-service.ts')
  const ctx = new Context(), speech = new HostSpeechService(() => ({ acceptExternalProviders: true }))
  ctx.provide('agentPresets', { async register() { return () => {} } })
  ctx.provide('systemPrompt', { tools() {} })
  ctx.provide('speechSynthesis', speech)
  try {
    await ctx.plugin(ToolsService).await()
    ctx.tools.setRoot(new NativeToolRegistry())
    assert.equal(speech.conversationDelivery('qqbot'), undefined)
    const relay = ctx.plugin(qqbotSpeech)
    await relay.await()
    assert.equal(speech.conversationDelivery('qqbot')?.format, 'silk')
    assert.equal(speech.conversationDelivery('qqbot')?.automatic, false)
    speech.setAutomaticDeliveryEnabled('qqbot', true)
    assert.equal(speech.conversationDelivery('qqbot')?.automatic, true)
    speech.setDeliveryEnabled('qqbot', false)
    assert.equal(speech.conversationDelivery('qqbot'), undefined)
    speech.setDeliveryEnabled('qqbot', true)
    await relay.dispose()
    assert.equal(speech.conversationDelivery('qqbot'), undefined)
  } finally {
    await ctx.fiber.dispose()
    await speech.dispose()
  }
})

test('QQ speech follows an existing preset, preserves desktop delivery and rejects stale QQ routes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-qq-bridge-'))
  const mapping = join(directory, 'model-prefs.json')
  const ctx = new Context(), sends = [], deliveries = [], scopes = [], speechRequests = []
  const failure = Promise.withResolvers()
  let adapter, automatic = true, duringSynthesis, fishEnabled = false
  const require = createRequire(import.meta.url)
  const modulePath = require.resolve('@deepseek-ai/dsh-system-prompt', { paths: [dirname(require.resolve('@deepseek-ai/dsh-agent'))] })
  const { default: SystemPrompt } = await import(pathToFileURL(modulePath).href)
  ctx.provide('whaleSettings', { current: () => ({ persona: qqbotSpeech.DEFAULT_WHALE_PERSONA, memory: { enabled: false } }) })
  ctx.provide('qqbotSpeechRules', { current: () => ({ maxAutoCharacters: 0, maxDurationMs: 0, providers: { fish: fishEnabled }, voices: [
    { id: 'moli', name: '茉莉', provider: 'xiaomi', model: 'mimo-v2.5-tts', voice: '茉莉', voiceDesignPrompt: '', configurationId: '' },
    { id: 'fish-voice', name: '隐藏声音', provider: 'fish', model: 's2.1-pro', voice: 'fish-secret-id', voiceDesignPrompt: '', configurationId: '' },
    { id: 'designed', name: '设计声音', provider: 'xiaomi', model: 'mimo-v2.5-tts-voicedesign', voice: '', voiceDesignPrompt: 'private voice description', configurationId: '' },
  ] }) })
  ctx.provide('speechSynthesis', {
    registerDelivery(value) {
      // Keep the actual QQ adapter and sender pipeline with an isolated media directory.
      adapter = { ...createQqbotSpeechDelivery(ctx, directory), conversation: value.conversation }
      return () => { adapter = undefined }
    },
    conversationDelivery: id => id === 'qqbot' && adapter ? { format: adapter.format, automatic, policy: adapter.conversation } : undefined,
    hasDelivery: id => id === 'file' || (id === 'qqbot' && !!adapter),
    isAutomaticDeliveryEnabled: id => id === 'qqbot' && automatic,
    async deliver(request, id, context) {
      if (id === 'file') return { adapter: 'file', path: '/fixture.wav' }
      speechRequests.push(request)
      await context.validateRoute?.(context.signal)
      await adapter.check(context)
      await duringSynthesis?.()
      return adapter.send({ data: Buffer.from(request.text), contentType: 'audio/silk', format: 'silk' }, context)
    },
  })
  try {
    await ctx.plugin(Loader).await()
    await ctx.plugin(Sessions).await()
    await ctx.plugin(Projections).await()
    await ctx.plugin(SystemPrompt, { includeHarnessIdentity: false }).await()
    await ctx.plugin(Agents).await()
    await ctx.plugin(ToolsService).await()
    ctx.tools.setRoot(new NativeToolRegistry())
    await ctx.plugin(Presets, { default: 'existing' }).await()
    ctx.loader.internal = { version: 'v2', async import(name) {
      if (name === 'dsh-xiaomi-tts/speech-agent') return speechAgent
      if (name === 'dsh-xiaomi-tts/whale-agent') return whaleAgent
      if (name === 'dsh-xiaomi-tts/qqbot-agent') return await import('../lib/qqbot-agent.js')
      if (name === '@deepseek-ai/dsh-time-context') return { apply() {} }
      throw new Error(name)
    } }
    await ctx.agentPresets.register({ id: 'existing', plugins: [] })
    await ctx.agentPresets.register({ id: 'shared-whale', plugins: [
      { id: 'persona', name: 'dsh-xiaomi-tts/whale-agent' },
      { id: 'speech', name: 'dsh-xiaomi-tts/speech-agent', config: { delivery: 'file', defaultMode: 'auto' } },
    ] })
    await ctx.agentPresets.register({ id: 'legacy-qq', plugins: [
      { id: 'speech', name: 'dsh-xiaomi-tts/speech-agent', config: { delivery: 'qqbot' } },
    ] })
    const plugin = ctx.plugin(qqbotSpeech)
    await plugin.await()
    ctx.qqbotCompanion.identity.path = mapping
    registerSender(ctx, async (args, { agent }) => {
      assert.deepEqual(Object.keys(args), ['file_path'])
      sends.push({ agent, text: await readFile(args.file_path, 'utf8') })
      return { messageId: 'audio', target: 'group:current' }
    })
    ctx.on('speech/delivered', event => { deliveries.push(event) })
    ctx.on('speech/failed', event => { failure.resolve(event) })
    const make = async (preset, meta = {}) => {
      const agent = { id: randomUUID() }
      const scope = createScope(ctx, agent)
      scopes.push(scope)
      agent.ctx = scope.ctx
      await scope.ctx.plugin({ inject: ['sessions'], apply(owner) {
        agent.session = owner.sessions.create(agent.id, { meta: { agentPreset: preset, ...meta } })
      } }).await()
      await ctx.agentPresets.mount(scope.ctx, preset)
      await scope.ctx.plugin({ inject: ['agents'], async apply(owner) { await owner.agents.register(agent) } }).await()
      return agent
    }
    const qq = await make('existing'), whale = await make('shared-whale'), legacy = await make('legacy-qq'), builtIn = await make('qq-speech-assistant')
    const desktop = await make('existing'), child = await make('existing', { origin: 'subagent', parentSession: qq.id })
    const peers = { 'qqbot:bot:group:room': qq.id, 'qqbot:bot:c2c:whale': whale.id, 'qqbot:bot:c2c:legacy': legacy.id, 'qqbot:bot:c2c:child': child.id, 'qqbot:bot:c2c:builtin': builtIn.id }
    const map = (rows = peers) => writeFile(mapping, JSON.stringify({ sessionIds: rows }))
    await map()
    const turns = new WeakMap()
    const start = async (agent, source = { kind: 'user' }) => {
      const turn = (turns.get(agent) ?? 0) + 1
      turns.set(agent, turn)
      const signal = new AbortController().signal
      const modelSelection = { provider: 'test', model: 'test' }
      const message = createUserMessage({ content: [{ type: 'text', text: '你好' }], source })
      agent.session.append('turn/start', { turn })
      const events = agentEvents(ctx, agent)
      events.emit('agent/inbox/claimed', { turn, message })
      // The real agent captures tools and begins prompt assembly before pre-step.
      const toolStep = ToolStep.capture(ctx.tools, agent)
      const prompt = await ctx.systemPrompt.assemble({ scope: agent, agent, toolStep })
      await events.waterfall('agent/pre-step', { turn, step: 1, messages: [message], signal, modelSelection }, async () => ({ kind: 'enter', messages: [message] }))
      return {
        toolStep, prompt,
        async speak(text, options = {}) {
          const { results: [{ result }] } = await ctx.tools.execute({
            calls: [{ type: 'tool-call', id: randomUUID(), name: 'speak', arguments: JSON.stringify({ text, ...options }) }],
            agent, signal, toolStep,
          })
          return result
        },
        finish(text, kind = 'completed') {
          if (text) agent.session.append('assistant/message', { turn, step: 1, stream: [],
            message: { id: randomUUID(), role: 'assistant', source: { kind: 'model', ...modelSelection }, content: [{ type: 'text', text }] },
          }, { surfaceOp: 'append' })
          agent.session.append('turn/end', { turn, reason: kind === 'completed' ? { kind } : { kind, cause: { kind: 'user' } } })
        },
      }
    }
    const delivered = async count => {
      for (let tries = 0; deliveries.length < count && tries < 150; tries++) await new Promise(resolve => setTimeout(resolve, 10))
      assert.equal(deliveries.length, count)
    }
    const hasSpeak = step => step.declarations.some(tool => tool.name === 'speak')
    let turn = await start(qq)
    assert.ok(hasSpeak(turn.toolStep))
    assert.ok(turn.toolStep.declarations.some(tool => tool.name === 'qqbot_voice'), 'the first model step must receive voice selection')
    assert.ok(turn.prompt.contexts.some(part => part.text.includes('茉莉') && part.text.includes('moli')), 'other presets receive the current voice catalog')
    turn.finish('普通预设自动传声')
    await delivered(1)
    assert.deepEqual(sends, [{ agent: qq, text: '普通预设自动传声' }])
    turn = await start(whale)
    const mixed = await turn.speak('桌面预设的 QQ 语音', { replyWithText: true })
    assert.equal(mixed.value.adapter, 'qqbot')
    assert.equal(mixed.concludesTurn, undefined)
    turn.finish('桌面预设的 QQ 语音')
    await delivered(2)
    turn = await start(legacy)
    turn.finish('已有 QQ 交付配置')
    await delivered(3)
    assert.equal(sends[2].text, '已有 QQ 交付配置')
    turn = await start(builtIn)
    const systemText = turn.prompt.sections.map(part => part.text).join('\n')
    assert.ok(systemText.includes('茉莉') && systemText.includes('moli'), 'the QQ persona includes the allowed catalog in its system prompt')
    assert.ok(systemText.includes('设计声音'))
    assert.ok(!systemText.includes('隐藏声音') && !systemText.includes('fish-secret-id') && !systemText.includes('private voice description'))
    turn.finish('内置预设也只发送一次')
    await delivered(4)
    assert.deepEqual(sends[3], { agent: builtIn, text: '内置预设也只发送一次' })

    turn = await start(whale, { kind: 'user', rpcId: randomUUID() })
    const desktopSpeech = await turn.speak('从 DSH 打开同一会话')
    assert.equal(desktopSpeech.value.adapter, 'file')
    assert.equal(desktopSpeech.concludesTurn, undefined, 'desktop can still present the local file')
    turn.finish('桌面本地交付')
    await delivered(5)
    for (const agent of [desktop, child]) {
      turn = await start(agent)
      assert.equal(hasSpeak(turn.toolStep), false)
      assert.equal(turn.toolStep.declarations.some(tool => tool.name === 'qqbot_voice'), false)
      assert.ok([...turn.prompt.sections, ...turn.prompt.contexts].every(part => !part.text.includes('设计声音')))
      turn.finish('不发送到 QQ')
    }
    turn = await start(builtIn, { kind: 'user', rpcId: randomUUID() })
    assert.equal(turn.toolStep.declarations.some(tool => tool.name === 'qqbot_voice'), false)
    assert.ok(turn.prompt.sections.every(part => !part.text.includes('设计声音')), 'desktop turns must not receive the QQ catalog')
    turn.finish()
    turn = await start(qq, { kind: 'user', rpcId: randomUUID() })
    assert.equal(hasSpeak(turn.toolStep), false)
    turn.finish('桌面回复')
    await settle()
    assert.equal(sends.length, 4)

    // Mid-turn QQ steer (interrupt mode) arriving during a desktop-started turn adopts QQ voice admission.
    turn = await start(qq, { kind: 'user', rpcId: randomUUID() })
    assert.equal(hasSpeak(turn.toolStep), false)
    {
      const steerTurn = turns.get(qq)
      const steerSignal = new AbortController().signal
      const steerMsg = createUserMessage({ content: [{ type: 'text', text: 'QQ 插话' }], source: { kind: 'user' } })
      const events = agentEvents(ctx, qq)
      events.emit('agent/inbox/claimed', { turn: steerTurn, message: steerMsg })
      await events.waterfall('agent/pre-step', { turn: steerTurn, step: 2, messages: [steerMsg], signal: steerSignal, modelSelection: { provider: 'test', model: 'test' } }, async () => ({ kind: 'enter', messages: [steerMsg] }))
      const steerTools = ToolStep.capture(ctx.tools, qq)
      assert.ok(hasSpeak(steerTools), 'QQ steer mid-turn must enable speak tool')
    }
    turn.finish('插话后自动语音')
    await delivered(6)
    assert.deepEqual(sends[4], { agent: qq, text: '插话后自动语音' })

    automatic = false
    turn = await start(qq)
    const voice = await turn.speak('按需发送')
    assert.equal(voice.value.adapter, 'qqbot')
    assert.equal(voice.concludesTurn, true)
    turn.finish()
    await delivered(7)
    turn = await start(qq)
    duringSynthesis = () => map({ ...peers, 'qqbot:bot:group:room': 'new-session' })
    assert.equal((await turn.speak('已换会话')).isError, true)
    assert.equal((await failure.promise).code, 'qqbot-identity-unavailable')
    duringSynthesis = undefined
    turn.finish('保留文字回复')
    assert.equal(sends.length, 6)

    await map()
    automatic = true
    for (const agent of [qq, builtIn]) {
      for (const manual of [false, true]) {
        const before = sends.length, beforeDelivered = deliveries.length
        const text = manual ? '重新接管后按需发声' : '重新接管后自动发声'
        turn = await start(agent)
        const signal = new AbortController().signal
        const modelSelection = { provider: 'test', model: 'test' }
        const events = agentEvents(ctx, agent)
        const steer = async (source, step) => {
          const message = createUserMessage({ content: [{ type: 'text', text: '插话' }], source })
          events.emit('agent/inbox/claimed', { turn: turns.get(agent), message })
          await events.waterfall('agent/pre-step', { turn: turns.get(agent), step, messages: [message], signal, modelSelection }, async () => ({ kind: 'enter', messages: [message] }))
          return ToolStep.capture(ctx.tools, agent)
        }
        await steer({ kind: 'user', rpcId: randomUUID() }, 2)
        await assert.rejects(ctx.qqbotSpeech.say(agent, { text: '桌面插话期间不发送', signal }), error => error.code === 'qqbot-voice-unavailable')
        const qqTools = await steer({ kind: 'user' }, 3)
        if (manual) {
          const { results: [{ result }] } = await ctx.tools.execute({
            calls: [{ type: 'tool-call', id: randomUUID(), name: 'speak', arguments: JSON.stringify({ text }) }],
            agent, signal, toolStep: qqTools,
          })
          assert.equal(result.isError, false)
          assert.equal(result.value.adapter, 'qqbot')
        }
        turn.finish(text)
        await delivered(beforeDelivered + 1)
        assert.deepEqual(sends.slice(before), [{ agent, text }])
      }
    }
    turn = await start(builtIn)
    assert.ok(turn.toolStep.declarations.some(tool => tool.name === 'qqbot_voice'))
    for (const args of [{ action: 'select', scope: 'turn', voiceId: 'moli' }]) {
      const { results: [{ result }] } = await ctx.tools.execute({
        calls: [{ type: 'tool-call', id: randomUUID(), name: 'qqbot_voice', arguments: JSON.stringify(args) }],
        agent: builtIn, signal: new AbortController().signal, toolStep: turn.toolStep,
      })
      assert.equal(result.isError, false)
    }
    let beforeDelivered = deliveries.length
    turn.finish('选定的音色')
    await delivered(beforeDelivered + 1)
    assert.equal(speechRequests.at(-1).voice, '茉莉')
    turn = await start(builtIn)
    const { results: [{ result: selected }] } = await ctx.tools.execute({
      calls: [{ type: 'tool-call', id: randomUUID(), name: 'qqbot_voice', arguments: JSON.stringify({ action: 'select', scope: 'turn', voiceId: 'moli' }) }],
      agent: builtIn, signal: new AbortController().signal, toolStep: turn.toolStep,
    })
    assert.equal(selected.isError, false)
    beforeDelivered = deliveries.length
    assert.equal((await turn.speak('直接用选定声音说话')).isError, false)
    turn.finish()
    await delivered(beforeDelivered + 1)
    assert.equal(speechRequests.at(-1).voice, '茉莉', 'manual speech uses the selected voice, not only a style instruction')
    turn = await start(builtIn)
    beforeDelivered = deliveries.length
    turn.finish('下一轮恢复默认')
    await delivered(beforeDelivered + 1)
    assert.equal(speechRequests.at(-1).voice, undefined)
    fishEnabled = true
    turn = await start(builtIn)
    assert.ok(turn.prompt.sections.some(part => part.text.includes('隐藏声音')), 'provider changes must appear in the next prompt')
    turn.finish()
    let liftVoiceRestriction
    await builtIn.ctx.inject(['tools'], child => { liftVoiceRestriction = child.tools.restrict({ deny: ['qqbot_voice'] }) })
    turn = await start(builtIn)
    assert.equal(turn.toolStep.declarations.some(tool => tool.name === 'qqbot_voice'), false)
    assert.ok(turn.prompt.sections.every(part => !part.text.includes('设计声音')), 'a restricted tool must not be advertised in the system prompt')
    turn.finish()
    liftVoiceRestriction()

    // Status reflects the declarations actually sent for verified QQ replies,
    // including scoped restrictions and an unchanged header on the next turn.
    automatic = false
    const { readQqbotStatus } = await loadClientModule('src/host/qqbot-status.ts')
    const logHeader = (agent, names) => {
      const tools = names.map(name => ({ name, description: 'fixture', parameters: { type: 'object', properties: {} } }))
      agent.session.append('request/header', { reason: 'change', header: { config: { provider: 'test', model: 'test' }, tools } })
    }
    assert.equal(readQqbotStatus(ctx).relayReady, true)
    let liftSenderRestriction
    await builtIn.ctx.inject(['tools'], child => { liftSenderRestriction = child.tools.restrict({ deny: ['qqbot_send_file'] }) })
    turn = await start(builtIn)
    logHeader(builtIn, turn.toolStep.declarations.map(tool => tool.name))
    turn.finish('受限制的 QQ 回复')
    let status = readQqbotStatus(ctx)
    assert.equal(status.sender, 'available', 'global registration remains visible')
    assert.equal(status.lastTurn.sender, 'missing')
    assert.equal(status.lastTurn.voice, 'missing')
    const lastVerified = status.lastTurn

    turn = await start(builtIn, { kind: 'user', rpcId: randomUUID() })
    logHeader(builtIn, ['run_code'])
    turn.finish('桌面回复不改变 QQ 状态')
    assert.deepEqual(readQqbotStatus(ctx).lastTurn, lastVerified)

    liftSenderRestriction()
    turn = await start(builtIn)
    logHeader(builtIn, turn.toolStep.declarations.map(tool => tool.name))
    turn.finish('恢复的 QQ 回复')
    status = readQqbotStatus(ctx)
    assert.equal(status.lastTurn.sender, 'available')
    assert.equal(status.lastTurn.voice, 'available')

    turn = await start(builtIn)
    turn.finish('复用上一次请求头')
    status = readQqbotStatus(ctx)
    assert.equal(status.lastTurn.sender, 'available')
    assert.equal(status.lastTurn.voice, 'available')

    turn = await start(builtIn)
    logHeader(builtIn, ['run_code'])
    turn.finish('程序工具模式的 QQ 回复')
    status = readQqbotStatus(ctx)
    assert.equal(status.lastTurn.sender, 'unknown')
    assert.equal(status.lastTurn.voice, 'unknown')

    assert.deepEqual(await readdir(directory), ['model-prefs.json'])
    await plugin.dispose()
    assert.equal(ctx.speechSynthesis.conversationDelivery('qqbot'), undefined)
    assert.equal(ctx.tools.get('speak', qq), undefined)
  } finally {
    for (const scope of scopes) await scope.dispose()
    await ctx.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})

test('resolveQqbotHome uses valid absolute QQBOT_DATA_DIR and falls back for blank or relative values', () => {
  const userHome = join(tmpdir(), 'qq-home-base')
  const customDir = join(tmpdir(), 'custom-qqbot-data')
  assert.equal(qqbotSpeech.resolveQqbotHome(`  ${customDir}  `, userHome), customDir)
  assert.equal(qqbotSpeech.resolveQqbotHome('relative/qqbot-dir', userHome), join(userHome, '.dsh-qqbot'))
  assert.equal(qqbotSpeech.resolveQqbotHome('   ', userHome), join(userHome, '.dsh-qqbot'))
  assert.equal(qqbotSpeech.resolveQqbotHome(undefined, userHome), join(userHome, '.dsh-qqbot'))
})

test('QQ speech retries transient mapping gaps, accepts pre-step fallback, and blocks desktop rpcId turns', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-qq-compat-'))
  const mapping = join(directory, 'model-prefs.json')
  const ctx = new Context(), sends = [], scopes = [], toolErrors = []
  ctx.provide('systemPrompt', { tools() {}, section() {}, context() {} })
  ctx.provide('whaleSettings', { current: () => ({ persona: qqbotSpeech.DEFAULT_WHALE_PERSONA, memory: { enabled: false } }) })
  ctx.provide('speechSynthesis', {
    registerDelivery(value) {
      const adapter = { ...createQqbotSpeechDelivery(ctx, directory), conversation: value.conversation }
      this.adapter = adapter
      return () => { this.adapter = undefined }
    },
    conversationDelivery(id) {
      return id === 'qqbot' && this.adapter ? { format: this.adapter.format, automatic: false, policy: this.adapter.conversation } : undefined
    },
    hasDelivery(id) { return id === 'file' || (id === 'qqbot' && !!this.adapter) },
    isAutomaticDeliveryEnabled: () => false,
    async deliver(request, id, context) {
      if (id === 'file') return { adapter: 'file', path: '/fixture.wav' }
      await context.validateRoute?.(context.signal)
      await this.adapter.check(context)
      return this.adapter.send({ data: Buffer.from(request.text), contentType: 'audio/silk', format: 'silk' }, context)
    },
  })
  try {
    await ctx.plugin(Loader).await()
    await ctx.plugin(Sessions).await()
    await ctx.plugin(Projections).await()
    await ctx.plugin(Agents).await()
    await ctx.plugin(ToolsService).await()
    ctx.tools.setRoot(new NativeToolRegistry())
    await ctx.plugin(Presets, { default: 'existing' }).await()
    ctx.loader.internal = { version: 'v2', async import(name) {
      if (name === 'dsh-xiaomi-tts/speech-agent') return speechAgent
      if (name === 'dsh-xiaomi-tts/whale-agent') return whaleAgent
      if (name === 'dsh-xiaomi-tts/qqbot-agent') return await import('../lib/qqbot-agent.js')
      if (name === '@deepseek-ai/dsh-time-context') return { apply() {} }
      throw new Error(name)
    } }
    await ctx.agentPresets.register({ id: 'existing', plugins: [] })
    const plugin = ctx.plugin(qqbotSpeech)
    await plugin.await()
    ctx.qqbotCompanion.identity.path = mapping
    registerSender(ctx, async (args, { agent }) => {
      sends.push({ agent, text: await readFile(args.file_path, 'utf8') })
      return { messageId: 'audio', target: 'c2c:peer' }
    })
    const make = async preset => {
      const agent = { id: randomUUID() }
      const scope = createScope(ctx, agent)
      scopes.push(scope)
      agent.ctx = scope.ctx
      agent.ctx.on('tools/result', (_exec, result) => {
        if (result.isError) toolErrors.push(result)
      })
      await scope.ctx.plugin({ inject: ['sessions'], apply(owner) {
        agent.session = owner.sessions.create(agent.id, { meta: { agentPreset: preset } })
      } }).await()
      await ctx.agentPresets.mount(scope.ctx, preset)
      await scope.ctx.plugin({ inject: ['agents'], async apply(owner) { await owner.agents.register(agent) } }).await()
      return agent
    }
    const qq = await make('existing')
    const builtIn = await make('qq-speech-assistant')
    const turns = new WeakMap()
    const modelSelection = { provider: 'test', model: 'test' }
    const beginTurn = async (agent, source, { emitClaimed = true } = {}) => {
      const turn = (turns.get(agent) ?? 0) + 1
      turns.set(agent, turn)
      const signal = new AbortController().signal
      const message = createUserMessage({ content: [{ type: 'text', text: '测试' }], source })
      agent.session.append('turn/start', { turn })
      const events = agentEvents(ctx, agent)
      if (emitClaimed) events.emit('agent/inbox/claimed', { turn, message })
      await events.waterfall('agent/pre-step', { turn, step: 1, messages: [message], signal, modelSelection }, async () => ({ kind: 'enter', messages: [message] }))
      const toolStep = ToolStep.capture(ctx.tools, agent)
      return {
        turn,
        toolStep,
        async speak(text) {
          const { results: [{ result }] } = await ctx.tools.execute({
            calls: [{ type: 'tool-call', id: randomUUID(), name: 'speak', arguments: JSON.stringify({ text }) }],
            agent, signal, toolStep,
          })
          return result
        },
        finish() {
          agent.session.append('turn/end', { turn, reason: { kind: 'completed' } })
        },
      }
    }

    // 1. Transient missing mapping during pre-step does not lock out later say() in the same turn.
    let turn = await beginTurn(qq, { kind: 'user' })
    assert.equal(ctx.qqbotSpeech.admitted(qq, turn.turn), false)
    await writeFile(mapping, JSON.stringify({ sessionIds: { 'qqbot:bot:c2c:peer': qq.id, 'qqbot:bot:c2c:builtin': builtIn.id } }))
    assert.equal((await ctx.qqbotSpeech.say(qq, { text: '补验票成功' })).adapter, 'qqbot')
    assert.equal(ctx.qqbotSpeech.admitted(qq, turn.turn), true)
    assert.deepEqual(sends.map(item => item.text), ['补验票成功'])
    turn.finish()

    // 2. agent/pre-step fallback works even without agent/inbox/claimed; desktop rpcId stays blocked.
    turn = await beginTurn(qq, { kind: 'user' }, { emitClaimed: false })
    assert.equal(ctx.qqbotSpeech.admitted(qq, turn.turn), true)
    const step2Tools = ToolStep.capture(ctx.tools, qq)
    assert.ok(step2Tools.declarations.some(tool => tool.name === 'speak'))
    const { results: [{ result: step2Result }] } = await ctx.tools.execute({
      calls: [{ type: 'tool-call', id: randomUUID(), name: 'speak', arguments: JSON.stringify({ text: '仅靠 pre-step 放行' }) }],
      agent: qq, signal: new AbortController().signal, toolStep: step2Tools,
    })
    assert.equal(step2Result.value.adapter, 'qqbot')
    turn.finish()

    turn = await beginTurn(qq, { kind: 'user', rpcId: randomUUID() }, { emitClaimed: false })
    assert.equal(ctx.qqbotSpeech.admitted(qq, turn.turn), false)
    assert.equal(turn.toolStep.declarations.some(tool => tool.name === 'speak'), false)
    await assert.rejects(ctx.qqbotSpeech.say(qq, { text: '桌面回合禁止发 QQ' }), error => error.code === 'qqbot-voice-unavailable')
    turn.finish()

    // 3. Built-in qq-speech-assistant preset retries admission inside speak and rejects desktop rpcId turns.
    await rm(mapping)
    turn = await beginTurn(builtIn, { kind: 'user' })
    assert.equal(ctx.qqbotSpeech.admitted(builtIn, turn.turn), false)
    await writeFile(mapping, JSON.stringify({ sessionIds: { 'qqbot:bot:c2c:peer': qq.id, 'qqbot:bot:c2c:builtin': builtIn.id } }))
    const builtInOk = await turn.speak('内置预设补验票')
    assert.equal(builtInOk.isError, false)
    assert.equal(builtInOk.value.adapter, 'qqbot')
    turn.finish()

    turn = await beginTurn(builtIn, { kind: 'user', rpcId: randomUUID() })
    const beforeErrors = toolErrors.length
    const builtInDenied = await turn.speak('内置预设桌面拒发')
    assert.equal(builtInDenied.isError, true)
    assert.equal(toolErrors.length, beforeErrors + 1)
    assert.match(JSON.stringify(toolErrors.at(-1)), /qqbot-voice-unavailable|This turn has no QQ voice delivery route/)
    turn.finish()
  } finally {
    for (const scope of scopes) await scope.dispose()
    await ctx.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})
