import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import fc from 'fast-check'
import ts from 'typescript'
import { clientModuleUrl, loadClientModule } from '../../test/helpers/client-modules.mjs'

const current = await loadClientModule('src/text/normalize.ts')
const mainMarkup = execFileSync('git', ['show', 'main:src/text/markup.ts'], { encoding: 'utf8' })
const mainMarkupJs = ts.transpile(mainMarkup, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const mainMarkupUrl = `data:text/javascript;base64,${Buffer.from(mainMarkupJs).toString('base64')}`
let source = execFileSync('git', ['show', 'main:src/text/normalize.ts'], { encoding: 'utf8' })
for (const [specifier, path] of [
  ['./fenced-code.js', 'src/text/fenced-code.ts'],
  ['./xiaomi-audio-tags.js', 'src/text/xiaomi-audio-tags.ts'],
]) source = source.replace(`'${specifier}'`, JSON.stringify(await clientModuleUrl(path)))
source = source.replace("'./markup.js'", JSON.stringify(mainMarkupUrl))
const javascript = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const baseline = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`)
const normalizers = ['prepareTtsText', 'prepareXiaomiTtsText', 'prepareXiaomiVoiceDesignText', 'prepareBreezeTtsText', 'stableSpeechMarkdown']

const atom = fc.constantFrom('甲', '乙', '。', '，', '!', '?', ' ', '\n', '\r', '3.14', 'a.com', '[轻笑]', '[tag]', '(soft)', '（停顿）', '<b>', '&amp;', '`x`', '😀', '\ud800', '\udc00', '\uE000', '\uE001')
fc.assert(fc.property(fc.array(atom, { maxLength: 100 }), fc.array(fc.constantFrom('。', '，', '甲', '[tag]', '(soft)', ''), { maxLength: 4 }), (atoms, tags) => {
  const text = atoms.join('')
  for (const name of normalizers) assert.equal(current[name](text), baseline[name](text), `${name}: ${JSON.stringify(text)}`)
  assert.equal(current.prepareExternalTtsText(text, tags), baseline.prepareExternalTtsText(text, tags))
}), { seed: 0x710230, numRuns: 5000 })

const han = fc.oneof(fc.integer({ min: 0x3400, max: 0x4dbf }), fc.integer({ min: 0x4e00, max: 0x9fff }))
const word = fc.array(han, { minLength: 1, maxLength: 10 }).map(codes => String.fromCharCode(...codes))
const punctuation = fc.constantFrom('，', '。', '！', '？', '；', '：', '、', ',', '.', '!', '?', ';', ':')
fc.assert(fc.property(word, fc.array(fc.tuple(punctuation, fc.boolean(), word), { maxLength: 40 }), fc.option(punctuation, { nil: '' }), (first, rest, last) => {
  const text = first + rest.map(([mark, space, next]) => `${mark}${space ? ' ' : ''}${next}`).join('') + last
  for (const name of normalizers) assert.equal(current[name](text), baseline[name](text), `${name}: ${JSON.stringify(text)}`)
  assert.equal(current.prepareExternalTtsText(text), baseline.prepareExternalTtsText(text))
}), { seed: 0x710231, numRuns: 3000 })

for (const text of [
  '甲'.repeat(20000) + 'X', '甲。'.repeat(10000) + 'X', `${'甲'.repeat(20000)}[轻笑]`,
  '    你好。', '甲 。乙', '甲。。乙', '甲。\n乙', '甲 !', '甲[', '甲!', '甲。乙',
]) {
  for (const name of normalizers) assert.equal(current[name](text), baseline[name](text), `${name}: ${JSON.stringify(text.slice(0, 30))}`)
  for (const tags of [[], ['。'], ['甲'], ['[轻笑]']]) assert.equal(current.prepareExternalTtsText(text, tags), baseline.prepareExternalTtsText(text, tags))
}
process.stdout.write('8,000 generated inputs and boundary cases matched main before timing.\n')

for (const [description, text, repetitions] of [
  ['short plain Chinese reply', '你好，今天过得怎么样？希望你一切顺利。', 5000],
  ['long plain Chinese reply', '你好，今天过得怎么样？希望你一切顺利。'.repeat(300), 50],
  ['mixed Markdown and audio tags', '今天[轻笑]很好。请查看[详情](https://example.com)。'.repeat(10), 300],
  ['unclosed currency-like expressions', '$1 + '.repeat(2400), 5],
]) {
  assert.equal(current.prepareTtsText(text), baseline.prepareTtsText(text))
  const times = { baseline: [], current: [] }
  for (let iteration = 0; iteration < 5; iteration += 1) {
    for (const version of iteration % 2 === 0 ? ['baseline', 'current'] : ['current', 'baseline']) {
      const prepare = (version === 'baseline' ? baseline : current).prepareTtsText
      const start = performance.now()
      for (let index = 0; index < repetitions; index += 1) prepare(text)
      if (iteration > 0) times[version].push(performance.now() - start)
    }
  }
  for (const values of Object.values(times)) values.sort((a, b) => a - b)
  const before = times.baseline[1], after = times.current[1]
  process.stdout.write(`${description}, ${text.length} UTF-16 units × ${repetitions}: main ${before.toFixed(2)} ms, current ${after.toFixed(2)} ms, ${(before / after).toFixed(2)}x\n`)
}

const growingText = '今天阳光很好，心情也很不错。'.repeat(500).slice(0, 5000)
for (let end = 5; end <= growingText.length; end += 5) {
  const prefix = growingText.slice(0, end)
  const expected = baseline.stableSpeechMarkdown(prefix)
  const actual = current.stableSpeechMarkdown(prefix)
  assert.equal(actual, expected)
  assert.equal(current.prepareXiaomiTtsText(actual), baseline.prepareXiaomiTtsText(expected))
}
const streamTimes = { baseline: [], current: [] }
for (let iteration = 0; iteration < 4; iteration += 1) {
  for (const version of iteration % 2 === 0 ? ['baseline', 'current'] : ['current', 'baseline']) {
    const module = version === 'baseline' ? baseline : current
    const start = performance.now()
    for (let end = 5; end <= growingText.length; end += 5) module.prepareXiaomiTtsText(module.stableSpeechMarkdown(growingText.slice(0, end)))
    if (iteration > 0) streamTimes[version].push(performance.now() - start)
  }
}
for (const values of Object.values(streamTimes)) values.sort((a, b) => a - b)
const before = streamTimes.baseline[1], after = streamTimes.current[1]
process.stdout.write(`growing reply, ${growingText.length} UTF-16 units in 1000 updates: main ${before.toFixed(2)} ms, current ${after.toFixed(2)} ms, ${(before / after).toFixed(2)}x\n`)
