import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { findSpeechMarkup } = await loadClientModule('src/text/markup.ts')

test('generated unmatched currency-like tokens remain plain speech and do not invent markup', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 500 }), fc.constantFrom('1', '2', '9'), fc.boolean(), (count, digit, spaced) => {
    const text = (spaced ? `$${digit} + ` : `$${digit}`).repeat(count) + '。'
    for (const streaming of [false, true]) assert.deepEqual(findSpeechMarkup(text, streaming), { spans: [], pending: text.length })
  }), { seed: 0x7a12f, numRuns: 150 })
})

test('a valid final math delimiter still closes the earliest generated dollar token', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 500 }), fc.constantFrom('1', '2', '9'), (count, digit) => {
    const text = `$${digit}`.repeat(count) + '$'
    const expected = { spans: [{ start: 0, end: text.length, kind: 'inlineMath', text: undefined }], pending: text.length }
    for (const streaming of [false, true]) assert.deepEqual(findSpeechMarkup(text, streaming), expected)
  }), { seed: 0x7a130, numRuns: 150 })
})

test('unclosed escaped math markers remain pending only while streaming', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 500 }), count => {
    const text = '\\(甲'.repeat(count)
    assert.deepEqual(findSpeechMarkup(text, false), { spans: [], pending: text.length })
    assert.deepEqual(findSpeechMarkup(text, true), { spans: [], pending: 0 })
  }), { seed: 0x7a131, numRuns: 100 })
})
