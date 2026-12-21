import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { defaultParams, modelFiles } from '@livliv-dev/player'
import './support/host-fixtures.mjs'

const { createLive2dReactions, stateReaction, tapReaction, transitionAction } = await import('../src/client/call/live2d-reactions.ts')
const { applyTapGesture } = await import('../src/client/call/live2d-gestures.ts')

function setup(t, { ids = ['smile', 'x_blush', 'shy'], random = () => 0, ...options } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const shown = []
  const actions = []
  const poses = []
  const player = {
    expressions: ids.map(id => ({ id })),
    setExpression(id, weight) {
      if (id && !ids.includes(id)) return false
      shown.push([id, weight])
      return true
    },
    setAway(value) { this.away = value },
    lookAt(x, y) { this.gaze = [x, y] },
    act(action) { actions.push(action) },
    params: defaultParams(),
    getPose: () => ({}),
    renderPose(pose) { poses.push(pose) },
  }
  const reactions = createLive2dReactions(player, {
    state: 'idle', active: true, switching: false, reduced: false, randomExpressions: true, ...options,
  }, random)
  t.after(() => reactions.dispose())
  return { reactions, shown, actions, poses, player, tick: ms => t.mock.timers.tick(ms) }
}

test('tapping reaches every Kujira expression, including author-defined IDs, in model order', async () => {
  const source = new Blob([await readFile(new URL('../assets/live2d/kujira.livliv', import.meta.url))])
  const files = await modelFiles(source)
  const model = JSON.parse(await files.get('model.json').text())
  const expressions = model.expressions.map(({ id, label }) => ({ id, labels: label, label: label.ja }))
  const taps = expressions.map((_, i) => tapReaction(expressions, i))
  assert.equal(taps.length, 13)
  assert.deepEqual(taps.map(tap => tap.expression), expressions.map(item => item.id))
  assert.equal(tapReaction(expressions, taps.length).expression, taps[0].expression)
  assert.ok(new Set(taps.map(tap => tap.gesture)).size >= 10)
  assert.equal(taps[expressions.findIndex(e => e.labels.zh === '困')].gesture, 'doze')
})

test('single, unknown and expressionless models still get varied tap gestures', () => {
  for (const expressions of [[], [{ id: 'smile' }], [{ id: 'x_unrelated' }]]) {
    const taps = [0, 1, 2].map(i => tapReaction(expressions, i))
    assert.ok(taps.every(tap => tap.expression === (expressions[0]?.id ?? null)))
    assert.equal(new Set(taps.map(tap => tap.gesture)).size, 3)
  }
})

test('automatic expressions wait between displays and visit the entire model without adjacent repeats', t => {
  const { tick, shown } = setup(t, { random: () => .5 })
  const played = []
  for (let i = 0; i < 6; i++) {
    tick(17999)
    assert.deepEqual(shown.at(-1), ['smile', .32])
    tick(1)
    assert.equal(shown.at(-1)[1], .88)
    played.push(shown.at(-1)[0])
    tick(2399)
    assert.equal(shown.at(-1)[1], .88)
    tick(1)
    assert.deepEqual(shown.at(-1), ['smile', .32])
  }
  for (const round of [played.slice(0, 3), played.slice(3)]) {
    assert.deepEqual(new Set(round), new Set(['smile', 'x_blush', 'shy']))
  }
  assert.ok(played.slice(1).every((id, i) => id !== played[i]))
})

test('a tap interrupts an idle expression and a second tap restarts the timeout independently of the switch', t => {
  const { reactions, tick, shown } = setup(t)
  tick(12000)
  assert.equal(shown.at(-1)[1], .88)
  tick(2000)
  reactions.tap()
  tick(1000)
  assert.deepEqual(shown.at(-1), ['smile', 1])
  reactions.tap()
  reactions.update({ randomExpressions: false })
  tick(1799)
  assert.deepEqual(shown.at(-1), ['x_blush', 1])
  tick(1)
  const restored = shown.length
  tick(60000)
  assert.equal(shown.length, restored)
  reactions.tap()
  assert.deepEqual(shown.at(-1), ['shy', 1])
  tick(1800)
  reactions.update({ randomExpressions: true })
  tick(12000)
  assert.notEqual(shown.at(-1)[0], 'shy')
  reactions.update({ randomExpressions: false })
  assert.deepEqual(shown.at(-1), ['smile', .32])
})

test('call activity, visibility, switching and reduced motion cancel idle playback and restart a full gap', t => {
  const { reactions, tick, shown } = setup(t)
  const idle = { state: 'idle', active: true, switching: false, reduced: false, emotion: undefined }
  for (const change of [
    ...['listening', 'thinking', 'speaking', 'connecting', 'disabled', 'error'].map(state => ({ state })),
    { active: false }, { switching: true }, { reduced: true }, { emotion: 'shy' },
  ]) {
    tick(12000)
    assert.equal(shown.at(-1)[1], .88)
    reactions.update(change)
    assert.notEqual(shown.at(-1)[1], .88)
    const count = shown.length
    tick(60000)
    assert.equal(shown.length, count)
    reactions.update(idle)
    tick(11999)
    assert.deepEqual(shown.at(-1), ['smile', .32])
    tick(1)
    assert.equal(shown.at(-1)[1], .88)
    tick(2400)
  }
  reactions.dispose()
  const count = shown.length
  tick(60000)
  assert.equal(shown.length, count)
})

test('a state change cancels a tap and prevents stale expressions from overwriting error and rest', t => {
  const { reactions, tick, shown, player } = setup(t, { ids: ['x_custom', 'sad'] })
  reactions.tap()
  reactions.update({ state: 'error' })
  reactions.tap()
  tick(30000)
  assert.deepEqual(shown.at(-1), ['sad', .9])
  assert.deepEqual(player.gaze, [0, -.12])
  reactions.update({ state: 'disabled' })
  reactions.tap()
  tick(30000)
  assert.equal(player.away, true)
  assert.equal(shown.at(-1)[0], null)
})

test('reduced motion shows a static tap, then restores a static face without idle playback', t => {
  const { reactions, tick, poses, actions } = setup(t, { ids: ['x_wave', 'smile'], reduced: true })
  reactions.tap()
  assert.deepEqual(poses.at(-1).expr, { x_wave: 1 })
  tick(1800)
  assert.deepEqual(poses.at(-1).expr, {})
  assert.equal(poses.at(-1).params.smile, .32)
  const count = poses.length
  tick(60000)
  assert.equal(poses.length, count)
  assert.deepEqual(actions, [])
})

test('a model without expressions never schedules a random face', t => {
  const { reactions, tick, shown, actions } = setup(t, { ids: [] })
  tick(60000)
  assert.equal(shown.length, 1)
  reactions.tap()
  assert.deepEqual(actions, ['nod'])
})

function sampleFrame(draw) {
  const params = { ...defaultParams(), mouthOpen: .5, vowel: -.3 }
  const move = { x: 0, y: 0, s: 1 }
  draw({ params, move, add(values) {
    for (const [key, value] of Object.entries(values)) params[key] += value
  } })
  assert.equal(params.mouthOpen, .5)
  assert.equal(params.vowel, -.3)
  return { params, move }
}

test('an authored wink keeps the other eye open regardless of which side was tapped', () => {
  for (const labels of [{ en: 'Wink' }, { zh: '眨眼' }]) {
    for (const side of [-1, 1]) {
      const { gesture } = tapReaction([{ id: 'x_custom', labels }], 0)
      const { params } = sampleFrame(frame => applyTapGesture(frame, gesture, .3, side))
      assert.equal(params.eyeLOpen, 1)
      assert.equal(params.eyeROpen, 1)
    }
  }
})

test('rapid taps ease out the previous motion without stacking native actions', t => {
  const { reactions, actions } = setup(t, { ids: ['smile', 'shy'] })
  let now = 0
  t.mock.method(performance, 'now', () => now)
  reactions.tap(1)
  now = 700
  const leaning = sampleFrame(reactions.updateFrame)
  assert.ok(leaning.move.s > 1)
  reactions.tap(1)
  assert.deepEqual(sampleFrame(reactions.updateFrame), leaning)
  now += 100
  const transition = sampleFrame(reactions.updateFrame)
  assert.ok(transition.move.s > 1 && transition.move.s < leaning.move.s)
  now += 500
  assert.ok(sampleFrame(reactions.updateFrame).move.s < 1)
  assert.deepEqual(actions, ['nod'])
})

test('tap movement follows the pointer, settles, and leaves speech parameters alone', () => {
  const sample = (name, time, direction) => sampleFrame(frame => applyTapGesture(frame, name, time, direction))
  const left = sample('leanIn', .4, -1)
  const right = sample('leanIn', .4, 1)
  assert.ok(left.params.eyeBallX < 0 && right.params.eyeBallX > 0)
  assert.ok(left.params.angleX < 0 && right.params.bodyX > 0)
  assert.ok(left.move.s > 1 && sample('startle', .4, 1).move.s < 1)
  assert.equal(sample('wink', .25, -1).params.eyeLOpen, 0)
  assert.deepEqual(sample('sigh', 0, 1), sample('sigh', 1, 1))
})

test('state and future emotion reactions preserve error and disabled priority', () => {
  assert.equal(stateReaction('speaking').expression, 'smile')
  assert.equal(stateReaction('thinking').expression, null)
  assert.equal(stateReaction('speaking', 'surprised').expression, 'surprised')
  assert.equal(stateReaction('error', 'happy').expression, 'sad')
  assert.equal(stateReaction('disabled', 'happy').expression, null)
})

test('state actions play only on meaningful transitions', () => {
  assert.equal(transitionAction('speaking', 'listening'), 'nod')
  assert.equal(transitionAction('thinking', 'speaking'), 'nod')
  assert.equal(transitionAction('idle', 'listening'), 'tilt')
  assert.equal(transitionAction('listening', 'error'), 'shake')
  assert.equal(transitionAction('listening', 'listening'), undefined)
})
