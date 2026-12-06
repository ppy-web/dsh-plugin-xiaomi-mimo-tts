import type { TtsEffectiveReadScope, TtsReadScope } from '../types/index.js'
import { prepareTtsText } from './normalize.js'
import { prepareConciseTtsText } from './concise.js'
import { TTS_SMART_TRUNCATION_OUTROS, appendTtsSmartTruncationOutro, applyBreezeNonConcisePlaybackScope, applyNonConciseReadScope, applyNonConciseTtsPlaybackScope, applyTtsLivePlaybackScope, resolveTtsReadScope } from './scope-light.js'
export { TTS_SMART_TRUNCATION_OUTROS, appendTtsSmartTruncationOutro, applyTtsLivePlaybackScope, resolveTtsReadScope }
export function applyTtsReadScope(value: string, scope: TtsEffectiveReadScope, _voiceRate = 1): string {
  if (scope === 'concise') return prepareConciseTtsText(value); return applyNonConciseReadScope(value, scope)
}
export function applyTtsPlaybackScope(value: string, scope: TtsReadScope, automatic: boolean, random: () => number = Math.random, prepare = prepareTtsText): string {
  if (scope === 'concise') return prepareConciseTtsText(value); return applyNonConciseTtsPlaybackScope(value, scope, automatic, random, prepare)
}
export function applyBreezeTtsPlaybackScope(value: string, scope: TtsReadScope, automatic: boolean, random: () => number = Math.random): string {
  if (scope === 'concise') return prepareConciseTtsText(value); return applyBreezeNonConcisePlaybackScope(value, scope, automatic, random)
}
