import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import ts from 'typescript'
import { clientModuleUrl, loadClientModule } from '../../test/helpers/client-modules.mjs'

const transpile = source => ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const dataUrl = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
const show = path => execFileSync('git', ['show', `main:${path}`], { encoding: 'utf8' })
const mainMarkup = dataUrl(transpile(show('src/text/markup.ts')))
let mainNormalization = show('src/text/normalize.ts')
for (const [specifier, path] of [
  ['./fenced-code.js', 'src/text/fenced-code.ts'],
  ['./xiaomi-audio-tags.js', 'src/text/xiaomi-audio-tags.ts'],
]) mainNormalization = mainNormalization.replace(`'${specifier}'`, JSON.stringify(await clientModuleUrl(path)))
mainNormalization = mainNormalization.replace("'./markup.js'", JSON.stringify(mainMarkup))
const normalizationUrl = dataUrl(transpile(mainNormalization))
const baselineText = await import(normalizationUrl)
const { isKnownXiaomiAudioTag } = await loadClientModule('src/text/xiaomi-audio-tags.ts')
const shim = dataUrl(`export { TtsFirstSegmentLimiter, countTtsSpeechCharacters, stripXiaomiAudioTags, stripBreezeAudioTags } from ${JSON.stringify(await clientModuleUrl('src/client/shared.ts'))};\nexport { stableSpeechMarkdown } from ${JSON.stringify(normalizationUrl)};`)
let oldSession = show('src/client/playback/realtime-speech-session.ts')
for (const [specifier, url] of [
  ['../shared.js', shim],
  ['../../text/scope-light.js', await clientModuleUrl('src/text/scope-light.ts')],
  ['../engine-state.js', await clientModuleUrl('src/client/engine-state.ts')],
]) oldSession = oldSession.replace(`'${specifier}'`, JSON.stringify(url))
const { RealtimeSpeechSession: BaselineSession } = await import(dataUrl(transpile(oldSession)))
const { RealtimeSpeechSession: CurrentSession } = await loadClientModule('src/client/playback/realtime-speech-session.ts')
const { LiveSpeechController } = await loadClientModule('src/client/playback/live-speech-controller.ts')

class TraceLive extends LiveSpeechController {
  records = []
  constructor(baseline) { super(); this.baseline = baseline }
  activateSession() {}
  cancelSession() {}
  setFallbackHandler() {}
  isDuplex() { return false }
  prepareText(value, cache) {
    return this.baseline ? baselineText.prepareXiaomiTtsText(value, isKnownXiaomiAudioTag) : super.prepareText(value, cache)
  }
  observe(_session, _turn, _step, text) { this.records.push(text) }
}

function createSession(baseline) {
  const live = new TraceLive(baseline)
  const local = { activateSession() {}, cancelSession() {}, setFallbackHandler() {} }
  const speech = new (baseline ? BaselineSession : CurrentSession)(live, local)
  speech.configure({ localSpeechMode: 'disabled', apiKeySupported: true, readScope: 'full' })
  speech.activate('session')
  return { speech, live }
}

for (const [description, text, step] of [
  ['plain Chinese reply', '今天阳光很好，心情也很不错。'.repeat(500).slice(0, 5000), 5],
  ['mixed tagged reply', '今天[轻笑]很好。'.repeat(100).slice(0, 1000), 5],
]) {
  const prefixes = []
  for (let end = step; end <= text.length; end += step) prefixes.push(text.slice(0, end))
  const verify = [createSession(true), createSession(false)]
  for (const prefix of prefixes) for (const state of verify) state.speech.observe('session', 1, 0, prefix)
  assert.deepEqual(verify[1].live.records, verify[0].live.records)
  const times = { baseline: [], current: [] }
  for (let iteration = 0; iteration < 4; iteration += 1) {
    for (const version of iteration % 2 === 0 ? ['baseline', 'current'] : ['current', 'baseline']) {
      const state = createSession(version === 'baseline')
      const start = performance.now()
      for (const prefix of prefixes) state.speech.observe('session', 1, 0, prefix)
      if (iteration > 0) times[version].push(performance.now() - start)
      assert.deepEqual(state.live.records, verify[0].live.records)
    }
  }
  for (const values of Object.values(times)) values.sort((a, b) => a - b)
  const before = times.baseline[1], after = times.current[1]
  process.stdout.write(`${description}, ${text.length} UTF-16 units / ${prefixes.length} updates: main ${before.toFixed(2)} ms, current ${after.toFixed(2)} ms, ${(before / after).toFixed(2)}x (mock playback)\n`)
}
