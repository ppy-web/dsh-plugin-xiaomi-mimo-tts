import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { streamSynthesis } = await loadClientModule('src/host/stream-synthesis.ts')
const { resolveTtsSettings } = await loadClientModule('src/utils/settings.ts')

test('Fish and Breeze Host streams preserve generated PCM across arbitrary chunks', async t => {
  let chunks = []
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url: String(url), headers: init.headers })
    return new Response(new ReadableStream({
      start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close() },
    }))
  })
  await fc.assert(fc.asyncProperty(fc.array(fc.uint8Array({ maxLength: 25 }), { maxLength: 15 }), async values => {
    chunks = values
    const original = Buffer.concat(values.map(value => Buffer.from(value)))
    const expected = original.length % 2 ? Buffer.concat([original, Buffer.from([0])]) : original
    for (const provider of ['fish', 'breeze']) {
      const settings = resolveTtsSettings({ provider, fishApiKey: 'fish-test', breezeApiKey: 'breeze-test', breezeEnabled: true })
      const frames = []
      await streamSynthesis(settings, '测试', new AbortController().signal, bytes => { frames.push(Buffer.from(bytes)) }, {})
      assert.ok(frames.every(frame => frame.length % 2 === 0))
      assert.deepEqual(Buffer.concat(frames), expected)
      const request = requests.at(-1)
      assert.match(request.url, provider === 'fish' ? /^https:\/\/api\.fish\.audio\//u : /^https:\/\/api\.breeze\.blue\//u)
      assert.equal(provider === 'fish' ? request.headers.authorization : request.headers['xi-api-key'], provider === 'fish' ? 'Bearer fish-test' : 'breeze-test')
    }
  }), { seed: 0x51eec7, numRuns: 100 })
})
