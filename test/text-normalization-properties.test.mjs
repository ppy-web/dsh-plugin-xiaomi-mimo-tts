import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { prepareTtsText, prepareXiaomiTtsText, prepareXiaomiVoiceDesignText, prepareBreezeTtsText, prepareExternalTtsText, stableSpeechMarkdown } = await loadClientModule('src/text/normalize.ts')
const fragment = fc.array(fc.constantFrom('甲', '乙', '丙', '丁'), { minLength: 1, maxLength: 8 }).map(chars => chars.join(''))
const dash = fc.array(fc.constantFrom('—', '–', '－'), { minLength: 1, maxLength: 6 }).map(chars => chars.join(''))

test('generated dash runs preserve pauses and surrounding prose for each speech normalizer', () => {
  fc.assert(fc.property(
    fragment, fc.array(fc.tuple(dash, fc.integer({ min: 0, max: 3 }), fc.integer({ min: 0, max: 3 }), fragment), { maxLength: 12 }),
    (first, continuations) => {
      let input = first, expected = first
      for (const [marks, before, after, next] of continuations) {
        input += `${' '.repeat(before)}${marks}${' '.repeat(after)}${next}`
        expected += `,${after ? ' ' : ''}${next}`
      }
      for (const prepare of [prepareTtsText, prepareXiaomiVoiceDesignText, prepareBreezeTtsText]) assert.equal(prepare(input), expected)
    },
  ), { seed: 0xece198b, numRuns: 400 })
})

test('plain generated Chinese prose keeps all characters and normalizes only sentence punctuation', () => {
  const han = fc.oneof(fc.integer({ min: 0x3400, max: 0x4dbf }), fc.integer({ min: 0x4e00, max: 0x9fff }))
  const word = fc.array(han, { minLength: 1, maxLength: 8 }).map(codes => String.fromCharCode(...codes))
  const punctuation = fc.constantFrom('，', '。', '！', '？', '；', '：', '、', ',', '.', '!', '?', ';', ':')
  const normalized = { '，': ',', '。': '.', '！': '!', '？': '?', '；': ';', '：': ':', '、': ',' }
  fc.assert(fc.property(word, fc.array(fc.tuple(punctuation, fc.boolean(), word), { maxLength: 30 }), fc.option(punctuation, { nil: '' }),
    (first, rest, last) => {
      let input = first, expected = first
      for (const [mark, space, next] of rest) {
        input += `${mark}${space ? ' ' : ''}${next}`
        expected += `${normalized[mark] ?? mark}${space ? ' ' : ''}${next}`
      }
      input += last
      expected += normalized[last] ?? last
      for (const prepare of [prepareTtsText, prepareXiaomiTtsText, prepareXiaomiVoiceDesignText, prepareBreezeTtsText, prepareExternalTtsText]) {
        assert.equal(prepare(input), expected)
      }
      assert.equal(stableSpeechMarkdown(input), input)
    },
  ), { seed: 0x710230, numRuns: 600 })
})

test('external engines preserve caller-declared tags even when they are plain punctuation', () => {
  assert.equal(prepareExternalTtsText('甲。乙', ['。']), '甲。乙')
  assert.equal(prepareExternalTtsText('甲，乙。', ['，']), '甲，乙.')
})

test('streaming punctuation that could begin markup remains pending', () => {
  assert.equal(stableSpeechMarkdown('甲 !'), '甲 ')
  assert.equal(stableSpeechMarkdown('甲['), '甲')
  assert.equal(stableSpeechMarkdown('甲!'), '甲!')
})

test('plain-text ideograph ranges contain no characters removed by symbol filtering', () => {
  const removed = /(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\p{So})/u
  for (const [first, last] of [[0x3400, 0x4dbf], [0x4e00, 0x9fff]]) {
    for (let code = first; code <= last; code += 1) assert.equal(removed.test(String.fromCharCode(code)), false, code.toString(16))
  }
})

test('generated reference definitions never leak through nested quote prefixes', () => {
  const prefix = fc.array(fc.constantFrom(' ', '\t', '>'), { maxLength: 150 }).map(parts => parts.join(''))
  fc.assert(fc.property(prefix, name => {
    const input = `前文。\n${name}[来源]: https://example.com/hidden\n后文。`
    assert.equal(prepareTtsText(input), '前文.后文.')
  }), { seed: 0xfb0399d, numRuns: 300 })
})
