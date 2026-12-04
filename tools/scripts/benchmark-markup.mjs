import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import fc from 'fast-check'
import ts from 'typescript'
import { loadClientModule } from '../../test/helpers/client-modules.mjs'

const current = await loadClientModule('src/text/markup.ts')
const source = execFileSync('git', ['show', 'main:src/text/markup.ts'], { encoding: 'utf8' })
const javascript = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const baseline = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`)
const atom = fc.constantFrom('甲', 'a', '0', '1', ' ', '\t', '\n', '\r\n', '\n\n', '\r\n\r\n', '$', '$$', '$$$', '\\$', '\\(', '\\)', '\\[', '\\]', '(', ')', '（', '）', '[', ']', '![', '[tag]', '<', '<b>', '&', '&amp;', '`', '```', '。', '！', '😀', '\ud800')
fc.assert(fc.property(fc.array(atom, { maxLength: 120 }), fc.boolean(), fc.integer({ min: 0, max: 2 }), (atoms, streaming, tagMode) => {
  const text = atoms.join('')
  const isTag = tagMode === 0 ? undefined : tagMode === 1 ? tag => tag === '[tag]' || tag === '(soft)' : () => true
  assert.deepEqual(current.findSpeechMarkup(text, streaming, isTag), baseline.findSpeechMarkup(text, streaming, isTag), JSON.stringify(text))
}), { seed: 0x7a120, numRuns: 12000 })

const alphabet = ['$', '1', '\\', '(', ')', '\n', '\r', ' ']
let exhaustiveCases = 0
function exhaust(text, remaining) {
  for (const streaming of [false, true]) assert.deepEqual(current.findSpeechMarkup(text, streaming), baseline.findSpeechMarkup(text, streaming), JSON.stringify(text))
  exhaustiveCases += 1
  if (remaining === 0) return
  for (const character of alphabet) exhaust(text + character, remaining - 1)
}
exhaust('', 6)

for (const unit of ['$1 + ', '$1', '\\(甲', '$1 \\(甲']) for (const suffix of ['', '。', '\n\n尾', '$', '\\)', '$a$']) {
  const text = unit.repeat(100) + suffix
  for (const streaming of [false, true]) assert.deepEqual(current.findSpeechMarkup(text, streaming), baseline.findSpeechMarkup(text, streaming))
}
process.stdout.write(`12,000 generated inputs, ${exhaustiveCases} bounded exhaustive inputs and adversarial boundary cases matched main before timing.\n`)

for (const [description, text, streaming] of [
  ['unclosed currency-like tokens', '$1 + '.repeat(4000), false],
  ['unclosed tokens with a final sentence boundary', '$1'.repeat(4000) + '。', true],
  ['unclosed escaped math markers', '\\(甲'.repeat(4000), false],
]) {
  const times = { baseline: [], current: [] }
  for (let iteration = 0; iteration < 4; iteration += 1) {
    const outputs = {}
    for (const version of iteration % 2 === 0 ? ['baseline', 'current'] : ['current', 'baseline']) {
      const parse = (version === 'baseline' ? baseline : current).findSpeechMarkup
      const start = performance.now()
      outputs[version] = parse(text, streaming)
      if (iteration > 0) times[version].push(performance.now() - start)
    }
    assert.deepEqual(outputs.current, outputs.baseline)
  }
  for (const values of Object.values(times)) values.sort((a, b) => a - b)
  const before = times.baseline[1], after = times.current[1]
  process.stdout.write(`${description}, ${text.length} UTF-16 units: main ${before.toFixed(2)} ms, current ${after.toFixed(2)} ms, ${(before / after).toFixed(2)}x\n`)
}
