import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import ts from 'typescript'
import { clientModuleUrl, loadClientModule } from '../../test/helpers/client-modules.mjs'

const count = Number(process.argv[2] ?? 1000)
if (!Number.isSafeInteger(count) || count < 1) throw new Error('Expected a positive integer iteration count')
const current = await loadClientModule('src/host/qqbot-identity.ts')
let source = execFileSync('git', ['show', 'main:src/host/qqbot-identity.ts'], { encoding: 'utf8' })
for (const [specifier, path] of [
  ['./qqbot-memory.js', 'src/host/qqbot-memory.ts'],
  ['./provider-error.js', 'src/host/provider-error.ts'],
]) source = source.replace(`'${specifier}'`, JSON.stringify(await clientModuleUrl(path)))
const javascript = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const baseline = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`)
const directory = await mkdtemp(join(tmpdir(), 'dsh-qq-benchmark-'))
const file = join(directory, 'model-prefs.json')
try {
  const sessionIds = Object.fromEntries(Array.from({ length: 500 }, (_, index) => [`qqbot:bot:c2c:peer-${index}`, `session-${index}`]))
  await writeFile(file, JSON.stringify({ sessionIds }))
  const readers = { baseline: new baseline.QqIdentityReader(file), current: new current.QqIdentityReader(file) }
  const times = { baseline: [], current: [] }
  for (let iteration = 0; iteration < 4; iteration += 1) {
    const order = iteration % 2 === 0 ? ['baseline', 'current'] : ['current', 'baseline']
    for (const version of order) {
      const start = performance.now()
      for (let index = 0; index < count; index += 1) {
        assert.equal(readers[version].inspectSync('session-250').kind, 'qqbot')
      }
      if (iteration > 0) times[version].push(performance.now() - start)
    }
  }
  for (const values of Object.values(times)) values.sort((a, b) => a - b)
  process.stdout.write(`500 mappings, ${count} lookups: main ${times.baseline[1].toFixed(2)} ms, current ${times.current[1].toFixed(2)} ms\n`)
} finally {
  await unlink(file).catch(() => {})
  await rmdir(directory)
}
