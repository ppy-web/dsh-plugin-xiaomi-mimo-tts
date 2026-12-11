import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { QQBOT_SPEECH_LIMITS, type TtsSettings } from '../../types/settings.js'
import { isQqbotVoice, type QqbotVoice } from '../../types/qqbot-voice.js'
import { inheritDefault } from './scope.js'
export interface QqSpeechDraft { qqbotEnabled: boolean; qqbotMaxAutoCharacters: number; qqbotMaxDurationSeconds: number; qqbotVoices?: QqbotVoice[] }
export function validQqSpeechDraft(value: QqSpeechDraft): boolean {
  return typeof value.qqbotEnabled === 'boolean' && Number.isInteger(value.qqbotMaxAutoCharacters) && value.qqbotMaxAutoCharacters >= 0 && value.qqbotMaxAutoCharacters <= QQBOT_SPEECH_LIMITS.qqbotMaxAutoCharacters
    && Number.isInteger(value.qqbotMaxDurationSeconds) && value.qqbotMaxDurationSeconds >= 0 && value.qqbotMaxDurationSeconds <= QQBOT_SPEECH_LIMITS.qqbotMaxDurationSeconds
    && (value.qqbotVoices === undefined || Array.isArray(value.qqbotVoices) && value.qqbotVoices.every(isQqbotVoice)
      && new Set(value.qqbotVoices.map(voice => voice.id)).size === value.qqbotVoices.length)
}
export async function saveQqSpeechDraft(scope: ConfigForm<TtsSettings>, base: QqSpeechDraft, value: QqSpeechDraft, revision: number): Promise<void> {
  const snapshot = scope.getSnapshot()
  if (!validQqSpeechDraft(value) || snapshot.status !== 'ready' || !snapshot.writable || snapshot.revision !== revision) throw new Error('qqbot-settings-conflict')
  const ops = (Object.keys(value) as Array<keyof QqSpeechDraft>).filter(field => value[field] !== undefined && JSON.stringify(base[field]) !== JSON.stringify(value[field]))
    .map(field => { const next = value[field]!; return inheritDefault(snapshot.base, { op: 'set', path: [field], value: Array.isArray(next) ? next.map(voice => ({ ...voice })) : next }) })
  if (ops.length && !await scope.mutate(ops, revision)) throw new Error('qqbot-settings-save-failed')
}
