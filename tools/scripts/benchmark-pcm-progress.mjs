import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import fc from 'fast-check'
import ts from 'typescript'
import { loadClientModule } from '../../test/helpers/client-modules.mjs'

const source = execFileSync('git', ['show', 'main:src/client/playback/live-speech-controller.ts'], { encoding: 'utf8' })
const file = ts.createSourceFile('baseline.ts', source, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS)
const declaration = file.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === 'trackPcmProgress')
if (!declaration) throw new Error('main does not contain trackPcmProgress')
const baselineCode = ts.transpile(`export ${declaration.getText(file)}`, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const baseline = (await import(`data:text/javascript;base64,${Buffer.from(baselineCode).toString('base64')}`)).trackPcmProgress
const current = (await loadClientModule('src/client/playback/live-speech-controller.ts')).trackPcmProgress

const event = fc.oneof(
  fc.record({ kind: fc.constant('schedule'), duration: fc.integer({ min: 1, max: 30 }), gap: fc.integer({ min: 0, max: 8 }) }),
  fc.record({ kind: fc.constant('clock'), time: fc.integer({ min: 0, max: 500 }) }),
  fc.constant({ kind: 'query' }),
)
fc.assert(fc.property(fc.array(event, { maxLength: 150 }), events => {
  const trackers = [baseline(), current()], calls = [[], []]
  let now = 0, lastEnd = 0, index = 0
  for (const item of events) {
    if (item.kind === 'schedule') {
      const start = Math.max(lastEnd, now + item.gap), length = item.duration, id = index++
      lastEnd = start + length
      for (const [version, tracker] of trackers.entries()) tracker.addChunk(() => {
        calls[version].push(id)
        return Math.min(length, Math.max(0, now - start))
      }, length)
    } else if (item.kind === 'clock') now = item.time
    assert.equal(trackers[1].elapsed(), trackers[0].elapsed())
    assert.equal(trackers[1].duration(), trackers[0].duration())
    assert.deepEqual(calls[1], calls[0])
  }
}), { seed: 0x90c5, numRuns: 500 })

for (const [description, count, step] of [
  ['single catch-up', 1000, 1000],
  ['single catch-up', 10000, 10000],
  ['single catch-up', 40000, 40000],
  ['incremental catch-up', 40000, 1000],
]) {
  const samples = { baseline: [], current: [] }
  for (let iteration = 0; iteration < 5; iteration += 1) {
    for (const version of iteration % 2 ? ['current', 'baseline'] : ['baseline', 'current']) {
      const tracker = (version === 'baseline' ? baseline : current)()
      let completed = 0
      for (let index = 0; index < count; index += 1) tracker.addChunk(() => index < completed ? 1 : 0, 1)
      const start = performance.now()
      for (completed = step; completed <= count; completed += step) assert.equal(tracker.elapsed(), completed)
      const elapsed = performance.now() - start
      assert.equal(tracker.duration(), count)
      if (iteration > 0) samples[version].push(elapsed)
    }
  }
  for (const times of Object.values(samples)) times.sort((a, b) => a - b)
  const before = samples.baseline[1], after = samples.current[1]
  process.stdout.write(`${description}, ${count} pre-scheduled chunks: main ${before.toFixed(2)} ms, current ${after.toFixed(2)} ms, ${(before / after).toFixed(2)}x (progress tracking only)\n`)
}
process.stdout.write('500 generated operation sequences matched main, including callback order.\n')
