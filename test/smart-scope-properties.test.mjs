import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { TtsFirstSegmentLimiter } = await loadClientModule('src/text/segment.ts')
const { prepareTtsText } = await loadClientModule('src/text/normalize.ts')
const { DEFAULT_TTS_SEGMENT_CHARACTERS } = await loadClientModule('src/constants.ts')
const { applyTtsLivePlaybackScope, TTS_SMART_TRUNCATION_OUTROS } = await loadClientModule('src/text/scope-light.ts')

test('generated Smart live replies add one closing cue only at completion when enough speech remains unread', () => {
  fc.assert(fc.property(
    fc.integer({ min: 0, max: 80 }), fc.integer({ min: -5, max: 5 }), fc.integer({ min: 0, max: 100 }),
    fc.integer({ min: 0, max: TTS_SMART_TRUNCATION_OUTROS.length - 1 }), fc.boolean(),
    (extra, delta, partialPercent, cueIndex, alreadyPrepared) => {
      const count = DEFAULT_TTS_SEGMENT_CHARACTERS + extra, unread = count + delta
      const opening = `${'甲'.repeat(count)}。`, tail = `${'乙'.repeat(unread)}。`
      const first = prepareTtsText(opening)
      const partial = opening + '乙'.repeat(Math.floor(unread * partialPercent / 100))
      const full = opening + tail
      const input = value => alreadyPrepared ? prepareTtsText(value) : value
      const random = () => (cueIndex + 0.5) / TTS_SMART_TRUNCATION_OUTROS.length
      const limiter = new TtsFirstSegmentLimiter()
      const scope = (value, final) => applyTtsLivePlaybackScope(input(value), 'smart', limiter, final, random, alreadyPrepared ? false : prepareTtsText)
      assert.equal(scope(partial, false), first)
      assert.equal(scope(full, false), first)
      const cue = alreadyPrepared ? prepareTtsText(TTS_SMART_TRUNCATION_OUTROS[cueIndex]) : TTS_SMART_TRUNCATION_OUTROS[cueIndex]
      const expected = first + (unread >= count ? cue : '')
      assert.equal(scope(full, true), expected)
      assert.equal(scope(full, true), expected)
    },
  ), { seed: 0x6867630, numRuns: 300 })
})
