import assert from 'node:assert/strict'
import test from 'node:test'
import { bustFitOffset, bustFitZoom } from '../src/client/call/live2d-framing.ts'

test('bust framing leaves models with a visible top at their original zoom', () => {
  assert.equal(bustFitZoom(-30, 906, 1.64), 1.64)
  assert.equal(bustFitZoom(0, 900, 1.64), 1.64)
  assert.equal(bustFitZoom(NaN, 900, 1.64), 1.64)
  assert.equal(bustFitZoom(500, 1000, 1.64), 1.64)
})

test('bust framing fits a tall head and retains the original lower edge', () => {
  const top = 182.5
  const bottom = 1119.1
  const originalZoom = 1.64
  const zoom = bustFitZoom(top, bottom, originalZoom)
  const span = (bottom - top) * originalZoom / zoom
  const fittedTop = -span * .035
  assert.ok(zoom < originalZoom)
  assert.ok(Math.abs(fittedTop + span - bottom) < .001)
  assert.ok(Math.abs(bustFitOffset(100, 1100) - .135) < 1e-9)
})
