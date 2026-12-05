import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadClientModule } from './helpers/client-modules.mjs'
import { resolveTtsSettings } from '../lib/shared.js'

const { ActivationGuide } = await loadClientModule('src/client/settings/activation-guide.tsx')
const { shouldOpenFeatureGuide } = await loadClientModule('src/client/settings/card.tsx')
const { saveSettingsDraft } = await loadClientModule('src/client/settings/save-settings.ts')
const { zh, en } = await loadClientModule('src/client/localization.ts')

function fixture(initial = {}) {
  let user = { ...initial }
  return {
    getSnapshot: () => ({ value: user, user }),
    subscribe: () => () => {},
    async mutate(ops) {
      for (const op of ops) {
        if (op.op === 'set') user[op.path[0]] = op.value
        else delete user[op.path[0]]
      }
      return true
    },
  }
}

test('feature guide defaults on and its preference saves and resets', async () => {
  const scope = fixture()
  const defaults = resolveTtsSettings(scope.getSnapshot().value)
  assert.equal(defaults.showFeatureGuide, true)
  await saveSettingsDraft(scope, { ...defaults, showFeatureGuide: false }, { showFeatureGuide: { kind: 'set' } }, { xiaomi: '', doubao: '', breeze: '' })
  assert.equal(resolveTtsSettings(scope.getSnapshot().value).showFeatureGuide, false)
  await saveSettingsDraft(scope, defaults, { showFeatureGuide: { kind: 'clear' } }, { xiaomi: '', doubao: '', breeze: '' })
  assert.equal(resolveTtsSettings(scope.getSnapshot().value).showFeatureGuide, true)
})

test('disabled preference suppresses automatic activation guide but still allows manual reopen', () => {
  const scope = fixture({ showFeatureGuide: false })
  const automatic = renderToStaticMarkup(createElement(ActivationGuide, { scope, t: key => key, packageName: 'dsh-xiaomi-tts', onDismiss() {}, onOpenDetails() {}, onOpenWorkbench() {} }))
  assert.equal(automatic, '')

  const reopened = renderToStaticMarkup(createElement(ActivationGuide, { scope, preview: true, t: key => key, packageName: 'dsh-xiaomi-tts', onDismiss() {}, onOpenDetails() {}, onOpenWorkbench() {} }))
  assert.match(reopened, /onboarding\.title/)
})

test('re-enabling the feature guide switch opens the guide only on false-to-true transitions', () => {
  assert.equal(shouldOpenFeatureGuide('showFeatureGuide', false, true), true)
  assert.equal(shouldOpenFeatureGuide('showFeatureGuide', true, false), false)
  assert.equal(shouldOpenFeatureGuide('showFeatureGuide', true, true), false)
  assert.equal(shouldOpenFeatureGuide('showFeatureGuide', false, false), false)
  assert.equal(shouldOpenFeatureGuide('showInHostSettings', false, true), false)
})

test('activation guide renders multi-paragraph diary notes and optional star postscript', () => {
  const scope = fixture({ showFeatureGuide: true })
  const copy = {
    'onboarding.title': 'Whale Note',
    'onboarding.summary': 'Lead line',
    'onboarding.details': 'Diary region',
    'onboarding.diary': 'First observation.\n\nSecond observation.',
    'onboarding.starNote': 'Please star!',
  }
  const t = key => copy[key] ?? key
  const html = renderToStaticMarkup(createElement(ActivationGuide, { scope, t, packageName: 'dsh-xiaomi-tts', onDismiss() {}, onOpenWorkbench() {} }))
  assert.match(html, /<p>First observation\.<\/p><p>Second observation\.<\/p>/)
  assert.match(html, /Please star!/)
  assert.match(html, />onboarding\.acknowledge<\/button>/)

  const withoutStar = renderToStaticMarkup(createElement(ActivationGuide, {
    scope,
    t: key => (key === 'onboarding.starNote' ? '   ' : t(key)),
    packageName: 'dsh-xiaomi-tts',
    onDismiss() {},
    onOpenWorkbench() {},
  }))
  assert.doesNotMatch(withoutStar, /xmimo-tts-activation-note-ps/)
})

test('shipped bilingual onboarding diary uses real paragraph breaks without literal backslash-n escapes', () => {
  for (const [label, copy] of [['zh', zh], ['en', en]]) {
    const diary = copy['onboarding.diary']
    assert.equal(diary.includes('\\n'), false, `${label} onboarding.diary must use real newlines, not literal \\n`)
    const html = renderToStaticMarkup(createElement(ActivationGuide, {
      scope: fixture({ showFeatureGuide: true }),
      t: key => copy[key] ?? key,
      packageName: 'dsh-xiaomi-tts',
      onDismiss() {},
      onOpenWorkbench() {},
    }))
    const body = html.match(/<div class="xmimo-tts-activation-note-body">([\s\S]*?)<\/div>/u)?.[1] ?? ''
    const paragraphs = body.match(/<p>/gu) ?? []
    assert.ok(paragraphs.length >= 2, `${label} onboarding.diary should render multiple paragraphs`)
  }
})
