import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { apply as applyQqbot, Config as QqbotConfig } from '../lib/qqbot.js'
import { apply as applySpeechAgent } from '../lib/speech-agent.js'

function harness(qqTurn) {
  const tools = new Map()
  const deliveries = []
  const exports = []
  const bridge = {
    isQqTurn: () => qqTurn,
    admitted: () => qqTurn,
    say: async (_agent, request) => { deliveries.push({ adapter: 'qqbot', request }); return { adapter: 'qqbot' } },
    exportAudio: async (_agent, request) => {
      exports.push({ target: 'qqbot-media', request })
      return { path: '/tmp/qqbot-media/dsh-speech-qq.mp3', format: request.format ?? 'mp3', size: 123 }
    },
  }
  const ctx = {
    speechSynthesis: {
      hasDelivery: () => true,
      isAutomaticDeliveryEnabled: () => false,
      conversationDelivery: () => undefined,
      deliver: async (request, adapter) => { deliveries.push({ adapter, request }); return { adapter, path: '/tmp/speech.wav' } },
      exportAudio: async request => {
        exports.push({ target: 'default-audio', request })
        return { path: '/tmp/xiaomi-audio/dsh-speech-desktop.mp3', format: request.format ?? 'mp3', size: 456 }
      },
    },
    tools: { register(definition) { tools.set(definition.name, definition); return () => tools.delete(definition.name) } },
    get: name => name === 'qqbotSpeech' ? bridge : undefined,
    effect: callback => { const dispose = callback(); return () => dispose?.() },
    on: () => () => {},
    emit() {},
    logger: { warn() {}, debug() {} },
  }
  applySpeechAgent(ctx, { delivery: 'qqbot', defaultMode: 'manual', maxAutoCharacters: 300, maxDurationMs: 60000 })
  return { tools, deliveries, exports }
}

test('QQ preset speak exports a file when used directly from a DSH desktop turn', async () => {
  const { tools, deliveries } = harness(false)
  const speak = tools.get('vs_tts_speak')
  assert.ok(speak)
  const result = await speak.execute({ text: '你好' }, { agent: {}, signal: new AbortController().signal, concludeTurn() {} })
  assert.equal(result.adapter, 'file')
  assert.deepEqual(speak.output.presentationMeta({}, result), { xiaomiSpeech: 'file' })
  assert.equal(deliveries.length, 1)
  assert.equal(deliveries[0].adapter, 'file')
  assert.equal(deliveries[0].request.text, '你好')
  assert.equal(deliveries[0].request.format, 'wav')
})

test('QQ preset speak still uses QQ delivery in a verified QQ turn', async () => {
  const { tools, deliveries } = harness(true)
  const speak = tools.get('vs_tts_speak')
  let concluded = false
  const result = await speak.execute({ text: '你好' }, { agent: {}, signal: new AbortController().signal, concludeTurn() { concluded = true } })
  assert.equal(result.adapter, 'qqbot')
  const receipt = { ...result, target: 'private-target', messageId: 'private-id' }
  assert.deepEqual(speak.output.presentationMeta({}, receipt), { xiaomiSpeech: 'qqbot' })
  assert.deepEqual(speak.output.render({}, receipt), [])
  assert.deepEqual(speak.output.presentationMeta({}, { adapter: 'custom-device' }), { xiaomiSpeech: 'delivered' })
  assert.equal(deliveries.length, 1)
  assert.equal(deliveries[0].adapter, 'qqbot')
  assert.equal(concluded, true)
})

test('vs_tts_synthesize exports into QQ media directory during verified QQ turns and keeps default directory on desktop turns', async () => {
  const qqRun = harness(true)
  const qqResult = await qqRun.tools.get('vs_tts_synthesize').execute({ text: '测试语音', format: 'mp3' }, { agent: {}, signal: new AbortController().signal })
  assert.equal(qqResult.path, '/tmp/qqbot-media/dsh-speech-qq.mp3')
  assert.equal(qqRun.exports[0].target, 'qqbot-media')

  const desktopRun = harness(false)
  const desktopResult = await desktopRun.tools.get('vs_tts_synthesize').execute({ text: '测试语音', format: 'mp3' }, { agent: {}, signal: new AbortController().signal })
  assert.equal(desktopResult.path, '/tmp/xiaomi-audio/dsh-speech-desktop.mp3')
  assert.equal(desktopRun.exports[0].target, 'default-audio')
})

test('qqbotSpeech.exportAudio writes synthesized bytes into QQBot media directory', async t => {
  const qqbotHome = await mkdtemp(join(tmpdir(), 'dsh-qqbot-home-'))
  const previousHome = process.env.QQBOT_DATA_DIR
  process.env.QQBOT_DATA_DIR = qqbotHome
  const disposers = []
  t.after(async () => {
    for (const dispose of disposers.reverse()) await dispose?.()
    if (previousHome === undefined) delete process.env.QQBOT_DATA_DIR
    else process.env.QQBOT_DATA_DIR = previousHome
    await rm(qqbotHome, { recursive: true, force: true })
  })
  let bridge
  const payload = Buffer.from('ID3qq-media-export')
  const ctx = {
    speechSynthesis: {
      hasDelivery: () => true,
      isAutomaticDeliveryEnabled: () => false,
      conversationDelivery: () => undefined,
      registerDelivery: () => () => {},
      synthesize: async request => ({ data: payload, text: request.text, provider: 'fish', format: request.format ?? 'mp3', contentType: 'audio/mpeg' }),
    },
    tools: { get() {}, include() {} },
    agents: { get() {} },
    provide(name, value) { if (name === 'qqbotSpeech') bridge = value },
    get() {},
    effect(callback) { const dispose = callback(); disposers.push(dispose); return () => dispose?.() },
    on: () => () => {},
    plugin() {},
    inject(deps, callback) { if (deps.includes('agents')) callback(ctx) },
    logger: { warn() {}, debug() {} },
  }
  applyQqbot(ctx, QqbotConfig({}))
  assert.ok(bridge?.exportAudio)
  const artifact = await bridge.exportAudio({}, { text: '你好', format: 'mp3', signal: new AbortController().signal })
  assert.equal(dirname(artifact.path), join(qqbotHome, 'media'))
  assert.equal(artifact.format, 'mp3')
  assert.equal(artifact.size, payload.byteLength)
  assert.deepEqual(await readFile(artifact.path), payload)
})
