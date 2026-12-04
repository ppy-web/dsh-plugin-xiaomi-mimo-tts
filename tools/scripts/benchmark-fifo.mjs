import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import fc from 'fast-check'
import ts from 'typescript'
import { clientModuleUrl, loadClientModule } from '../../test/helpers/client-modules.mjs'

async function mainClass(path, name, imports = '') {
  const source = execFileSync('git', ['show', `main:${path}`], { encoding: 'utf8' })
  const file = ts.createSourceFile('baseline.ts', source, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS)
  const declaration = file.statements.find(statement => ts.isClassDeclaration(statement) && statement.name?.text === name)
  if (!declaration) throw new Error(`main does not contain ${name}`)
  const code = imports + ts.transpile(declaration.getText(file), { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
  return (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`))[name]
}

const imports = `import { abortable } from ${JSON.stringify(await clientModuleUrl('src/host/abortable.ts'))};\n`
  + `import { TtsProviderError } from ${JSON.stringify(await clientModuleUrl('src/host/provider-error.ts'))};\n`
const baselinePcm = await mainClass('src/host/pcm-queue.ts', 'PcmQueue', imports)
const baselineSpeech = await mainClass('src/types/playback.ts', 'AbortableSentenceQueue')
const currentPcm = (await loadClientModule('src/host/pcm-queue.ts')).PcmQueue
const currentSpeech = (await loadClientModule('src/types/playback.ts')).AbortableSentenceQueue

async function pcmOutput(Queue, chunks) {
  const queue = new Queue(Math.max(1, chunks.reduce((sum, chunk) => sum + chunk.length, 0)), new AbortController().signal)
  for (const chunk of chunks) queue.push(chunk)
  queue.end()
  const output = []
  for await (const chunk of queue) output.push([...chunk])
  return output
}

async function speechOutput(Queue, sentences) {
  const started = [], finished = Promise.withResolvers()
  let release
  const queue = new Queue(text => {
    started.push(text)
    return text === 'gate' ? new Promise(resolve => { release = resolve }) : Promise.resolve()
  }, { onBusyChange: busy => { if (!busy) finished.resolve() } })
  queue.enqueue('gate')
  for (const sentence of sentences) queue.enqueue(sentence)
  release()
  await finished.promise
  return started.slice(1)
}

await fc.assert(fc.asyncProperty(
  fc.array(fc.uint8Array({ minLength: 1, maxLength: 8 }), { maxLength: 50 }),
  fc.array(fc.string({ maxLength: 10 }), { maxLength: 50 }),
  async (chunks, values) => {
    const sentences = values.map(value => `text:${value}`)
    assert.deepEqual(await pcmOutput(baselinePcm, chunks), await pcmOutput(currentPcm, chunks))
    assert.deepEqual(await speechOutput(baselineSpeech, sentences), await speechOutput(currentSpeech, sentences))
  },
), { seed: 0xf1f00, numRuns: 100 })

async function measurePcm(Queue, count) {
  const queue = new Queue(count, new AbortController().signal)
  for (let index = 0; index < count; index += 1) queue.push(Uint8Array.of(index % 251))
  queue.end()
  let received = 0, checksum = 0
  const start = performance.now()
  for await (const chunk of queue) { received += 1; checksum += chunk[0] }
  const elapsed = performance.now() - start
  assert.equal(received, count)
  assert.equal(checksum, Math.floor(count / 251) * 31375 + ((count % 251) * ((count % 251) - 1)) / 2)
  return elapsed
}

async function measureSpeech(Queue, count) {
  let release, received = 0
  const finished = Promise.withResolvers()
  const queue = new Queue(text => {
    if (text === 'gate') return new Promise(resolve => { release = resolve })
    received += 1
    return Promise.resolve()
  }, { onBusyChange: busy => { if (!busy) finished.resolve() } })
  queue.enqueue('gate')
  for (let index = 0; index < count; index += 1) queue.enqueue('sentence')
  const start = performance.now()
  release()
  await finished.promise
  const elapsed = performance.now() - start
  assert.equal(received, count)
  return elapsed
}

const counts = process.argv.includes('--quick') ? [1000, 10000] : [1000, 10000, 80000]
for (const [description, measure, baseline, current] of [
  ['PCM chunks', measurePcm, baselinePcm, currentPcm],
  ['speech sentences', measureSpeech, baselineSpeech, currentSpeech],
]) {
  for (const count of counts) {
    const times = { baseline: [], current: [] }
    for (let iteration = 0; iteration < 4; iteration += 1) {
      for (const version of iteration % 2 ? ['current', 'baseline'] : ['baseline', 'current']) {
        const elapsed = await measure(version === 'baseline' ? baseline : current, count)
        if (iteration > 0) times[version].push(elapsed)
      }
    }
    for (const samples of Object.values(times)) samples.sort((a, b) => a - b)
    const before = times.baseline[1], after = times.current[1]
    process.stdout.write(`${description}, ${count} queued: main ${before.toFixed(2)} ms, current ${after.toFixed(2)} ms, ${(before / after).toFixed(2)}x (queue drain only)\n`)
  }
}
process.stdout.write('100 generated normal-path sequences matched main; cancellation and error paths are checked separately.\n')
