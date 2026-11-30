import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { agentEvents } from '@deepseek-ai/dsh-agent'
import ToolsService from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry, ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import { createScope } from '@deepseek-ai/dsh-scope'
import { QqCompanion, QqIdentityReader, QqMemoryStore, QqMemoryAdmin, DEFAULT_WHALE_PERSONA } from '../lib/qqbot.js'
import * as whaleAgent from '../lib/whale-agent.js'
import * as qqAgent from '../lib/qqbot-agent.js'

const signal = () => new AbortController().signal
const baseTime = Date.UTC(2026, 9, 31, 4) // noon in Beijing
const day = 86400000
const settle = () => new Promise(resolve => setImmediate(resolve))
const defaults = () => ({
  persona: { ...DEFAULT_WHALE_PERSONA }, memory: { enabled: true },
})
const agent = (id = randomUUID()) => ({ id, session: { header: { origin: undefined, agentPreset: 'whale-girl' } }, status: 'idle', followup: () => assert.fail('the plugin must not drive a conversation') })

async function fixture(run) {
  const directory = await mkdtemp(join(tmpdir(), 'qq-companion-'))
  const mapping = join(directory, 'model-prefs.json')
  let now = baseTime
  const current = defaults(), instances = []
  const store = new QqMemoryStore('profile-one:qq-component', directory)
  const identity = new QqIdentityReader(mapping)
  const create = () => {
    const companion = new QqCompanion(store, identity, () => current, () => now)
    instances.push(companion)
    return companion
  }
  const companion = create(), peer = agent('session-private')
  const key = 'qqbot:bot-one:c2c:user-one'
  const map = async (entries = { [key]: peer.id }) => writeFile(mapping, JSON.stringify({ sessionIds: entries }))
  await map()
  const ready = async () => companion.prepare(peer)
  try {
    await run({ directory, mapping, store, identity, companion, current, peer, key, create, map, ready,
      now: () => now, time: value => { now = value } })
  } finally {
    await Promise.all(instances.map(instance => instance.dispose()))
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()))
    assert.ok(basename(directory).startsWith('qq-companion-'))
    await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
}

test('identity mapping is structural, read-only and rejects missing, malformed or ambiguous peers', async () => {
  await fixture(async ({ identity, mapping, map, peer, key }) => {
    const bytes = await readFile(mapping)
    assert.deepEqual(await identity.resolve(peer.id), { key, appId: 'bot-one', scope: 'c2c', peerId: 'user-one' })
    assert.deepEqual(identity.inspectSync(peer.id), await identity.inspect(peer.id))
    assert.deepEqual(identity.inspectSync('not-a-QQ-session'), { kind: 'dsh' })
    assert.deepEqual(await identity.list(), [{ key, appId: 'bot-one', scope: 'c2c', peerId: 'user-one' }])
    const cancelled = new AbortController()
    cancelled.abort()
    await assert.rejects(identity.inspect(peer.id, cancelled.signal), { name: 'AbortError' })
    assert.deepEqual(await readFile(mapping), bytes)
    await assert.rejects(identity.resolve('not-a-QQ-session'), { code: 'qqbot-identity-unavailable' })
    await map({ [key]: peer.id, 'qqbot:bot-two:group:another-peer': peer.id })
    assert.deepEqual(identity.inspectSync(peer.id), { kind: 'unknown', reason: 'invalid' })
    await assert.rejects(identity.resolve(peer.id), { code: 'qqbot-identity-unavailable' })
    await writeFile(mapping, '{broken')
    assert.deepEqual(identity.inspectSync(peer.id), { kind: 'unknown', reason: 'invalid' })
    assert.deepEqual(await identity.list(), [])
    assert.deepEqual(await identity.inspect(peer.id), { kind: 'unknown', reason: 'invalid' })
    await assert.rejects(identity.resolve(peer.id), { code: 'qqbot-identity-unavailable' })
    await rm(mapping)
    assert.deepEqual(identity.inspectSync(peer.id), { kind: 'unknown', reason: 'missing' })
    assert.deepEqual(await identity.list(), [])
    assert.deepEqual(await identity.inspect(peer.id), { kind: 'unknown', reason: 'missing' })
    await assert.rejects(identity.resolve(peer.id), { code: 'qqbot-identity-unavailable' })
  })
})

test('QQ memory admin lists known peers and edits only the selected namespace', async () => {
  await fixture(async ({ mapping, store, key, map }) => {
    const other = 'qqbot:bot-one:group:room'
    await map({ [key]: 'session-one', [other]: 'session-two' })
    const admin = new QqMemoryAdmin(store, new QqIdentityReader(mapping))
    const first = await admin.update({ key, action: 'save', kind: 'preference', text: '叫我小林' })
    assert.equal(first.entries[0].text, '叫我小林')
    const edited = await admin.update({ key, action: 'save', id: first.entries[0].id, kind: 'preference', text: '叫我小鲸' })
    assert.equal(edited.entries[0].text, '叫我小鲸')
    assert.equal((await admin.list()).find(peer => peer.key === other).entries.length, 0)
    await admin.update({ key, action: 'delete', id: edited.entries[0].id })
    assert.equal((await admin.list()).find(peer => peer.key === key).entries.length, 0)
    await assert.rejects(admin.update({ key: 'qqbot:bot-one:c2c:unknown', action: 'clear' }), { code: 'qqbot-memory-identity-unavailable' })
  })
})

test('memory is isolated by profile, bot and peer, survives /new, and does not share a fallback identity', async () => {
  await fixture(async ({ store, directory, companion, peer, key, map }) => {
    await companion.prepare(peer)
    const saved = await companion.memory(peer, { action: 'save', kind: 'preference', text: '称呼我小林' }, signal())
    const next = agent('session-after-new')
    await map({ [key]: next.id, 'qqbot:bot-one:group:group-one': 'session-group', 'qqbot:bot-two:c2c:user-one': 'session-other-bot' })
    await companion.prepare(next)
    assert.equal((await companion.memory(next, { action: 'list' }, signal())).entries[0].id, saved.id)
    assert.equal((await companion.memory(agent('session-group'), { action: 'list' }, signal())).entries.length, 0)
    assert.equal((await companion.memory(agent('session-other-bot'), { action: 'list' }, signal())).entries.length, 0)
    assert.equal((await new QqMemoryStore('another-profile', directory).load(key)).entries.length, 0)
    assert.equal((await store.load(key)).entries[0].text, '称呼我小林')
    await assert.rejects(companion.memory(agent('missing'), { action: 'save', kind: 'preference', text: 'not shared' }, signal()), { code: 'qqbot-identity-unavailable' })
  })
})

test('concurrent stores recover an old lock and preserve every completed edit', async () => {
  await fixture(async ({ store, directory, key }) => {
    const lock = `${store.path(key)}.lock`
    await mkdir(store.directory, { recursive: true })
    await writeFile(lock, randomUUID())
    const old = new Date(Date.now() - 10 * 60 * 1000)
    await utimes(lock, old, old)

    const texts = ['调整称呼', '记住语速', '保留偏好', '保留要求']
    const stores = texts.map(() => new QqMemoryStore('profile-one:qq-component', directory))
    await Promise.all(stores.map((instance, index) => instance.update(key, state => {
      state.entries.push({ id: randomUUID(), kind: 'preference', text: texts[index], updatedAt: Date.now() })
    })))
    assert.deepEqual((await store.load(key)).entries.map(entry => entry.text).sort(), texts.sort())
  })
})

test('memory update, forget, clear and pause persist without inventing a successful write', async () => {
  await fixture(async ({ companion, peer, store, key }) => {
    await companion.prepare(peer)
    const saved = await companion.memory(peer, { action: 'save', kind: 'requirement', text: '少用表情' }, signal())
    await companion.memory(peer, { action: 'save', id: saved.id, kind: 'requirement', text: '不要表情' }, signal())
    assert.equal((await store.load(key)).entries.length, 1)
    assert.ok(companion.context(peer).includes('不要表情'))
    await companion.memory(peer, { action: 'pause' }, signal())
    assert.ok(!companion.context(peer).includes('不要表情'))
    await assert.rejects(companion.memory(peer, { action: 'save', kind: 'preference', text: '不会保存' }, signal()), { code: 'qqbot-memory-paused' })
    await companion.memory(peer, { action: 'resume' }, signal())
    await companion.memory(peer, { action: 'forget', id: saved.id }, signal())
    assert.ok(!companion.context(peer).includes('不要表情'))
    await companion.memory(peer, { action: 'save', kind: 'topic', text: '近况' }, signal())
    await companion.memory(peer, { action: 'clear' }, signal())
    assert.equal((await store.load(key)).topics.length, 0)
    const before = await readFile(store.path(key))
    await assert.rejects(store.update(key, state => { state.entries = []; throw new Error('disk operation aborted') }))
    assert.deepEqual(await readFile(store.path(key)), before)
    await writeFile(store.path(key), '{broken')
    await assert.rejects(companion.memory(peer, { action: 'save', kind: 'preference', text: 'cannot overwrite corrupt memory' }, signal()), { code: 'qqbot-memory-corrupt' })
    assert.equal(await readFile(store.path(key), 'utf8'), '{broken')
  })
})

test('the component memory switch blocks the model from reading or writing while keeping records manageable', async () => {
  await fixture(async ({ companion, current, identity, peer, store, key }) => {
    const text = '已有 QQ 记忆'
    await companion.memory(peer, { action: 'save', kind: 'preference', text }, signal())
    current.memory.enabled = false
    assert.ok(!companion.context(peer).includes(text))
    for (const input of [{ action: 'list' }, { action: 'save', kind: 'preference', text: '关闭期间' }, { action: 'clear' }]) {
      await assert.rejects(companion.memory(peer, input, signal()), { code: 'qqbot-memory-disabled' })
    }
    const records = await new QqMemoryAdmin(store, identity).list()
    assert.deepEqual(records.find(record => record.key === key).entries.map(entry => entry.text), [text])
    current.memory.enabled = true
    assert.deepEqual((await companion.memory(peer, { action: 'list' }, signal())).entries.map(entry => entry.text), [text])
  })
})

test('memory limits, topic expiry and concurrent stores protect saved records', async () => {
  await fixture(async ({ companion, peer, store, directory, key }) => {
    await companion.prepare(peer)
    const secondStore = new QqMemoryStore('profile-one:qq-component', directory)
    try {
      await Promise.all(Array.from({ length: 12 }, (_, index) => (index % 2 ? store : secondStore).update(key, state => {
        state.entries.push({ id: String(index), kind: 'preference', text: `偏好 ${index}`, updatedAt: baseTime })
      })))
    } finally { await secondStore.drain() }
    const saved = await store.load(key)
    assert.deepEqual(new Set(saved.entries.map(entry => entry.id)), new Set(Array.from({ length: 12 }, (_, index) => String(index))))
    await store.update(key, state => {
      for (let index = 12; index < 31; index++) state.entries.push({ id: String(index), kind: 'preference', text: `偏好 ${index}`, updatedAt: baseTime })
      state.entries = state.entries.map(entry => ({ ...entry, text: `${entry.text} ${'长内容'.repeat(70)}` }))
      state.topics = Array.from({ length: 7 }, (_, index) => ({ id: `topic-${index}`, title: `话题 ${index}`, updatedAt: baseTime, expiresAt: baseTime + day }))
    })
    await companion.memory(peer, { action: 'save', kind: 'preference', text: '偏好 31' }, signal())
    await assert.rejects(companion.memory(peer, { action: 'save', kind: 'preference', text: '超过上限' }, signal()), { code: 'qqbot-memory-full' })
    const entries = (await companion.memory(peer, { action: 'list' }, signal())).entries
    await companion.memory(peer, { action: 'save', id: entries[0].id, kind: 'requirement', text: '优先保留的重要要求' }, signal())
    assert.ok(companion.context(peer).includes('优先保留的重要要求'))
    assert.ok(companion.context(peer).length < 6500, 'bounded context must retain the user requirements')
    await companion.memory(peer, { action: 'save', kind: 'topic', text: '话题 7' }, signal())
    await assert.rejects(companion.memory(peer, { action: 'save', kind: 'topic', text: '第九个' }, signal()), { code: 'qqbot-memory-full' })
    await assert.rejects(companion.memory(peer, { action: 'save', kind: 'topic', text: '非法过期', expiresInDays: 31 }, signal()), { code: 'qqbot-topic-expiry-invalid' })
    assert.ok((await readdir(store.directory)).every(file => file.endsWith('.json')))
  })
})

test('earlier memory files keep preferences and topics across restart and subsequent writes', async () => {
  await fixture(async ({ companion, create, peer, store, key, directory }) => {
    await mkdir(store.directory, { recursive: true })
    const entry = { id: 'old-preference', kind: 'preference', text: '请叫我小林', updatedAt: baseTime }
    const topic = { id: 'old-topic', title: '吉他练习', updatedAt: baseTime, expiresAt: baseTime + day }
    await writeFile(store.path(key), JSON.stringify({
      version: 1, key, memoryEnabled: true, entries: [entry], topics: [{ ...topic, proactive: true, usedAt: baseTime }],
      sessionId: peer.id, lastInputId: 'previous-input', lastActivityAt: baseTime, epoch: 'previous-epoch',
      proactive: { enabled: true, paused: false, grant: '', attemptedEpoch: '', day: '', count: 0 },
    }))
    await companion.prepare(peer)
    assert.ok(companion.context(peer).includes(entry.text))
    assert.ok(companion.context(peer).includes(topic.title))
    await companion.dispose()
    const restarted = create()
    const saved = await restarted.memory(peer, { action: 'list' }, signal())
    assert.deepEqual(saved.entries, [entry])
    assert.deepEqual(saved.topics, [topic])
    await restarted.memory(peer, { action: 'save', kind: 'requirement', text: '回答简短一点' }, signal())
    const restored = await new QqMemoryStore('profile-one:qq-component', directory).load(key)
    assert.equal(restored.entries[0].text, entry.text)
    assert.equal(restored.entries[1].text, '回答简短一点')
    assert.equal(restored.topics[0].title, topic.title)
  })
})

test('expired topics leave normal conversation context and free capacity for a new topic', async () => {
  await fixture(async ({ companion, peer, time, store, key }) => {
    await store.update(key, state => {
      state.topics = Array.from({ length: 7 }, (_, index) => ({ id: `old-${index}`, title: `旧话题 ${index}`, updatedAt: baseTime, expiresAt: baseTime + day }))
    })
    await companion.memory(peer, { action: 'save', kind: 'topic', text: '旧话题 7', expiresInDays: 1 }, signal())
    assert.ok(companion.context(peer).includes('旧话题 0'))
    time(baseTime + 2 * day)
    assert.ok(!companion.context(peer).includes('旧话题'))
    await companion.memory(peer, { action: 'save', kind: 'topic', text: '新话题' }, signal())
    assert.deepEqual((await store.load(key)).topics.map(topic => topic.title), ['新话题'])
  })
})

test('failed or canceled memory writes never appear as saved context', async () => {
  await fixture(async ({ companion, peer, store, key }) => {
    await companion.memory(peer, { action: 'save', kind: 'preference', text: '已有偏好' }, signal())
    const before = await readFile(store.path(key)), update = store.update.bind(store)
    store.update = async () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }) }
    await assert.rejects(companion.memory(peer, { action: 'save', kind: 'preference', text: '未写入内容' }, signal()), { code: 'ENOSPC' })
    assert.ok(!companion.context(peer).includes('未写入内容'))
    store.update = update
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(companion.memory(peer, { action: 'clear' }, controller.signal))
    assert.deepEqual(await readFile(store.path(key)), before)
  })
})

test('the persona reads live fields and scoped memory tools cannot target another QQ conversation', async () => {
  await fixture(async ({ companion, current, peer, ready, identity }) => {
    const require = createRequire(import.meta.url)
    const modulePath = require.resolve('@deepseek-ai/dsh-system-prompt', { paths: [dirname(require.resolve('@deepseek-ai/dsh-agent'))] })
    const { default: SystemPrompt } = await import(pathToFileURL(modulePath).href)
    const { default: SessionProjectionService } = await import('@deepseek-ai/dsh-session-projection')
    const ctx = new Context()
    ctx.plugin(SessionProjectionService)
    ctx.plugin(SystemPrompt, { includeHarnessIdentity: false })
    ctx.plugin(ToolsService)
    ctx.provide('qqbotCompanion', companion)
    const desktopSettings = defaults()
    desktopSettings.persona.name = '桌面独立角色'
    ctx.provide('whaleSettings', { current: () => desktopSettings })
    ctx.provide('qqbotSettings', { current: () => current })
    const memes = qqAgent.loadWhaleMemes()
    ctx.provide('qqbotMemes', memes)
    ctx.provide('llm', { prepareCall: () => assert.fail('memory tools do not request a model') })
    await settle()
    ctx.tools.setRoot(new NativeToolRegistry())
    const scope = createScope(ctx, peer)
    peer.ctx = scope.ctx
    let automaticSpeech = false, provider = 'xiaomi'
    ctx.provide('speechSynthesis', { isAutomaticDeliveryEnabled: id => id === 'qqbot' && automaticSpeech, currentProvider: () => provider })
    const tools = scope.ctx.plugin(qqAgent)
    await tools.await()
    try {
      await ready()
      await agentEvents(ctx, peer).serial('agent/created', { source: 'startup' })
      current.persona.name = '自定义角色甲'
      current.persona.likes = '自定义喜好乙'
      const first = await ctx.systemPrompt.assemble({ scope: peer, agent: peer })
      assert.ok(first.sections.some(section => section.text.includes('自定义角色甲') && section.text.includes('自定义喜好乙')))
      const speechStatus = assembly => JSON.parse(assembly.contexts.find(context => context.name === 'xiaomi:qqbot-speech').text.split('\n')[0])
      assert.equal(speechStatus(first).automaticSpeech, false)
      assert.equal(speechStatus(first).provider, 'xiaomi', 'the model must know which provider will speak')
      automaticSpeech = true
      provider = 'breeze'
      current.persona.name = '新的角色名丙'
      const next = await ctx.systemPrompt.assemble({ scope: peer, agent: peer })
      assert.ok(next.sections.some(section => section.text.includes('新的角色名丙')))
      assert.equal(speechStatus(next).automaticSpeech, true, 'the next model request must see the live QQ source switch')
      assert.equal(speechStatus(next).provider, 'breeze', 'the tag policy follows the saved provider')
      assert.equal(ctx.tools.get('qqbot_memory'), undefined)
      const invoke = async args => {
        const toolStep = ToolStep.capture(ctx.tools, peer)
        const { results: [{ result }] } = await ctx.tools.execute({
          calls: [{ type: 'tool-call', id: randomUUID(), name: 'qqbot_memory', arguments: JSON.stringify(args) }],
          agent: peer, signal: signal(), toolStep,
        })
        return result
      }
      const saved = await invoke({ action: 'save', kind: 'preference', text: '测试称呼' })
      assert.equal(saved.isError, false)
      assert.equal((await invoke({ action: 'save', kind: 'preference', text: '非法跨群', target: 'group:other' })).isError, true)
      assert.equal((await invoke({ action: 'save', kind: 'preference', text: '非法路径', path: '../outside' })).isError, true)
      const assembly = await ctx.systemPrompt.assemble({ scope: peer, agent: peer })
      assert.ok(assembly.contexts.some(context => context.text.includes('测试称呼')))
      current.memory.enabled = false
      current.memes = { enabled: false }
      await agentEvents(ctx, peer).waterfall('agent/pre-step', { turn: 1, step: 1, messages: [], signal: signal(), modelSelection: {} }, async () => ({ kind: 'enter', messages: [] }))
      const admitted = ToolStep.capture(ctx.tools, peer)
      const disabled = await ctx.systemPrompt.assemble({ scope: peer, agent: peer, toolStep: admitted })
      assert.ok(disabled.sections.some(section => section.text.includes('新的角色名丙')))
      assert.deepEqual(disabled.tools.filter(tool => ['qqbot_send_meme', 'qqbot_memory'].includes(tool.name)), [])
      const prompt = [...disabled.sections, ...disabled.contexts].map(part => part.text).join('\n')
      for (const value of [memes[0].label, 'qqbot_send_meme', 'qqbot_memory', '测试称呼']) assert.ok(!prompt.includes(value))
      assert.equal(speechStatus(disabled).automaticSpeech, true)
      current.memory.enabled = true
      current.memes.enabled = true
      await agentEvents(ctx, peer).waterfall('agent/pre-step', { turn: 2, step: 1, messages: [], signal: signal(), modelSelection: {} }, async () => ({ kind: 'enter', messages: [] }))
      ctx.tools.register({
        name: 'local_file_read', description: 'test desktop file tool', parameters: { type: 'object', properties: {}, additionalProperties: false },
        output: { schema: { type: 'object', properties: {}, additionalProperties: false }, render: () => [] },
        async execute() { return {} },
      })
      const qqLocal = await ctx.tools.execute({
        calls: [{ type: 'tool-call', id: randomUUID(), name: 'local_file_read', arguments: '{}' }],
        agent: peer, signal: signal(),
      })
      assert.equal(qqLocal.results[0].result.isError, true, 'QQ must not gain desktop filesystem access')
      const desktop = agent('desktop-whale'), desktopScope = createScope(ctx, desktop)
      desktop.ctx = desktopScope.ctx
      try {
        await desktopScope.ctx.plugin(whaleAgent).await()
        const desktopPrompt = await ctx.systemPrompt.assemble({ scope: desktop, agent: desktop })
        assert.ok(desktopPrompt.sections.some(section => section.text.includes('桌面独立角色')))
        assert.ok(desktopPrompt.sections.every(section => !section.text.includes('新的角色名丙')))
        desktopSettings.persona.name = '桌面修改后的名字'
        const qqAfterDesktopEdit = await ctx.systemPrompt.assemble({ scope: peer, agent: peer })
        assert.ok(qqAfterDesktopEdit.sections.some(section => section.text.includes('新的角色名丙')))
        assert.ok(qqAfterDesktopEdit.sections.every(section => !section.text.includes('桌面修改后的名字')))
        assert.ok(desktopPrompt.contexts.every(context => !context.text.includes('测试称呼')), 'DSH must not receive QQ private memory')
        const desktopLocal = await ctx.tools.execute({
          calls: [{ type: 'tool-call', id: randomUUID(), name: 'local_file_read', arguments: '{}' }],
          agent: desktop, signal: signal(),
        })
        assert.equal(desktopLocal.results[0].result.isError, false)
        const desktopTools = ToolStep.capture(ctx.tools, desktop)
        assert.equal(desktopTools.declarations.some(tool => tool.name === 'qqbot_memory'), false)
      } finally { await desktopScope.dispose() }
    } finally { await scope.dispose(); await ctx.fiber.dispose() }
  })
})
