import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import fc from 'fast-check'
import ts from 'typescript'
import { clientModuleUrl, loadClientModule } from '../../test/helpers/client-modules.mjs'

const current = await loadClientModule('src/text/concise.ts')
let source = execFileSync('git', ['show', 'main:src/text/concise.ts'], { encoding: 'utf8' })
for (const specifier of ['mdast-util-from-markdown', 'mdast-util-gfm', 'micromark-extension-gfm']) {
  source = source.replace(`'${specifier}'`, JSON.stringify(import.meta.resolve(specifier)))
}
for (const [specifier, path] of [
  ['./fenced-code.js', 'src/text/fenced-code.ts'],
  ['./markup.js', 'src/text/markup.ts'],
  ['./normalize.js', 'src/text/normalize.ts'],
]) source = source.replace(`'${specifier}'`, JSON.stringify(await clientModuleUrl(path)))
const javascript = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const baseline = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`)

const atom = fc.constantFrom('测试。', 'Hello! ', '甲😀乙。', '12.5 MB ', '下一步检查。', '如果需要，请先保存。', '但请先检查。', '不过请确认。', '不可删除。', '\n\n', '## 结论\n', '```\ncode\n```\n', '[链接](https://example.com)', '`x`')
fc.assert(fc.property(fc.array(atom, { maxLength: 40 }), parts => {
  const text = parts.join('')
  assert.equal(current.prepareConciseTtsText(text), baseline.prepareConciseTtsText(text))
}), { seed: 0xfd9e1d5, numRuns: 1000 })
process.stdout.write('1,000 generated Markdown inputs matched main before timing.\n')

const args = process.argv.slice(2)
const unique = args.includes('--unique')
const qualifications = args.includes('--qualifications')
if (unique && qualifications) throw new Error('Choose either --unique or --qualifications')
const sizes = args.filter(value => value !== '--unique' && value !== '--qualifications').map(Number)
if (sizes.some(size => !Number.isSafeInteger(size) || size < 1)) throw new Error('Expected positive integer sentence counts')
if (sizes.length === 0) sizes.push(100, 1000, 5000)
for (const size of sizes) {
  const background = qualifications ? '但请先检查。'.repeat(size)
    : unique ? Array.from({ length: size }, (_, index) => `普通背景说明第${index}条。`).join('') : '普通背景说明。'.repeat(size)
  const text = `请先确认。\n\n${background}\n\n下一步检查备份。`
  const times = { baseline: [], current: [] }
  for (let iteration = 0; iteration < 4; iteration += 1) {
    const outputs = {}
    for (const version of iteration % 2 === 0 ? ['baseline', 'current'] : ['current', 'baseline']) {
      const start = performance.now()
      outputs[version] = (version === 'baseline' ? baseline : current).prepareConciseTtsText(text)
      if (iteration > 0) times[version].push(performance.now() - start)
    }
    assert.equal(outputs.current, outputs.baseline)
  }
  for (const values of Object.values(times)) values.sort((a, b) => a - b)
  const before = times.baseline[1]
  const after = times.current[1]
  const kind = qualifications ? 'qualifications' : unique ? 'unique background sentences' : 'repeated background sentences'
  process.stdout.write(`${size} ${kind}, ${text.length} UTF-16 units: main ${before.toFixed(2)} ms, current ${after.toFixed(2)} ms, ${(before / after).toFixed(2)}x\n`)
}
