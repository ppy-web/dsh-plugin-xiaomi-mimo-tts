import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { messageText, messageTime, messageLiveIdentity } = await loadClientModule('src/client/conversation/message-text.ts')
const SEED = 0x8ae2f53
const node = fc.record({
  kind: fc.constantFrom('assistant', 'user'),
  messageId: fc.option(fc.constantFrom('a', 'b', 'c'), { nil: undefined }),
  time: fc.integer({ min: 0, max: 100000 }),
  turn: fc.integer({ min: 0, max: 20 }),
  step: fc.integer({ min: 0, max: 20 }),
  text: fc.array(fc.constantFrom('甲', '乙', 'a', '1', '𠀀'), { maxLength: 8 }).map(parts => parts.join('')),
}).map(({ text, ...fields }) => ({ ...fields, blocks: [{ kind: 'text', text }] }))

test('message cache matches first-assistant lookup across immutable generated snapshots', () => {
  fc.assert(fc.property(fc.array(node, { maxLength: 40 }), node, fc.nat(), (generated, replacement, selected) => {
    const original = Object.freeze(generated.slice())
    const position = original.length === 0 ? 0 : selected % original.length
    const updated = Object.freeze(original.length === 0 ? [replacement] : original.map((item, index) => index === position ? replacement : item))
    for (const nodes of [original, original, updated, updated, original]) {
      const legacy = { nodes }
      for (const id of ['a', 'b', 'c', 'missing']) {
        const expected = nodes.find(item => item.kind === 'assistant' && item.messageId === id)
        assert.equal(messageText(legacy, id), expected?.blocks[0].text ?? '')
        assert.equal(messageTime(legacy, id), expected?.time ?? null)
        assert.deepEqual(messageLiveIdentity(legacy, id), expected ? { turn: expected.turn, step: expected.step } : null)
      }
    }
  }), { seed: SEED, numRuns: 500 })
})
