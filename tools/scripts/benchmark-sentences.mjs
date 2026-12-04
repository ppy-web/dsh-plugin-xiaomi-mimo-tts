import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import fc from 'fast-check'
import ts from 'typescript'
import { clientModuleUrl, loadClientModule } from '../../test/helpers/client-modules.mjs'

const current = await loadClientModule('src/text/segment.ts')
let source = execFileSync('git', ['show', 'main:src/text/segment.ts'], { encoding: 'utf8' })
for (const [specifier, path] of [
  ['./normalize.js', 'src/text/normalize.ts'],
  ['./xiaomi-audio-tags.js', 'src/text/xiaomi-audio-tags.ts'],
  ['../constants.js', 'src/constants.ts'],
]) source = source.replace(`'${specifier}'`, JSON.stringify(await clientModuleUrl(path)))
const javascript = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const baseline = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`)
const atom = fc.constantFrom('甲', 'a', '2', '.', '!', ';', '?', ' ', '\n', '\r', '😀', '\ud800', '\udc00', '[', ']', '(', ')', '（', '）', '[happy]', '[a.!?]', '(x.!)', '3.14')
fc.assert(fc.property(fc.array(atom, { maxLength: 100 }), fc.integer({ min: 1, max: 160 }), fc.integer({ min: 1, max: 200 }), (atoms, target, maximum) => {
  const text = atoms.join('')
  assert.deepEqual(current.splitBreezeTtsSentences(text, target, maximum, true), baseline.splitBreezeTtsSentences(text, target, maximum, true))
  for (const count of [1, 2]) {
    const expected = new baseline.TtsFirstSegmentLimiter(count)
    const actual = new current.TtsFirstSegmentLimiter(count)
    for (const end of [Math.floor(text.length / 3), Math.floor(text.length * 2 / 3), text.length]) {
      assert.equal(actual.limitPrepared(text.slice(0, end)), expected.limitPrepared(text.slice(0, end)))
    }
    assert.equal(actual.limitPrepared(text, true), expected.limitPrepared(text, true))
  }
}), { seed: 0x51eec7, numRuns: 2000 })
process.stdout.write('2,000 generated inputs matched main before timing.\n')
const args = process.argv.slice(2)
const full = args.includes('--full')
const sizes = args.filter(value => value !== '--full').map(Number)
if (sizes.some(size => !Number.isSafeInteger(size) || size < 1)) throw new Error('Expected positive integer sentence counts')
if (sizes.length === 0) sizes.push(100, 10_000, 30_000)

for (const size of sizes) {
  const text = (full ? '[轻笑]甲。' : '[happy]甲.').repeat(size)
  const expectedText = full ? (await loadClientModule('src/text/normalize.ts')).prepareBreezeTtsText(text) : text
  const times = { baseline: [], current: [] }
  for (let iteration = 0; iteration < 4; iteration += 1) {
    const outputs = {}
    const order = iteration % 2 === 0 ? ['baseline', 'current'] : ['current', 'baseline']
    for (const version of order) {
      const start = performance.now()
      outputs[version] = (version === 'baseline' ? baseline : current).splitBreezeTtsSentences(text, 80, 120, !full)
      const elapsed = performance.now() - start
      if (iteration > 0) times[version].push(elapsed)
    }
    assert.deepEqual(outputs.current, outputs.baseline)
    assert.equal(outputs.current.join(''), expectedText)
  }
  for (const values of Object.values(times)) values.sort((a, b) => a - b)
  const before = times.baseline[1]
  const after = times.current[1]
  process.stdout.write(`${full ? 'with normalization' : 'prepared text'}, ${size} sentences, ${text.length} UTF-16 units: main ${before.toFixed(2)} ms, current ${after.toFixed(2)} ms, ${(before / after).toFixed(2)}x\n`)
}
