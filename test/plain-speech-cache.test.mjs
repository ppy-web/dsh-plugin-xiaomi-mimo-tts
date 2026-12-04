import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { PlainChineseSpeechCache } = await loadClientModule('src/text/plain-speech.ts')
const { stableSpeechMarkdown, prepareTtsText, prepareXiaomiTtsText, prepareXiaomiVoiceDesignText, prepareBreezeTtsText } = await loadClientModule('src/text/normalize.ts')
const han = fc.oneof(fc.integer({ min: 0x3400, max: 0x4dbf }), fc.integer({ min: 0x4e00, max: 0x9fff }))
const word = fc.array(han, { minLength: 1, maxLength: 6 }).map(codes => String.fromCharCode(...codes))
const punctuation = fc.constantFrom('，', '。', '！', '？', '；', '：', '、', ',', '.', '!', '?', ';', ':')

test('every generated plain Chinese prefix matches all built-in normalizers', () => {
  fc.assert(fc.property(word, fc.array(fc.tuple(punctuation, fc.boolean(), word), { maxLength: 20 }),
    fc.option(fc.tuple(punctuation, fc.boolean()), { nil: undefined }), (first, parts, last) => {
      const input = first + parts.map(([mark, space, next]) => `${mark}${space ? ' ' : ''}${next}`).join('')
        + (last ? `${last[0]}${last[1] ? ' ' : ''}` : '')
      const cache = new PlainChineseSpeechCache()
      for (let end = 1; end <= input.length; end += 1) {
        const prefix = input.slice(0, end)
        assert.equal(cache.update(prefix), true)
        assert.equal(stableSpeechMarkdown(prefix), prefix)
        const prepared = cache.normalizedFor(prefix)
        for (const normalize of [prepareTtsText, prepareXiaomiTtsText, prepareXiaomiVoiceDesignText, prepareBreezeTtsText]) assert.equal(prepared, normalize(prefix))
        assert.equal(cache.normalizedFor(`${prefix}甲`), undefined)
      }
    },
  ), { seed: 0x51c4, numRuns: 200 })
})

test('edits and invalid characters cannot leave an applicable stale cached value', () => {
  const cache = new PlainChineseSpeechCache()
  assert.equal(cache.update('甲。 乙'), true)
  assert.equal(cache.normalizedFor('甲。 乙'), '甲. 乙')
  assert.equal(cache.update('甲！'), true)
  assert.equal(cache.normalizedFor('甲！'), '甲!')
  assert.equal(cache.update('甲！[标签]'), false)
  assert.equal(cache.normalizedFor('甲！'), undefined)
  assert.equal(cache.normalizedFor('甲！[标签]'), undefined)
  assert.equal(cache.update('甲。'), false)
  assert.equal(cache.normalizedFor('甲。'), undefined)
})
