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
    const openThreshold = previous === 'talk' ? .3 : .38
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
  if (from === 'blink' || to === 'blink') return .085
  if ((from === 'smile' && to === 'talk') || (from === 'talk' && to === 'smile')) return .115
  return .17
}

export function syntheticVoiceEnergy(time: number): number {
  const phrase = .5 + .5 * Math.sin(time * 1.55 + .4)
  const cadence = .5 + .5 * Math.sin(time * 4.6 + Math.sin(time * 1.9) * 1.2)
  const accent = .5 + .5 * Math.sin(time * 7.8 + .9)
  const gate = phrase < .18 ? .1 : 1
  return Math.min(1, gate * (.14 + .56 * cadence + .24 * accent))
}
