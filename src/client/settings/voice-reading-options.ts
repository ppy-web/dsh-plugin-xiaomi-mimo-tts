import { BREEZE_VOICE_PRESETS, DOUBAO_VOICE_PRESETS, FISH_VOICE_PRESETS, TTS_VOICE_DESIGN_PRESETS, TTS_VOICE_PRESETS, ttsSelection } from '../shared.js'
import type { ResolvedTtsSettings, TtsReadScope } from '../shared.js'
import type { LocaleKey } from '../localization.js'
import type { VoiceIdHistoryKind } from './voice-id-history.js'
import type { ApiKeyStatus } from './api-key-state.js'
export function voiceReadingWarningKey(settings: ResolvedTtsSettings, apiKeyStatus: ApiKeyStatus): LocaleKey | null {
  if (!settings.enabled) return 'settings.voiceReadingWarningDisabled'; if (apiKeyStatus === 'missing') return 'settings.voiceReadingWarningApiKeyMissing'
  if (apiKeyStatus === 'unrecognized') return 'settings.voiceReadingWarningApiKeyInvalid'; if (apiKeyStatus === 'unavailable') return 'settings.voiceReadingWarningApiKeyUnavailable'
  if (settings.provider !== 'fish' && !ttsSelection(settings).voice.trim()) return 'settings.voiceReadingWarningVoiceRequired'; return null
}
export type VoiceReadingField = 'voice' | 'voiceDesignPrompt' | 'doubaoVoice' | 'doubaoClonedVoice' | 'fishVoice' | 'breezeVoice'
export interface VoiceReadingChoice { value: string; label: string; detail?: string; avatarId?: string }
type VoiceReadingWriteField = VoiceReadingField | 'voiceDesignCustomPrompt' | 'provider' | 'useExternalProvider' | 'enabled' | 'autoPlay' | 'savingReplay'
  | 'voiceCallEnabled' | 'readScope' | 'voiceVolume' | 'voiceRate' | 'soundEnabled' | 'taskSounds' | 'clickSounds'
export type VoiceReadingWriteOp = { op: 'set'; path: [VoiceReadingWriteField]; value: string | number | boolean }
export interface VoiceReadingVoiceSource { field: VoiceReadingField; value: string; choices: readonly VoiceReadingChoice[]; hintKey: LocaleKey }
const DOUBAO_CLONED_MODEL = 'seed-icl-2.0'
const XIAOMI_VOICE_DESIGN_MODEL = 'mimo-v2.5-tts-voicedesign'
export type VoiceIdLibrary = Partial<Record<VoiceIdHistoryKind, { history: readonly string[]; names: Record<string, string> }>>
function voiceChoices(presets: readonly VoiceReadingChoice[], current: string, library: VoiceIdLibrary, kind: VoiceIdHistoryKind): VoiceReadingChoice[] {
  const saved = library[kind]; const choices = new Map(presets.map(choice => [choice.value, choice]))
  for (const id of [current, ...saved?.history ?? []]) { if (id.trim() && !choices.has(id)) choices.set(id, { value: id, label: id }) }
  return [...choices.values()].map(choice => {
    const remark = saved?.names && Object.hasOwn(saved.names, choice.value) ? saved.names[choice.value]?.trim() : ''; return remark ? { value: choice.value, label: remark } : choice
  })
}
export function buildVoiceReadingVoiceSource(
  settings: Pick<ResolvedTtsSettings, 'provider' | 'model' | 'voice' | 'voiceDesignPrompt' | 'doubaoModel'
    | 'doubaoVoice' | 'doubaoClonedVoice' | 'fishVoice' | 'breezeVoice'>,
  clonedVoiceHistory: readonly string[] = [],
  library: VoiceIdLibrary = {},
): VoiceReadingVoiceSource {
  if (settings.provider === 'fish') return {
    field: 'fishVoice', value: settings.fishVoice,
    choices: [ ...voiceChoices(FISH_VOICE_PRESETS.map(voice => ({ value: voice.value, label: voice.name })), settings.fishVoice, library, 'fish')], hintKey: 'settings.voiceReadingHintFish',
  }
  if (settings.provider === 'breeze') return {
    field: 'breezeVoice', value: settings.breezeVoice,
    choices: voiceChoices(BREEZE_VOICE_PRESETS.map(voice => ({ value: voice.value, label: voice.name })), settings.breezeVoice, library, 'breeze'), hintKey: 'settings.voiceReadingHintBreeze',
  }
  if (settings.provider === 'doubao') {
    if (settings.doubaoModel === DOUBAO_CLONED_MODEL) {
      return {
        field: 'doubaoClonedVoice', value: settings.doubaoClonedVoice,
        choices: voiceChoices([], settings.doubaoClonedVoice, { cloned: { history: clonedVoiceHistory, names: {}, ...library.cloned } }, 'cloned'),
        hintKey: 'settings.voiceReadingHintDoubaoCloned',
      }
    }
    return {
      field: 'doubaoVoice', value: settings.doubaoVoice,
      choices: voiceChoices(DOUBAO_VOICE_PRESETS.map((voice) => ({ value: voice.value, label: voice.name, detail: voice.scene })), settings.doubaoVoice, library, 'standard'),
      hintKey: 'settings.voiceReadingHintDoubaoStandard',
    }
  }
  if (settings.model === XIAOMI_VOICE_DESIGN_MODEL) {
    return {
      field: 'voiceDesignPrompt', value: settings.voiceDesignPrompt,
      choices: TTS_VOICE_DESIGN_PRESETS.map((preset) => ({ value: preset.prompt, label: preset.label, detail: preset.summary, avatarId: preset.id })),
      hintKey: 'settings.voiceReadingHintVoiceDesign',
    }
  }
  return {
    field: 'voice', value: settings.voice, choices: TTS_VOICE_PRESETS.map((preset) => ({ value: preset.value, label: preset.value, detail: preset.summary })),
    hintKey: 'settings.voiceReadingHintXiaomi',
  }
}
export function voiceChoiceWriteOps(source: VoiceReadingVoiceSource, value: string): VoiceReadingWriteOp[] {
  const ops: VoiceReadingWriteOp[] = [{ op: 'set', path: [source.field], value }]
  if (source.field === 'voiceDesignPrompt') { ops.push({ op: 'set', path: ['voiceDesignCustomPrompt'], value }) } return ops
}
export function autoPlayWriteOps(next: boolean, current: ResolvedTtsSettings): VoiceReadingWriteOp[] {
  if (!next) { return [{ op: 'set', path: ['autoPlay'], value: false }] } const ops: VoiceReadingWriteOp[] = []
  if (!current.enabled) { ops.push({ op: 'set', path: ['enabled'], value: true }) } ops.push({ op: 'set', path: ['autoPlay'], value: true }); return ops
}
export function savingReplayWriteOps(next: boolean): VoiceReadingWriteOp[] { return [{ op: 'set', path: ['savingReplay'], value: next }] }
export function voiceCallWriteOps(next: boolean): VoiceReadingWriteOp[] { return [{ op: 'set', path: ['voiceCallEnabled'], value: next }] }
const READ_SCOPE_LABELS: Record<TtsReadScope, LocaleKey> = { smart: 'settings.readScopeSmart', full: 'settings.readScopeFull', concise: 'settings.readScopeConcise' }
const READ_SCOPE_HINTS: Record<TtsReadScope, LocaleKey> = { smart: 'settings.readScopeSmartHint', full: 'settings.readScopeFullHint', concise: 'settings.readScopeConciseHint' }
export function readScopeLabelKey(scope: TtsReadScope): LocaleKey { return READ_SCOPE_LABELS[scope] }
export function readScopeHintKey(scope: TtsReadScope): LocaleKey { return READ_SCOPE_HINTS[scope] }
export function readScopeWriteOps(scope: TtsReadScope): VoiceReadingWriteOp[] { return [{ op: 'set', path: ['readScope'], value: scope }] }
export const VOICE_RATE_RANGE = { min: 0.5, max: 2, step: 0.1, center: 1 } as const
export function formatVoiceVolume(volume: number): string { return `${Math.round(volume * 100)}%` }
export function formatVoiceRate(rate: number): string { return `${rate.toFixed(1)}×` }
export function volumeWriteOps(volume: number): VoiceReadingWriteOp[] { return [{ op: 'set', path: ['voiceVolume'], value: volume }] }
export function rateWriteOps(rate: number): VoiceReadingWriteOp[] { return [{ op: 'set', path: ['voiceRate'], value: rate }] }
export function soundWriteOps(next: boolean, current: ResolvedTtsSettings): VoiceReadingWriteOp[] {
  if (!next) { return [{ op: 'set', path: ['soundEnabled'], value: false }] } const ops: VoiceReadingWriteOp[] = [{ op: 'set', path: ['soundEnabled'], value: true }]
  if (!current.taskSounds && !current.clickSounds) { ops.push( { op: 'set', path: ['taskSounds'], value: true }, { op: 'set', path: ['clickSounds'], value: true }) } return ops
}
