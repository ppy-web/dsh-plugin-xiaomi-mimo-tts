import assert from 'node:assert/strict'
import test from 'node:test'
import './support/host-fixtures.mjs'

test('call settings describe the resting microphone, draft editing, and host recognizer help', async () => {
  const { coreZh, coreEn } = await import('../src/client/core-localization.ts')
  assert.match(coreZh['call.recognizerHint'], /宿主.*语音输入/)
  assert.match(coreEn['call.recognizerHint'], /DSH voice input/)
  for (const key of ['call.rest', 'call.resting', 'call.wake', 'call.toDraft', 'call.toDraftFailed', 'call.editDraft', 'call.editDraftHint']) {
    assert.ok(typeof coreZh[key] === 'string' && coreZh[key] !== key, `expected zh translation for ${key}`)
    assert.ok(typeof coreEn[key] === 'string' && coreEn[key] !== key, `expected en translation for ${key}`)
  }
  assert.equal('call.savedHint' in coreZh, false)
  assert.equal('call.companionSavedHint' in coreZh, false)
})

test('opening call settings reaches the matching workbench even before it mounts', async () => {
  const { requestCallSettings, subscribeCallSettings } = await import('../src/client/settings/open-call-settings.ts')
  const scope = {}, other = {}
  const events = []
  requestCallSettings(scope)
  const unsubscribeOther = subscribeCallSettings(other, () => events.push('other'))
  const unsubscribe = subscribeCallSettings(scope, () => events.push('call'))
  assert.deepEqual(events, ['call'])
  requestCallSettings(scope)
  assert.deepEqual(events, ['call', 'call'])
  unsubscribe()
  requestCallSettings(scope)
  const unsubscribeAgain = subscribeCallSettings(scope, () => events.push('reopened'))
  assert.deepEqual(events, ['call', 'call', 'reopened'])
  unsubscribeAgain()
  unsubscribeOther()
})

test('call setting search finds moved controls and explains when calls must be enabled', async () => {
  const { searchSettings } = await import('../src/client/settings/settings-search.ts')
  const { coreZh, coreEn } = await import('../src/client/core-localization.ts')
  const context = { provider: 'xiaomi', voiceDesign: false, doubaoClone: false, voiceCallEnabled: true,
    soundEnabled: false, mossEnabled: false, mossSelected: false, maintenance: false }
  for (const [dictionary, query] of [[coreZh, '智能停顿'], [coreEn, 'smart pauses']]) {
    const translate = key => dictionary[key] ?? key
    const enabled = searchSettings(query, translate, context)
    assert.ok(enabled.groups.has('calls'))
    assert.ok(enabled.visible.has('voiceCallSmartPause'))
    const disabled = searchSettings(query, translate, { ...context, voiceCallEnabled: false })
    assert.ok(disabled.visible.has('voiceCallEnabled'))
    assert.equal(disabled.visible.has('voiceCallSmartPause'), false)
    assert.ok(disabled.unavailable.some(item => item.id === 'voiceCallSmartPause' && item.message === 'call.searchEnable'))
    assert.match(translate('call.searchEnable'), /导播台|Control Desk/)
  }
})
