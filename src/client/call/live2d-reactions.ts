import type { OrbState } from '../conversation/voiceorbs/lib/orb-state.js'

export type Live2dEmotion = 'happy' | 'sad' | 'surprised' | 'shy' | 'angry'
type Action = 'nod' | 'tilt' | 'shake' | 'hop' | 'shy'
type Reaction = { expression: string | null; weight: number; action?: Action }

const emotions: Record<Live2dEmotion, string> = {
  happy: 'smile', sad: 'sad', surprised: 'surprised', shy: 'shy', angry: 'angry',
}

const taps: ReadonlyArray<Reaction> = [
  { expression: 'laugh', weight: .85, action: 'hop' },
  { expression: 'shy', weight: .8, action: 'shy' },
  { expression: 'surprised', weight: .75, action: 'tilt' },
  { expression: 'puffed', weight: .8, action: 'shake' },
  { expression: 'smile', weight: .7, action: 'nod' },
]

export function tapReaction(expressions: readonly { id: string }[], index: number): Reaction {
  const available = new Set(expressions.map(expression => expression.id))
  const supported = taps.filter(reaction => reaction.expression && available.has(reaction.expression))
  return supported[index % supported.length] ?? { expression: null, weight: 0, action: 'nod' }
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

export function transitionAction(previous: OrbState, state: OrbState): Action | undefined {
  if (previous === state) return undefined
  if (state === 'error') return 'shake'
  if (state === 'listening') return previous === 'speaking' ? 'nod' : 'tilt'
  if (state === 'speaking' && previous === 'thinking') return 'nod'
  return undefined
}
