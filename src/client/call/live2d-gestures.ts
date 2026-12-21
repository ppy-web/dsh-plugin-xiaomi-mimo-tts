import type { ActionId, Frame } from '@livliv-dev/player'

type Gesture = {
  action?: ActionId
  gaze: [number, number]
  turn: number
  pitch: number
  tilt: number
  lean: number
  brow: number
  squint?: number
}

// Angles are in degrees. Lean changes the scale slightly without altering the fitted camera.
const gestures = {
  leanIn:    { action: 'nod',   gaze: [.2, .1],    turn: 6,   pitch: 4,  tilt: -4, lean: .055, brow: .32 },
  laugh:     { action: 'hop',   gaze: [0, .15],    turn: 4,   pitch: 6,  tilt: 5,  lean: .02,  brow: .3,  squint: .55 },
  sparkle:   { action: 'tilt',  gaze: [0, .35],    turn: 3,   pitch: 7,  tilt: 2,  lean: .06,  brow: .6 },
  turnAway:  { action: 'shy',   gaze: [-.85, -.4], turn: -16, pitch: -5, tilt: 4,  lean: -.03, brow: .1 },
  peek:      {                  gaze: [.85, -.2],  turn: -10, pitch: -6, tilt: -9, lean: .03,  brow: .26 },
  startle:   { action: 'hop',   gaze: [0, 0],      turn: -5,  pitch: 10, tilt: 3,  lean: -.07, brow: .72 },
  blink:     {                  gaze: [.45, .15],  turn: 9,   pitch: 3,  tilt: 9,  lean: .025, brow: .22 },
  wink:      {                  gaze: [0, 0],      turn: 5,   pitch: 2,  tilt: 10, lean: .04,  brow: .35 },
  sigh:      {                  gaze: [0, -.7],    turn: 2,   pitch: -12, tilt: 3, lean: -.02, brow: -.2, squint: .95 },
  downcast:  {                  gaze: [-.35, -.85], turn: -7, pitch: -10, tilt: -6, lean: -.03, brow: .2, squint: .28 },
  huff:      { action: 'shake', gaze: [-.8, .25],  turn: -9,  pitch: 5,  tilt: 4,  lean: -.02, brow: -.3 },
  glare:     {                  gaze: [0, -.1],    turn: -6,  pitch: -5, tilt: 2,  lean: .055, brow: -.65, squint: .32 },
  ponder:    { action: 'tilt',  gaze: [.75, .7],   turn: 11,  pitch: 6,  tilt: 5,  lean: -.02, brow: .22, squint: .36 },
  proud:     {                  gaze: [-.4, .1],   turn: 12,  pitch: 10, tilt: -5, lean: .02,  brow: .42 },
  doze:      {                  gaze: [0, -.4],    turn: 3,   pitch: -9, tilt: 8,  lean: -.02, brow: -.16, squint: 1 },
} satisfies Record<string, Gesture>

export type GestureName = keyof typeof gestures
export type ModelExpression = { id: string; label?: string; labels?: Record<string, string> }

// Standard LivLiv IDs are portable. For model-specific IDs, use the author's labels
// only to choose a matching movement, never to decide which expressions are allowed.
const expressionGestures = new Map<string, readonly GestureName[]>([
  ['smile', ['leanIn', 'sparkle', 'blink']],
  ['laugh', ['laugh', 'sparkle']],
  ['shy', ['turnAway', 'peek']],
  ['surprised', ['startle', 'blink']],
  ['puffed', ['huff', 'glare']],
  ['angry', ['glare', 'huff']],
  ['sad', ['sigh', 'downcast']],
  ['tongue_out', ['wink', 'peek']],
  ['smirk', ['proud', 'wink']],
  ['starry_eyes', ['sparkle', 'leanIn']],
  ['raised_brow', ['ponder', 'peek']],
  ['无语', ['ponder', 'sigh']], ['speechless', ['ponder', 'sigh']],
  // A drawn wink already closes one eye. Closing the other would hide both eyes.
  ['眨眼', ['peek', 'leanIn']], ['wink', ['peek', 'leanIn']],
  ['委屈', ['downcast', 'sigh']], ['wronged', ['downcast', 'sigh']],
  ['得意', ['proud', 'wink']], ['smug', ['proud', 'wink']],
  ['困', ['doze', 'sigh']], ['sleepy', ['doze', 'sigh']],
  ['心动', ['sparkle', 'peek']], ['smitten', ['sparkle', 'peek']],
])
const neutralGestures: GestureName[] = ['leanIn', 'peek', 'blink', 'ponder', 'startle', 'turnAway']

export function tapGesture(expression: ModelExpression | undefined, index: number, round: number): GestureName {
  if (expression) {
    for (const key of [expression.id, ...Object.values(expression.labels ?? {}), expression.label]) {
      const choices = key && expressionGestures.get(key.trim().toLowerCase())
      if (choices) return choices[round % choices.length]
    }
  }
  return neutralGestures[(index + round) % neutralGestures.length]
}

export function gestureAction(name: GestureName): ActionId | undefined {
  const gesture: Gesture = gestures[name]
  return gesture.action
}

function ease(t: number): number {
  const x = Math.max(0, Math.min(1, t))
  return x * x * (3 - 2 * x)
}

function pulse(t: number, start: number, peak: number, release: number, end: number): number {
  return ease((t - start) / (peak - start)) * ease((end - t) / (end - release))
}

/** Layer a tap over the player's current pose. Eyes lead the head, shoulders follow,
 *  then the gaze returns first. Leave the mouth and vowel entirely to lip sync. */
export function applyTapGesture(frame: Frame, name: GestureName, t: number, side: number, strength = 1) {
  const pose: Gesture = gestures[name]
  const eyes = strength * pulse(t, 0, .075, .45, .73)
  const head = strength * pulse(t, .025, name === 'startle' ? .12 : .24, .5, .92)
  const body = strength * pulse(t, .07, .32, .56, 1)
  const blink = name === 'blink' ? pulse(t, .08, .12, .15, .22) + pulse(t, .28, .32, .35, .42) : 0
  const lids = (pose.squint ?? 0) * head + strength * blink
  const wink = name === 'wink' ? strength * pulse(t, .08, .17, .36, .52) : 0
  const beat = name === 'laugh' ? head * Math.sin(6 * Math.PI * t) : 0
  const breath = name === 'sigh' ? strength * pulse(t, 0, .16, .22, .65) : 0
  const brow = pose.brow * eyes
  frame.add({
    eyeBallX: (side * pose.gaze[0] - frame.params.eyeBallX) * eyes,
    eyeBallY: (pose.gaze[1] - frame.params.eyeBallY) * eyes,
    eyeLOpen: -lids - (side < 0 ? wink : 0),
    eyeROpen: -lids - (side > 0 ? wink : 0),
    browLY: brow + (name === 'ponder' ? .4 * head : 0),
    browRY: brow,
    angleX: side * pose.turn * head,
    angleY: pose.pitch * head + 3 * beat + 7 * breath,
    angleZ: side * pose.tilt * head,
    bodyX: side * pose.turn * .42 * body,
    bodyZ: side * pose.tilt * .45 * body,
    breath: .5 * breath,
  })
  frame.move.x += side * pose.turn * .0012 * body
  frame.move.y += .008 * beat + .012 * breath - .012 * body
  frame.move.s *= 1 + pose.lean * body * (frame.grounded ? .5 : 1)
}
