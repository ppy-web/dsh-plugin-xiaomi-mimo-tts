import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'
import { withBrowserPlayback } from './helpers/browser-playback.mjs'

const { trackPcmProgress } = await loadClientModule('src/client/playback/live-speech-controller.ts')
const { PcmAudioQueue } = await loadClientModule('src/client/playback/pcm-audio-queue.ts')

test('generated scheduled PCM chunks report only played time across clock changes and gaps', () => {
  const event = fc.oneof(
    fc.record({ kind: fc.constant('schedule'), duration: fc.integer({ min: 1, max: 20 }), gap: fc.integer({ min: 0, max: 5 }) }),
    fc.record({ kind: fc.constant('clock'), time: fc.integer({ min: 0, max: 250 }) }),
    fc.constant({ kind: 'query' }),
  )
  fc.assert(fc.property(fc.array(event, { minLength: 1, maxLength: 160 }), events => {
    const progress = trackPcmProgress()
    let clock = 0, previousEnd = 0, played = 0, duration = 0, remaining = []
    for (const item of events) {
      if (item.kind === 'schedule') {
        const start = Math.max(previousEnd, clock + item.gap), length = item.duration
        previousEnd = start + length
        progress.addChunk(() => Math.min(length, Math.max(0, clock - start)), length)
        remaining.push({ start, length }); duration += length
      } else if (item.kind === 'clock') clock = item.time
      const firstPending = remaining.findIndex(chunk => clock < chunk.start + chunk.length)
      const finished = firstPending < 0 ? remaining.length : firstPending
      played += remaining.slice(0, finished).reduce((sum, chunk) => sum + chunk.length, 0)
      remaining = remaining.slice(finished)
      const current = remaining[0]
      const expected = played + (current ? Math.min(current.length, Math.max(0, clock - current.start)) : 0)
      assert.equal(progress.elapsed(), expected)
      assert.equal(progress.duration(), duration)
    }
  }), { seed: 0x90c4, numRuns: 350 })
})

test('completed chunks stay consumed and callback failures do not repeat their duration', () => {
  const progress = trackPcmProgress(), failure = new Error('clock-failed')
  let firstCalls = 0, fail = true
  progress.addChunk(() => { firstCalls += 1; return 1 }, 1)
  progress.addChunk(() => { if (fail) throw failure; return 0.5 }, 1)
  assert.throws(progress.elapsed, error => error === failure)
  fail = false
  assert.equal(progress.elapsed(), 1.5)
  assert.equal(progress.elapsed(), 1.5)
  assert.equal(firstCalls, 1)
  assert.equal(progress.duration(), 2)
})

test('generated callback failures preserve all earlier completed chunks exactly once', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 3000 }), fc.nat(), (count, position) => {
    const progress = trackPcmProgress(), failure = new Error('clock-failed'), calls = new Uint8Array(count)
    const failedIndex = position % count
    let failed = false
    for (let index = 0; index < count; index += 1) progress.addChunk(() => {
      calls[index] += 1
      if (index === failedIndex && !failed) { failed = true; throw failure }
      return 1
    }, 1)
    assert.throws(progress.elapsed, error => error === failure)
    assert.equal(progress.elapsed(), count)
    assert.equal(progress.duration(), count)
    for (let index = 0; index < count; index += 1) assert.equal(calls[index], index === failedIndex ? 2 : 1)
  }), { seed: 0x90c6, numRuns: 120 })
})

test('long streams keep progress stable while old chunks are consumed in batches', () => {
  const progress = trackPcmProgress(), count = 7000, calls = new Uint32Array(count)
  let completed = 0
  for (let index = 0; index < count; index += 1) progress.addChunk(() => { calls[index] += 1; return index < completed ? 1 : 0 }, 1)
  for (completed = 1000; completed < count; completed += 1000) assert.equal(progress.elapsed(), completed)
  completed = count
  assert.equal(progress.elapsed(), count)
  const previousCalls = calls[0]
  let tail = 0.25
  progress.addChunk(() => tail, 1)
  assert.equal(progress.elapsed(), count + 0.25)
  assert.equal(calls[0], previousCalls)
  tail = 1
  assert.equal(progress.elapsed(), count + 1)
  assert.equal(progress.duration(), count + 1)
})

test('PCM progress follows the audio clock through a gap and pause', async () => {
  await withBrowserPlayback(async state => {
    const progress = trackPcmProgress()
    const queue = new PcmAudioQueue({ onBusyChange() {}, onPlaybackStart() {} })
    try {
      await queue.enqueueBytes(new Uint8Array(48000), undefined, progress.addChunk)
      const clock = state.contexts[0], near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9)
      clock.advanceTo(0.53); near(progress.elapsed(), 0.5)
      clock.advanceTo(1.04); near(progress.elapsed(), 1)
      clock.advanceTo(2.5); near(progress.elapsed(), 1)
      await queue.enqueueBytes(new Uint8Array(24000), undefined, progress.addChunk)
      clock.advanceTo(2.73); near(progress.elapsed(), 1.2)
      await queue.pause()
      clock.advanceTo(3.03); near(progress.elapsed(), 1.2)
      await queue.resume()
      clock.advanceTo(3.03); near(progress.elapsed(), 1.5)
      near(progress.duration(), 1.5)
    } finally { await queue.dispose() }
  })
})
