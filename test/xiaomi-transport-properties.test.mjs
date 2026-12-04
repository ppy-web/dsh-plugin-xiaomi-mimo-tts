import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici'
import { resolveTtsSettings } from '../lib/shared.js'
import { createTestWav } from './helpers/external-provider.mjs'
import { loadClientModule } from './helpers/client-modules.mjs'

const { streamXiaomi, synthesizeXiaomi } = await loadClientModule('src/host/xiaomi.ts')
const SEED = 0x2fc6b89

test('generated Xiaomi requests bypass global model fetch hooks while using the host dispatcher', async () => {
  const originalFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  const originalDispatcher = getGlobalDispatcher(), dispatcher = new MockAgent()
  const pool = dispatcher.get('https://xiaomi-property.test')
  const audio = createTestWav()
  let intercepted = 0
  dispatcher.disableNetConnect()
  Object.defineProperty(globalThis, 'fetch', { configurable: true, get: () => async () => { intercepted += 1; throw new Error('model hook must not see speech') } })
  setGlobalDispatcher(dispatcher)
  try {
    const text = fc.array(fc.constantFrom('甲', '乙', 'A', '1', ' ', '😀', '\n'), { maxLength: 30 }).map(parts => parts.join(''))
    await fc.assert(fc.asyncProperty(
      fc.boolean(), fc.constantFrom('mimo-v2.5-tts', 'mimo-v2.5-tts-voicedesign'), fc.constantFrom(200, 429), text,
      async (streaming, model, status, spoken) => {
        const settings = resolveTtsSettings({ model, apiKey: '  sk-property-test  ', baseURL: 'https://xiaomi-property.test/v1', instruction: '  delivery  ', voiceDesignPrompt: '  voice design  ' })
        const controller = new AbortController()
        if (streaming && model.endsWith('voicedesign')) {
          await assert.rejects(streamXiaomi(settings, spoken, controller.signal), { code: 'streaming-model-unsupported' })
          return
        }
        let request
        pool.intercept({ path: '/v1/chat/completions', method: 'POST', headers: { authorization: 'Bearer sk-property-test' } }).reply(options => {
          request = JSON.parse(options.body)
          const data = status !== 200 ? JSON.stringify({ error: 'mock-rate-limit' })
            : streaming ? 'data: [DONE]\n\n' : JSON.stringify({ choices: [{ message: { audio: { data: audio.toString('base64') } } }] })
          return { statusCode: status, data, responseOptions: { headers: { 'content-type': streaming && status === 200 ? 'text/event-stream' : 'application/json' } } }
        })
        if (status !== 200) {
          const pending = streaming ? streamXiaomi(settings, spoken, controller.signal) : synthesizeXiaomi(settings, spoken, 'wav', audio.length, controller)
          await assert.rejects(pending, { code: 'xiaomi-api-error', status })
        } else if (streaming) {
          assert.equal(await (await streamXiaomi(settings, spoken, controller.signal)).text(), 'data: [DONE]\n\n')
        } else {
          assert.deepEqual(await synthesizeXiaomi(settings, spoken, 'wav', audio.length, controller), audio)
        }
        assert.equal(request.model, model)
        assert.equal(request.stream, streaming)
        assert.deepEqual(request.audio, model.endsWith('voicedesign') ? { format: 'wav' } : { format: streaming ? 'pcm16' : 'wav', voice: settings.voice })
        assert.deepEqual(request.messages, [
          { role: 'user', content: model.endsWith('voicedesign') ? 'voice design\ndelivery' : 'delivery' },
          { role: 'assistant', content: spoken },
        ])
        assert.equal(intercepted, 0)
      },
    ), { seed: SEED, numRuns: 100 })
    await fc.assert(fc.asyncProperty(fc.boolean(), text, async (streaming, spoken) => {
      const settings = resolveTtsSettings({ apiKey: 'sk-property-test', baseURL: 'https://xiaomi-property.test/v1' })
      const controller = new AbortController()
      controller.abort()
      const pending = streaming ? streamXiaomi(settings, spoken, controller.signal) : synthesizeXiaomi(settings, spoken, 'wav', audio.length, controller)
      await assert.rejects(pending, { name: 'AbortError' })
      assert.equal(intercepted, 0)
    }), { seed: SEED + 1, numRuns: 50 })
    dispatcher.assertNoPendingInterceptors()
  } finally {
    setGlobalDispatcher(originalDispatcher)
    if (originalFetch) Object.defineProperty(globalThis, 'fetch', originalFetch)
    else delete globalThis.fetch
    await dispatcher.close()
  }
})
