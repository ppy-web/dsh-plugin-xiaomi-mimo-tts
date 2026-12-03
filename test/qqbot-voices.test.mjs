import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { QqVoiceStore, QqVoices } from '../lib/qqbot.js'
import { resolveTtsSettings } from '../lib/shared.js'
import { loadClientModule } from './helpers/client-modules.mjs'

const { buildQqVoiceCatalog, qqVoiceAvailable, qqVoiceKey } = await loadClientModule('src/client/settings/qqbot-voice-catalog.ts')
const { addQqVoices, removeQqVoices } = await loadClientModule('src/client/settings/qqbot-voice-transfer.ts')
const { saveQqSpeechDraft, validQqSpeechDraft } = await loadClientModule('src/client/settings/qqbot-speech-draft.ts')
const signal = () => new AbortController().signal
const voice = (id, provider, model, value, extra = {}) => ({ id, name: id, provider, model, voice: value, voiceDesignPrompt: '', configurationId: '', ...extra })

test('transferring available voices preserves hidden selections, custom names and existing IDs', () => {
  const hidden = voice('saved-fish', 'fish', 's2.1-pro', 'fish-id', { name: '已关闭的声音' })
  const saved = voice('saved-moli', 'xiaomi', 'mimo-v2.5-tts', '茉莉', { name: '自定义名称' })
  const candidate = voice('unused', 'xiaomi', 'mimo-v2.5-tts', '白桃')
  let sequence = 0
  const added = addQqVoices([hidden, saved], [saved, candidate, candidate], () => `new-${++sequence}`)
  assert.deepEqual(added.map(item => item.id), ['saved-fish', 'saved-moli', 'new-1'])
  assert.equal(added[1].name, '自定义名称')
  assert.equal(added[2].voice, '白桃')
  const afterRemove = removeQqVoices(added, [added[2]])
  assert.deepEqual(afterRemove, [hidden, saved], 'moving visible choices must not remove unavailable saved voices')
})

test('QQ voice choices are isolated by peer and profile and survive a new session', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'qq-voice-test-'))
  const keyA = 'qqbot:bot:c2c:alice', keyB = 'qqbot:bot:group:room'
  const routes = new Map([['one', keyA], ['new-session', keyA], ['other', keyB]])
  const identity = { async inspect(id) { const key = routes.get(id); return key ? { kind: 'qqbot', identity: { key } } : { kind: 'dsh' } } }
  const store = new QqVoiceStore('profile-a', directory)
  const selected = [voice('moli', 'xiaomi', 'mimo-v2.5-tts', '茉莉'), voice('fish', 'fish', 's2.1-pro', 'fish-id')]
  const speech = { engineState: () => ({}) }
  let admitted = true
  const manager = new QqVoices(store, identity, speech, () => selected, () => admitted)
  const a = { id: 'one' }, next = { id: 'new-session' }, b = { id: 'other' }
  try {
    assert.deepEqual((await manager.execute(a, 1, { action: 'list' }, signal())).voices.map(item => item.id), ['moli', 'fish'])
    await assert.rejects(manager.execute(a, 1, { action: 'select', scope: 'conversation', voiceId: 'not-allowed' }, signal()), { code: 'qqbot-voice-not-selected' })
    await manager.execute(a, 1, { action: 'select', scope: 'conversation', voiceId: 'moli' }, signal())
    assert.equal((await manager.resolve(next, 4, signal())).selection.voice, '茉莉')
    assert.equal(await manager.resolve(b, 1, signal()), undefined)
    assert.equal(await new QqVoiceStore('profile-b', directory).load(keyA), null)
    await manager.execute(a, 2, { action: 'select', scope: 'turn', voiceId: 'fish' }, signal())
    assert.equal((await manager.resolve(a, 2, signal())).selection.voice, 'fish-id')
    assert.equal((await manager.resolve(a, 3, signal())).selection.voice, '茉莉')
    await manager.execute(a, 3, { action: 'reset', scope: 'turn' }, signal())
    assert.equal(await manager.resolve(a, 3, signal()), undefined)
    assert.equal((await manager.resolve(a, 4, signal())).selection.voice, '茉莉')
    selected.shift()
    assert.equal((await manager.resolve(a, 4, signal())).fallback, true)
    admitted = false
    await assert.rejects(manager.execute(a, 4, { action: 'reset', scope: 'conversation' }, signal()), { code: 'qqbot-voice-unavailable' })
    admitted = true
    await manager.execute(a, 4, { action: 'reset', scope: 'conversation' }, signal())
    assert.equal(await manager.resolve(next, 5, signal()), undefined)
  } finally { await manager.dispose(); await rm(directory, { recursive: true, force: true }) }
})

test('external voices are tied to the active adapter configuration and never disclose prompts', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'qq-voice-test-'))
  const key = 'qqbot:bot:c2c:alice', agent = { id: 'a' }
  const identity = { async inspect() { return { kind: 'qqbot', identity: { key } } } }
  const external = voice('ext', 'external:test', 'model', 'voice', { configurationId: 'first' })
  const design = voice('design', 'xiaomi', 'mimo-v2.5-tts-voicedesign', '', { voiceDesignPrompt: 'private voice prompt' })
  let configurationId = 'first'
  const speech = { engineState: () => ({ provider: 'xiaomi', external: { provider: 'external:test', ready: true, configurationId, selection: { model: 'model', voice: 'voice' }, models: [{ id: 'model', voices: [{ id: 'voice' }] }] } }) }
  const manager = new QqVoices(new QqVoiceStore('p', directory), identity, speech, () => [external, design], () => true)
  try {
    assert.equal(JSON.stringify(await manager.execute(agent, 1, { action: 'list' }, signal())).includes('private voice prompt'), false)
    await manager.execute(agent, 1, { action: 'select', scope: 'conversation', voiceId: 'ext' }, signal())
    assert.equal((await manager.resolve(agent, 2, signal())).selection.voice, 'voice')
    configurationId = 'second'
    assert.equal((await manager.resolve(agent, 2, signal())).fallback, true)
    configurationId = 'first'
    assert.equal((await manager.resolve(agent, 2, signal())).fallback, undefined)
  } finally { await manager.dispose(); await rm(directory, { recursive: true, force: true }) }
})

test('catalog and revision-fenced settings retain selected preset, custom and external voices', async () => {
  const settings = resolveTtsSettings({ doubaoClonedVoice: 'cloned-id', fishVoice: 'custom-fish' })
  const engine = { provider: 'external:test', configurationId: 'first', models: [{ id: 'other-model', voices: [{ id: 'v', name: 'External voice' }] }] }
  const library = { cloned: { history: ['other-clone'], names: { 'other-clone': 'My clone' } } }
  const catalog = buildQqVoiceCatalog(settings, engine, library)
  assert.ok(catalog.some(item => item.provider === 'xiaomi' && item.voice === '茉莉'))
  assert.ok(catalog.some(item => item.provider === 'xiaomi' && item.voiceDesignPrompt))
  assert.ok(catalog.some(item => item.provider === 'doubao' && item.voice === 'other-clone' && item.name === 'My clone'))
  assert.ok(catalog.some(item => item.provider === 'fish' && item.voice === 'custom-fish'))
  assert.ok(catalog.some(item => item.provider === 'external:test' && item.configurationId === 'first'))
  const statuses = { xiaomi: 'recognized', doubao: 'recognized', fish: 'missing', breeze: 'recognized' }
  assert.ok(catalog.some(item => item.provider === 'xiaomi' && qqVoiceAvailable(item, settings, engine, statuses)))
  assert.equal(catalog.some(item => item.provider === 'fish' && qqVoiceAvailable(item, settings, engine, statuses)), false)
  assert.equal(catalog.some(item => item.provider === 'breeze' && qqVoiceAvailable(item, settings, engine, statuses)), false)
  assert.equal(catalog.some(item => item.provider === 'doubao' && qqVoiceAvailable(item, { ...settings, doubaoEnabled: false }, engine, statuses)), false)
  const candidate = catalog.find(item => item.voice === '茉莉')
  assert.equal(qqVoiceKey(candidate), qqVoiceKey({ ...candidate, name: 'renamed' }))
  const base = { qqbotEnabled: false, qqbotMaxAutoCharacters: 0, qqbotMaxDurationSeconds: 0, qqbotVoices: [] }
  const draft = { ...base, qqbotVoices: [{ ...candidate, id: 'moli' }] }, writes = []
  const scope = { getSnapshot: () => ({ status: 'ready', writable: true, revision: 1 }), async mutate(ops, revision) { writes.push({ ops, revision }); return true } }
  assert.equal(validQqSpeechDraft(draft), true)
  await saveQqSpeechDraft(scope, base, draft, 1)
  assert.deepEqual(writes[0].ops[0].value, draft.qqbotVoices)
  await assert.rejects(saveQqSpeechDraft(scope, base, draft, 2))
})

test('disabled providers and unavailable external voices disappear from QQ choices but preserve saved preference', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'qq-voice-test-'))
  const key = 'qqbot:bot:c2c:alice', agent = { id: 'a' }
  const identity = { async inspect() { return { kind: 'qqbot', identity: { key } } } }
  const choices = [voice('moli', 'xiaomi', 'mimo-v2.5-tts', '茉莉'), voice('fish', 'fish', 's2.1-pro', 'fish-id')]
  let fishEnabled = true
  const manager = new QqVoices(new QqVoiceStore('p', directory), identity, { engineState: () => ({}) }, () => choices, () => true,
    provider => provider !== 'fish' || fishEnabled)
  try {
    await manager.execute(agent, 1, { action: 'select', scope: 'conversation', voiceId: 'fish' }, signal())
    fishEnabled = false
    assert.deepEqual((await manager.execute(agent, 2, { action: 'list' }, signal())).voices.map(item => item.id), ['moli'])
    assert.equal((await manager.resolve(agent, 2, signal())).fallback, true)
    await assert.rejects(manager.execute(agent, 2, { action: 'select', scope: 'turn', voiceId: 'fish' }, signal()), { code: 'qqbot-voice-not-selected' })
    fishEnabled = true
    assert.equal((await manager.resolve(agent, 3, signal())).selection.voice, 'fish-id')
  } finally { await manager.dispose(); await rm(directory, { recursive: true, force: true }) }
})
