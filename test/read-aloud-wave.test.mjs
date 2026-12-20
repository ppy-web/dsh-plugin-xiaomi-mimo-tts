import test from 'node:test'
import assert from 'node:assert/strict'
import { effectiveReadAloudWaveStyle, READ_ALOUD_WAVE_STYLES, resolveTtsSettings } from '../lib/shared.js'
import { Config, readConfig } from '../lib/index.js'

test('read-aloud waveform customization preserves the default and the selected style', () => {
  assert.deepEqual(READ_ALOUD_WAVE_STYLES, ['default', 'stagger', 'dots', 'wave'])
  const defaults = resolveTtsSettings(undefined)
  for (const key of ['customizeReadAloudWave', 'showHoloCards', 'showAvatarStyle']) {
    assert.equal(defaults[key], true)
    assert.equal(resolveTtsSettings({ [key]: false })[key], false)
  }
  assert.equal(defaults.showReadingCaptions, false)
  assert.equal(defaults.showAudioResponse, false)
  assert.equal(defaults.readAloudWaveRainbow, false)
  assert.equal(effectiveReadAloudWaveStyle(defaults), 'default')

  for (const style of READ_ALOUD_WAVE_STYLES) {
    const enabled = resolveTtsSettings({ customizeReadAloudWave: true, readAloudWaveStyle: style })
    assert.equal(effectiveReadAloudWaveStyle(enabled), style)
    const disabled = resolveTtsSettings({ ...enabled, customizeReadAloudWave: false })
    assert.equal(effectiveReadAloudWaveStyle(disabled), 'default')
    assert.equal(disabled.readAloudWaveStyle, style)
    assert.equal(effectiveReadAloudWaveStyle({ ...disabled, customizeReadAloudWave: true }), style)
  }
})

test('removed and invalid waveform settings fall back to the default animation', () => {
  for (const style of ['center', 'breathe', 'unknown']) {
    const settings = resolveTtsSettings({ customizeReadAloudWave: true, readAloudWaveStyle: style })
    assert.equal(settings.readAloudWaveStyle, 'default')
    assert.equal(effectiveReadAloudWaveStyle(settings), 'default')
  }
})

test('the host accepts previously saved removed styles and resolves them to default', () => {
  for (const style of ['center', 'breathe']) {
    const config = Config({ readAloudWaveStyle: style })
    assert.equal(config.readAloudWaveStyle.get(), style)
    assert.equal(readConfig(config).readAloudWaveStyle, 'default')
  }
})

test('rainbow colors are independent of waveform customization', () => {
  assert.equal(resolveTtsSettings(undefined).readAloudWaveRainbow, false)
  const settings = resolveTtsSettings({ customizeReadAloudWave: false, readAloudWaveStyle: 'dots', readAloudWaveRainbow: true })
  assert.equal(settings.readAloudWaveRainbow, true)
  assert.equal(settings.readAloudWaveStyle, 'dots')
  assert.equal(effectiveReadAloudWaveStyle(settings), 'default')
})
