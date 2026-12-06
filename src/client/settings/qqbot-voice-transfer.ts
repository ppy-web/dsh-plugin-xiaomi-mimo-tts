import type { QqbotVoice } from '../../types/index.js'
import { qqVoiceKey, type QqVoiceCandidate } from './qqbot-voice-catalog.js'
export function addQqVoices(value: readonly QqbotVoice[], choices: readonly QqVoiceCandidate[], createId: () => string): QqbotVoice[] {
  const keys = new Set(value.map(qqVoiceKey)); const next = [...value]
  for (const choice of choices) { const key = qqVoiceKey(choice); if (keys.has(key)) continue; keys.add(key); next.push({ ...choice, id: createId() }) } return next
}
export function removeQqVoices(value: readonly QqbotVoice[], choices: readonly QqbotVoice[]): QqbotVoice[] {
  const ids = new Set(choices.map(voice => voice.id)); return value.filter(voice => !ids.has(voice.id))
}
