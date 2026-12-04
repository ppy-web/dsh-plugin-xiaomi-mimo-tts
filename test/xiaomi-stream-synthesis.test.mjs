import assert from 'node:assert/strict'
import test from 'node:test'
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici'
import { loadClientModule } from './helpers/client-modules.mjs'

const { streamSynthesis } = await loadClientModule('src/host/stream-synthesis.ts')
const { resolveTtsSettings } = await loadClientModule('src/utils/settings.ts')
const event = data => `data: ${JSON.stringify({ choices: [{ delta: { audio: { data } } }] })}\r\n\r\n`

test('Xiaomi Host streaming preserves SSE audio and rejects incomplete or invalid streams', async t => {
  const previous = getGlobalDispatcher()
  const agent = new MockAgent()
  agent.disableNetConnect()
  setGlobalDispatcher(agent)
  t.after(async () => { setGlobalDispatcher(previous); await agent.close() })
  const pool = agent.get('https://xiaomi-sse.test')
  const settings = resolveTtsSettings({ apiKey: 'sk-xiaomi-test', baseURL: 'https://xiaomi-sse.test/v1', maxPausedPcmBytes: 4096 })
  const respond = body => pool.intercept({ path: '/v1/chat/completions', method: 'POST' })
    .reply(200, body, { headers: { 'content-type': 'text/event-stream' } })
  const collect = async options => {
    const result = []
    await streamSynthesis(options, '测试', new AbortController().signal, bytes => { result.push(Buffer.from(bytes)) }, {})
    return Buffer.concat(result)
  }

  respond(event('AQIDBA==') + 'data: [DONE]')
  assert.deepEqual(await collect(settings), Buffer.from([1, 2, 3, 4]))

  for (const [body, code] of [
    [event('AQIDBA=='), 'stream-incomplete'],
    ['data: [DONE]\n\n' + event('AQIDBA=='), 'invalid-stream-response'],
    [event('AB==') + 'data: [DONE]\n\n', 'invalid-audio-format'],
    ['data: {"error":"failed"}\n\n', 'tts-upstream-error'],
  ]) {
    respond(body)
    await assert.rejects(collect(settings), error => error.code === code)
  }

  respond('data: ' + 'A'.repeat(100))
  await assert.rejects(collect({ ...settings, maxPausedPcmBytes: 32 }), error => error.code === 'stream-buffer-limit')
  agent.assertNoPendingInterceptors()
})
