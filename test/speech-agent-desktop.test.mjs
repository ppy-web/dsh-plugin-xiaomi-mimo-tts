import assert from 'node:assert/strict'
import test from 'node:test'
import { apply as applySpeechAgent } from '../lib/speech-agent.js'

function harness(qqTurn) {
  const tools = new Map()
  const deliveries = []
  const bridge = {
    isQqTurn: () => qqTurn,
    admitted: () => qqTurn,
    say: async (_agent, request) => { deliveries.push({ adapter: 'qqbot', request }); return { adapter: 'qqbot' } },
  }
  const ctx = {
    speechSynthesis: {
      hasDelivery: () => true,
      isAutomaticDeliveryEnabled: () => false,
      conversationDelivery: () => undefined,
      deliver: async (request, adapter) => { deliveries.push({ adapter, request }); return { adapter, path: '/tmp/speech.wav' } },
    },
    tools: { register(definition) { tools.set(definition.name, definition); return () => tools.delete(definition.name) } },
    get: name => name === 'qqbotSpeech' ? bridge : undefined,
    effect: callback => { const dispose = callback(); return () => dispose?.() },
    on: () => () => {},
    emit() {},
    logger: { warn() {}, debug() {} },
  }
  applySpeechAgent(ctx, { delivery: 'qqbot', defaultMode: 'manual', maxAutoCharacters: 300, maxDurationMs: 60000 })
  return { tools, deliveries }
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
