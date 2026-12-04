import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { Fifo } = await loadClientModule('src/utils/fifo.ts')

test('generated FIFO mutations match ordered values across long drains, clears and reuse', () => {
  const action = fc.record({ kind: fc.constantFrom('push', 'shift', 'peek', 'clear'), value: fc.nat() })
  fc.assert(fc.property(fc.integer({ min: 1200, max: 1700 }), fc.array(action, { maxLength: 250 }), (cutoff, actions) => {
    const fifo = new Fifo(), expected = []
    for (let index = 0; index < 2500; index += 1) {
      const value = index % 7 === 0 ? undefined : { index }
      fifo.push(value)
      expected.push(value)
    }
    for (let index = 0; index < cutoff; index += 1) {
      assert.equal(fifo.peek(), expected[0])
      assert.equal(fifo.shift(), expected.shift())
      assert.equal(fifo.length, expected.length)
    }
    for (const action of actions) {
      if (action.kind === 'push') {
        const value = action.value % 7 === 0 ? undefined : { value: action.value }
        fifo.push(value)
        expected.push(value)
      } else if (action.kind === 'shift') assert.equal(fifo.shift(), expected.shift())
      else if (action.kind === 'peek') assert.equal(fifo.peek(), expected[0])
      else { fifo.clear(); expected.length = 0 }
      assert.equal(fifo.length, expected.length)
    }
    while (expected.length > 0) assert.equal(fifo.shift(), expected.shift())
    assert.equal(fifo.length, 0)
    assert.equal(fifo.shift(), undefined)
  }), { seed: 0xf1f01, numRuns: 100 })
})
