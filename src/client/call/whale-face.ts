import type { OrbState } from '../conversation/voiceorbs/lib/orb-state.js'

export type WhaleFace = 'smile' | 'listen' | 'think' | 'talk' | 'blink' | 'error'

export const WHALE_FACES: readonly WhaleFace[] = ['smile', 'listen', 'think', 'talk', 'blink', 'error']

export type FaceTransitionKind = 'mouth' | 'blink' | 'state'

export function pickWhaleFace(state: OrbState, options: {
  mouthDrive: number
  previous: WhaleFace
  blinking: boolean
  joyful: boolean
}): WhaleFace {
  const { mouthDrive, previous, blinking, joyful } = options
  if (state === 'error') return 'error'
  if (state === 'disabled') return 'blink'
  if (joyful) return 'blink'
  if (state === 'speaking') {
    const openThreshold = previous === 'talk' ? .16 : .24
    if (mouthDrive >= openThreshold) return 'talk'
    return blinking ? 'blink' : 'smile'
  }
  if (blinking) return 'blink'
  if (state === 'listening') return 'listen'
  if (state === 'thinking') return 'think'
  return 'smile'
}

export function faceTransitionDuration(from: WhaleFace, to: WhaleFace): number {
  if (from === to) return 0
  if ((from === 'smile' && to === 'talk') || (from === 'talk' && to === 'smile')) return .045
  if (from === 'blink' || to === 'blink') return .075
  return .15
}
