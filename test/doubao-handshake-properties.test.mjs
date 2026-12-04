import assert from 'node:assert/strict'
import test from 'node:test'
import WebSocket from 'ws'
import fc from 'fast-check'
import { resolveTtsSettings } from '../lib/shared.js'
import { loadClientModule } from './helpers/client-modules.mjs'
import { withDoubaoServer } from './helpers/doubao-server.mjs'

const { synthesizeDoubao } = await loadClientModule('src/host/doubao.ts')
const standard = '/api/v3/tts/bidirection', plan = '/api/v3/plan/tts/bidirection'
const status = fc.constantFrom(101, 401, 403, 429, 500)
const secret = fc.array(fc.constantFrom('a', 'b', '1', '2', '-', '_'), { minLength: 1, maxLength: 20 }).map(parts => parts.join(''))

test('generated Doubao handshake outcomes select and retry the correct endpoint without sending duplicate text', async () => {
  let standardStatus = 101, planStatus = 101
  await withDoubaoServer(async ({ url, frames }) => {
    await fc.assert(fc.asyncProperty(fc.boolean(), secret, status, status, async (ark, suffix, firstStatus, secondStatus) => {
      standardStatus = firstStatus
      planStatus = secondStatus
      const key = `${ark ? 'ark-' : 'key-'}${suffix}`, attempts = [], headers = [], audio = []
      const start = frames.length
      const connect = (values, endpoint) => {
        const path = new URL(endpoint).pathname
        attempts.push(path)
        headers.push({ ...values })
        return new WebSocket(`${url}${path}`, { headers: values })
      }
      const settings = resolveTtsSettings({ provider: 'doubao', doubaoApiKey: `  ${key}\n`, requestTimeoutMs: 2000 })
      const sending = synthesizeDoubao('语音测试。', { settings, connect, signal: new AbortController().signal, onAudio: chunk => audio.push(chunk) })
      const retry = !ark && (firstStatus === 401 || firstStatus === 403)
      const finalStatus = ark || retry ? secondStatus : firstStatus
      if (finalStatus === 101) await sending
      else await assert.rejects(sending, { code: finalStatus === 401 || finalStatus === 403 ? 'api-key-rejected' : finalStatus === 429 ? 'rate-limited' : 'doubao-handshake-failed' })
      assert.deepEqual(attempts, ark ? [plan] : retry ? [standard, plan] : [standard])
      for (const values of headers) {
        assert.equal(values['X-Api-Key'], key)
        assert.equal(values['X-Api-Resource-Id'], settings.doubaoModel)
      }
      const tasks = frames.slice(start).filter(frame => frame.event === 200)
      assert.deepEqual(tasks.map(frame => frame.payload.req_params.text), finalStatus === 101 ? ['语音测试。'] : [])
      assert.equal(audio.length > 0, finalStatus === 101)
    }), { seed: 0x8de2961, numRuns: 120 })
  }, undefined, (info, done) => {
    const value = info.req.url === plan ? planStatus : standardStatus
    done(value === 101, value)
  })
})
