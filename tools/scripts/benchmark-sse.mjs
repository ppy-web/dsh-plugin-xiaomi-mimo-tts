import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { loadClientModule } from '../../test/helpers/client-modules.mjs'

const { parseSseRecords } = await loadClientModule('src/utils/encoding.ts')
const { SseRecordBuffer } = await loadClientModule('src/utils/sse-records.ts')
const sizes = process.argv.slice(2).map(Number)
if (sizes.some(size => !Number.isSafeInteger(size) || size < 1)) throw new Error('Expected positive integer chunk sizes')
if (sizes.length === 0) sizes.push(32, 256, 4096)

const text = `data: ${'A'.repeat(262_144)}\n\n`
for (const size of sizes) {
  const times = { baseline: [], current: [] }
  for (let iteration = 0; iteration < 4; iteration += 1) {
    const results = {}
    const order = iteration % 2 === 0 ? ['baseline', 'current'] : ['current', 'baseline']
    for (const version of order) {
      const start = performance.now()
      let pending = ''
      const parser = new SseRecordBuffer()
      const events = []
      for (let index = 0; index < text.length; index += size) {
        const chunk = text.slice(index, index + size)
        if (version === 'baseline') {
          const parsed = parseSseRecords(pending + chunk)
          pending = parsed.remainder
          events.push(...parsed.events)
        } else events.push(...parser.append(chunk))
      }
      const elapsed = performance.now() - start
      if (iteration > 0) times[version].push(elapsed)
      results[version] = events
      assert.equal(version === 'baseline' ? pending.length : parser.pendingLength, 0)
    }
    assert.deepEqual(results.current, results.baseline)
  }
  for (const values of Object.values(times)) values.sort((a, b) => a - b)
  const before = times.baseline[1]
  const after = times.current[1]
  process.stdout.write(`${text.length} UTF-16 units, ${size}-unit chunks: baseline ${before.toFixed(2)} ms, current ${after.toFixed(2)} ms, ${(before / after).toFixed(2)}x\n`)
}
