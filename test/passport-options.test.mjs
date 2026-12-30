import assert from 'node:assert/strict'
import test from 'node:test'
import './support/host-fixtures.mjs'

test('Passport menus preserve the host defaults and clearly mark unavailable saved values', async () => {
  const { passportAsrOptions, passportPresetOptions } = await import('../src/client/settings/passport-options.ts')
  const { passportEn, passportZh } = await import('../src/client/settings/passport-copy.ts')
  for (const copy of [passportZh, passportEn]) {
    const t = key => copy[key]
    const presets = passportPresetOptions('missing', [{ id: 'writer', name: 'Writer' }, { id: 'old', unavailable: true }], t)
    assert.deepEqual(presets.map(({ id, disabled }) => [id, !!disabled]), [
      ['', false], ['missing', true], ['writer', false], ['old', true],
    ])
    assert.equal(presets[0].label, t('passport.hostDefault'))
    assert.equal(presets[1].label, 'missing — ' + t('passport.presetUnavailable'))
    assert.equal(presets[2].label, 'Writer · writer')
    assert.equal(presets[3].label, 'old — ' + t('passport.presetUnavailable'))
    assert.equal(passportPresetOptions('old', [{ id: 'old', unavailable: true }], t).length, 2)
    assert.deepEqual(passportPresetOptions('', undefined, t), [{ id: '', label: t('passport.hostDefault') }])

    const choices = [{ id: 'ready', name: 'A', configured: true }, { id: 'pending', name: 'B', configured: false }]
    const services = passportAsrOptions('removed', choices, t)
    assert.deepEqual(services, [
      { id: 'host', label: t('passport.asr.host') },
      { id: 'removed', label: 'removed · ' + t('passport.asrNotReady'), disabled: true },
      { id: 'ready', label: 'A · ' + t('passport.asrReady'), disabled: false },
      { id: 'pending', label: 'B · ' + t('passport.asrNotReady'), disabled: true },
    ])
    assert.deepEqual(passportAsrOptions('pending', choices, t).map(item => item.id), ['host', 'ready', 'pending'])
    assert.deepEqual(passportAsrOptions('host', undefined, t), services.slice(0, 1))
  }
})

test('pairing display preserves leading zeroes and excludes long credentials', async () => {
  const { pairingDigits } = await import('../src/types/passport.ts')
  assert.equal(pairingDigits('0082'), '0082')
  for (const value of [null, undefined, 1234, '123', '12345', '001x', 'a'.repeat(24), '1'.repeat(28)]) {
    assert.equal(pairingDigits(value), '')
  }
})
