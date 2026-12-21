import type { ActionId, Frame, Player } from '@livliv-dev/player'
import type { OrbState } from '../conversation/voiceorbs/lib/orb-state.js'
import { applyTapGesture, gestureAction, tapGesture, type GestureName, type ModelExpression } from './live2d-gestures.js'

export type Live2dEmotion = 'happy' | 'sad' | 'surprised' | 'shy' | 'angry'
type Reaction = { expression: string | null; weight: number }

const emotions: Record<Live2dEmotion, string> = {
  happy: 'smile', sad: 'sad', surprised: 'surprised', shy: 'shy', angry: 'angry',
}

export function tapReaction(expressions: readonly ModelExpression[], count: number) {
  const length = Math.max(1, expressions.length)
  const index = count % length
  const expression = expressions[index]
  return {
    expression: expression?.id ?? null,
    weight: expression ? 1 : 0,
    gesture: tapGesture(expression, index, Math.floor(count / length)),
  }
}

// A future conversation emotion source can supply this optional input without changing state or tap priority.
export function stateReaction(state: OrbState, emotion?: Live2dEmotion): Reaction {
  if (state === 'disabled') return { expression: null, weight: 0 }
  if (state === 'error') return { expression: 'sad', weight: .9 }
  if (emotion) return { expression: emotions[emotion], weight: .7 }
  if (state === 'listening') return { expression: 'smile', weight: .16 }
  if (state === 'thinking') return { expression: null, weight: 0 }
  return { expression: 'smile', weight: state === 'connecting' ? .2 : state === 'speaking' ? .24 : .32 }
}

export function transitionAction(previous: OrbState, state: OrbState): ActionId | undefined {
  if (previous === state) return undefined
  if (state === 'error') return 'shake'
  if (state === 'listening') return previous === 'speaking' ? 'nod' : 'tilt'
  if (state === 'speaking' && previous === 'thinking') return 'nod'
  return undefined
}

const TAP_MS = 1800
const TAP_FADE_MS = 180
const IDLE_EXPRESSION_MS = 2400
const MIN_IDLE_GAP_MS = 12000
const MAX_IDLE_GAP_MS = 24000
const ACTION_COOLDOWN_MS = 1800
type Tap = { gesture: GestureName; side: number; start: number }

interface ReactionContext {
  state: OrbState
  emotion: Live2dEmotion | undefined
  randomExpressions: boolean
  switching: boolean
  active: boolean
  reduced: boolean
}

/** One timer owns the idle gap, brief expression or tap. Replacing it prevents an
 *  older reaction from restoring the face in the middle of a newer one. */
export function createLive2dReactions(player: Player, initial: ReactionContext, random = Math.random) {
  const expressions = player.expressions
  let remaining: string[] = []
  let context = initial
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastExpression: string | null = null
  let lastAction = -Infinity
  let count = 0
  let tap: Tap | null = null
  let outgoing: Tap | null = null

  function show({ expression, weight }: Reaction) {
    if (!player.setExpression(expression, weight)) {
      expression = null
      player.setExpression(null)
    }
    if (!context.reduced) return
    // A paused player's resize has zero elapsed time, so it cannot ease into a new expression.
    const pose = player.getPose()
    pose.params = { ...player.params, smile: expression === 'smile' ? weight : 0 }
    if (context.state === 'disabled') Object.assign(pose.params, { eyeLOpen: 0, eyeROpen: 0, angleY: -11 })
    pose.move = { x: 0, y: 0, s: 1 }
    pose.expr = expression && expression !== 'smile' ? { [expression]: weight } : {}
    player.renderPose(pose)
  }

  function randomExpression() {
    // Start a fresh round if the final expression was just shown by a tap.
    if (!remaining.length || (remaining.length === 1 && remaining[0] === lastExpression)) {
      remaining = expressions.map(item => item.id)
    }
    const choices = remaining.length > 1 ? remaining.filter(id => id !== lastExpression) : remaining
    const expression = choices[Math.floor(random() * choices.length)]
    remaining.splice(remaining.indexOf(expression), 1)
    lastExpression = expression
    show({ expression, weight: .88 })
    timer = setTimeout(restore, IDLE_EXPRESSION_MS)
  }

  function restore() {
    clearTimeout(timer)
    timer = undefined
    tap = null
    outgoing = null
    const { state, emotion, active, switching, reduced, randomExpressions } = context
    player.setAway(state === 'disabled')
    if (state === 'error') player.lookAt(0, -.12)
    else if (state === 'listening') player.lookAt(0, .06)
    else if (state === 'thinking') player.lookAt(.35, .28)
    else player.lookAt(null)
    show(stateReaction(state, emotion))
    if (randomExpressions && state === 'idle' && !emotion && active && !switching && !reduced && expressions.length) {
      timer = setTimeout(randomExpression, MIN_IDLE_GAP_MS + random() * (MAX_IDLE_GAP_MS - MIN_IDLE_GAP_MS))
    }
  }

  restore()
  return {
    update(changes: Partial<ReactionContext>) {
      const previous = context
      context = { ...context, ...changes }
      const { state, active, switching, reduced } = context
      if (tap && previous.state === state && active && !switching && reduced === previous.reduced) return
      restore()
      const action = transitionAction(previous.state, state)
      const now = performance.now()
      if (action && active && !switching && !reduced && (state === 'error' || now - lastAction >= ACTION_COOLDOWN_MS)) {
        player.act(action)
        lastAction = now
      }
    },
    tap(direction = 0) {
      const { state, active, switching, reduced } = context
      if (!active || switching || state === 'disabled' || state === 'error' || state === 'connecting') return
      clearTimeout(timer)
      const reaction = tapReaction(expressions, count++)
      lastExpression = reaction.expression
      show(reaction)
      const action = gestureAction(reaction.gesture)
      const start = performance.now()
      // Native actions cannot be cancelled. Keep them from stacking on rapid taps.
      if (action && !reduced && start - lastAction >= ACTION_COOLDOWN_MS) {
        player.act(action, .65)
        lastAction = start
      }
      outgoing = tap
      tap = { gesture: reaction.gesture, side: direction || (count % 2 ? 1 : -1), start }
      timer = setTimeout(restore, TAP_MS)
    },
    updateFrame(frame: Frame) {
      if (!tap || context.reduced) return
      const now = performance.now()
      const elapsed = now - tap.start
      if (elapsed >= TAP_FADE_MS) outgoing = null
      if (outgoing) applyTapGesture(frame, outgoing.gesture, (now - outgoing.start) / TAP_MS, outgoing.side, 1 - elapsed / TAP_FADE_MS)
      applyTapGesture(frame, tap.gesture, elapsed / TAP_MS, tap.side)
    },
    dispose() {
      clearTimeout(timer)
      tap = null
      outgoing = null
    },
  }
}
