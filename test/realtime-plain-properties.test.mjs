import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { resolveTtsSettings } from '../lib/shared.js'
import { loadClientModule } from './helpers/client-modules.mjs'

const { LiveSpeechController } = await loadClientModule('src/client/playback/live-speech-controller.ts')
const { RealtimeSpeechSession } = await loadClientModule('src/client/playback/realtime-speech-session.ts')
const { engineStateStore } = await loadClientModule('src/client/engine-state.ts')
const { stableSpeechMarkdown } = await loadClientModule('src/text/normalize.ts')

class TraceLive extends LiveSpeechController {
  records = []
  activateSession() {}
  cancelSession() {}
  interrupt() {}
  setFallbackHandler() {}
  isDuplex() { return false }
  observe(_session, _turn, _step, text, prepared) { this.records.push({ text, prepared }) }
  prime(_session, _turn, _step, text, prepared) { this.records.push({ text, prepared, prime: true }) }
}

function makeSession(provider = 'xiaomi', mode = 'disabled') {
  const live = new TraceLive(), local = { records: [], activateSession() {}, cancelSession() {}, setFallbackHandler() {},
    observe(_session, _turn, _step, text, prepared) { this.records.push({ text, prepared }) },
    prime(_session, _turn, _step, text, prepared) { this.records.push({ text, prepared, prime: true }) } }
  live.configure(resolveTtsSettings({ provider, breezeEnabled: true, doubaoEnabled: true, fishEnabled: true }))
  const speech = new RealtimeSpeechSession(live, local)
  speech.configure({ localSpeechMode: mode, apiKeySupported: true, readScope: 'full' })
  speech.activate('session')
  return { speech, live, local }
}

test('generated streaming appends, rewrites and truncations forward exactly the prepared speech', () => {
  const atom = fc.constantFrom('甲', '乙', '。', '，', '!', ' ', 'a', '1', '\n', '[', ']', '(', ')', '$', '😀', '`')
  const operation = fc.oneof(
    fc.tuple(fc.constant('append'), atom),
    fc.tuple(fc.constant('replace'), fc.array(atom, { maxLength: 15 }).map(parts => parts.join(''))),
    fc.tuple(fc.constant('truncate'), fc.nat(30)),
  )
  fc.assert(fc.property(fc.constantFrom('xiaomi', 'doubao', 'fish', 'breeze'), fc.array(operation, { minLength: 1, maxLength: 80 }), (provider, operations) => {
    const { speech, live } = makeSession(provider)
    let markdown = '', forwarded = ''
    for (const [kind, value] of operations) {
      markdown = kind === 'append' ? markdown + value : kind === 'replace' ? value : markdown.slice(0, value)
      const expected = live.prepareText(stableSpeechMarkdown(markdown))
      const before = live.records.length
      speech.observe('session', 1, 0, markdown)
      if (expected !== forwarded) {
        assert.equal(live.records.length, before + 1)
        assert.deepEqual(live.records.at(-1), { text: expected, prepared: true })
        forwarded = expected
      } else assert.equal(live.records.length, before)
    }
    speech.cancel()
  }), { seed: 0x1a627, numRuns: 150 })
})

test('interleaved steps, primes and edits retain independent speech on both backends', () => {
  const atom = fc.constantFrom('甲', '乙', '。', '，', '!', ' ', 'a', '1', '😀')
  const event = fc.record({ step: fc.integer({ min: 0, max: 2 }), append: fc.boolean(), prime: fc.boolean(),
    text: fc.array(atom, { maxLength: 7 }).map(parts => parts.join('')) })
  fc.assert(fc.property(fc.constantFrom('disabled', 'local-first'), fc.array(event, { minLength: 1, maxLength: 70 }), (mode, events) => {
    const { speech, live, local } = makeSession('xiaomi', mode)
    const records = mode === 'disabled' ? live.records : local.records
    const other = mode === 'disabled' ? local.records : live.records
    const steps = new Map()
    for (const event of events) {
      const state = steps.get(event.step) ?? { markdown: '', forwarded: '' }
      state.markdown = event.append ? state.markdown + event.text : event.text
      const expected = live.prepareText(stableSpeechMarkdown(state.markdown))
      const before = records.length
      speech.observe('session', 1, event.step, state.markdown, event.prime)
      if (event.prime) {
        assert.deepEqual(records.slice(before), [{ text: expected, prepared: true, prime: true }, { text: expected, prepared: true }])
        state.forwarded = expected
      } else if (state.forwarded !== expected) {
        assert.deepEqual(records.slice(before), [{ text: expected, prepared: true }])
        state.forwarded = expected
      } else assert.equal(records.length, before)
      assert.equal(other.length, 0)
      steps.set(event.step, state)
    }
    speech.cancel()
  }), { seed: 0xc342, numRuns: 160 })
})

test('switching to an external engine keeps its declared punctuation tag during incremental speech', () => {
  const builtin = { provider: 'xiaomi', name: 'builtin', ready: true, formats: ['wav'], maxTextLength: 12000, streaming: true, revision: 1 }
  const mark = fc.constantFrom('，', '。', '！', '？', '；', '：', '、', ',', '.', '!', '?', ';', ':')
  fc.assert(fc.property(mark, fc.constantFrom('甲', '乙', '丙'), fc.constantFrom('丁', '戊', '己'), (tag, first, second) => {
    const external = { provider: 'external:test', name: 'external', ready: true, formats: ['wav'], maxTextLength: 12000, streaming: true, revision: 2,
      selection: { model: 'model', voice: 'voice' }, models: [{ id: 'model', name: 'Model', voices: [], audioTags: [{ value: tag, name: 'pause' }] }] }
    engineStateStore.accept(builtin)
    const { speech, live } = makeSession()
    try {
      speech.observe('session', 1, 0, first)
      engineStateStore.accept(external)
      speech.observe('session', 1, 0, `${first}${tag}${second}`)
      assert.equal(live.records.at(-1).text, `${first}${tag}${second}`)
    } finally { speech.cancel(); engineStateStore.accept(builtin) }
  }), { seed: 0x6125, numRuns: 100 })
})
