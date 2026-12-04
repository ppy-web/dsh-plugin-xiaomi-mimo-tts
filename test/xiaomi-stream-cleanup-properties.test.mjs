import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { consumeXiaomiSse } = await loadClientModule('src/host/stream-synthesis.ts')

test('Xiaomi stream errors return even if source cancellation does not settle', async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom('consumer', 'invalid-json'), async mode => {
    const gate = Promise.withResolvers(), failure = new Error('generated-consumer-failure')
    const payload = mode === 'consumer' ? 'data: {"choices":[{"delta":{"audio":{"data":"AQ=="}}}]}\n\n' : 'data: invalid-json\n\n'
    let cancels = 0, timer
    const body = new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode(payload)) },
      cancel() { cancels += 1; return gate.promise },
    })
    const reading = consumeXiaomiSse(body, 4096, () => { throw failure }).then(() => null, error => error)
    try {
      const outcome = await Promise.race([reading, new Promise(resolve => { timer = setTimeout(() => resolve('timeout'), 100) })])
      if (mode === 'consumer') assert.equal(outcome, failure)
      else assert.ok(outcome instanceof SyntaxError)
      assert.equal(cancels, 1)
      assert.equal(body.locked, false)
    } finally { clearTimeout(timer); gate.resolve() }
  }), { seed: 0xed30bba, numRuns: 20 })
})

test('invalid Xiaomi stream limits fail before reading and release their lock', async () => {
  await fc.assert(fc.asyncProperty(
    fc.constantFrom(0, -1, 0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1), async limit => {
      const gate = Promise.withResolvers()
      let cancellations = 0, timer
      const body = new ReadableStream({ cancel() { cancellations += 1; return gate.promise } })
      try {
        const result = consumeXiaomiSse(body, limit, () => {}).then(() => null, error => error)
        const outcome = await Promise.race([result, new Promise(resolve => { timer = setTimeout(() => resolve('timeout'), 100) })])
        assert.equal(outcome?.code, 'stream-buffer-limit')
        assert.equal(cancellations, 1)
        assert.equal(body.locked, false)
      } finally { clearTimeout(timer); gate.resolve() }
    },
  ), { seed: 0xed30bbb, numRuns: 30 })
})
