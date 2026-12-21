import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { doubaoVoiceMatchesModel } from '../../doubao-voices.js'
import { doubaoVoiceField, OPTIONAL_TTS_PROVIDERS, TTS_PROVIDER_SWITCH } from '../../types/providers.js'
import { DEFAULT_TTS_SETTINGS, isSupportedTtsApiKey } from '../../types/settings.js'
import type { TtsSettings } from '../../types/settings.js'
import { resolveTtsSettings } from '../../utils/settings.js'
import type { DraftChanges, SettingsValues, EditableSettingField } from './types.js'
import { inheritDefault, settingsValueEqual } from './scope.js'
export const EDITABLE_SETTING_FIELDS: readonly EditableSettingField[] = ['readAloudWaveRainbow', 'customizeReadAloudWave', 'readAloudWaveStyle', 'showInSidebar', 'showInHostSettings', 'showFeatureGuide', 'acceptExternalProviders', 'useExternalProvider', 'avoidHostReadAloud', 'directorModeEnabled', 'voiceSynthesisService', 'voiceRecognitionService', 'voiceCallEnabled', 'voiceCallKeepOnSwitch', 'voiceCallIncoming', 'voiceCallExternal', 'voiceCallSmartPause', 'voiceCallShowHoldButton', 'voiceCallBargeIn', 'voiceCallWaitForReply', 'voiceCallSensitivity', 'voiceCallPause', 'voiceCallRingtone', 'voiceCallAvatar', 'voiceCallModel', 'voiceCallRandomExpressions', 'voiceCallImmersive', 'voiceCallCompanion', 'qqbotEnabled', 'announcementSources', 'provider', 'doubaoModel', 'doubaoVoice', 'doubaoV3Voice', 'doubaoClonedVoice', 'doubaoInstruction', 'doubaoEnabled', 'fishEnabled', 'fishModel', 'fishVoice', 'breezeEnabled', 'breezeModel', 'breezeVoice', 'breezeInstruction', 'instruction', 'autoPlay', 'savingReplay', 'showReadingCaptions', 'showAudioResponse', 'showHoloCards', 'showAvatarStyle', 'audioResponseStyle', 'importantAnnouncementsFirst', 'voiceVolume', 'voiceRate', 'readScope', 'avatarStyle', 'model', 'localSpeechMode', 'localVoiceURI', 'localVoiceEngine', 'mossEnabled', 'mossBaseURL', 'mossVoice', 'mossVoiceName', 'voice', 'voiceDesignPrompt', 'voiceDesignCustomPrompt', 'soundEnabled', 'soundVolume', 'soundPack', 'taskSounds', 'clickSounds']
const PROVIDER_KEY_FIELDS = [['xiaomi', 'apiKey'], ['doubao', 'doubaoApiKey'], ['fish', 'fishApiKey'], ['breeze', 'breezeApiKey']] as const
type VoiceValidationError = 'voice-required' | 'voice-unavailable'
export type SaveSettingsErrorCode = VoiceValidationError | 'api-key-rejected' | 'host-rejected'
export class SaveSettingsError extends Error {
  constructor(readonly code: SaveSettingsErrorCode) { super(code); this.name = 'SaveSettingsError' }
}
export function validateSettingsDraft(draft: SettingsValues): VoiceValidationError | null {
  if (draft.provider !== 'doubao') return null
  const voice = draft[doubaoVoiceField(draft.doubaoModel)].trim()
  if (!voice) return 'voice-required'
  return doubaoVoiceMatchesModel(draft.doubaoModel, voice) ? null : 'voice-unavailable'
}
export async function saveSettingsDraft(scope: ConfigForm<TtsSettings>, draft: SettingsValues, changes: DraftChanges, keys: { xiaomi: string; doubao: string; fish?: string; breeze: string }, external = false, openApiToken = '', baselines?: Partial<Record<EditableSettingField, unknown>>): Promise<void> {
  const invalid = external ? null : validateSettingsDraft(draft); if (invalid) throw new SaveSettingsError(invalid)
  for (const [provider, field] of PROVIDER_KEY_FIELDS) {
    if (changes[field]?.kind === 'set' && (keys[provider] ?? '').trim() && !isSupportedTtsApiKey(keys[provider] ?? '', provider)) throw new SaveSettingsError('api-key-rejected')
  }
  const snapshot = scope.getSnapshot(); const acceptedValues = resolveTtsSettings(snapshot.value); const base = snapshot.base as TtsSettings | undefined
  if (baselines && EDITABLE_SETTING_FIELDS.some(field => field.startsWith('voiceCall') && changes[field] && Object.hasOwn(baselines, field)
    && !settingsValueEqual(baselines[field], acceptedValues[field]) && !settingsValueEqual(draft[field], acceptedValues[field]))) throw new SaveSettingsError('host-rejected')
  const switchFields = OPTIONAL_TTS_PROVIDERS.map(provider => TTS_PROVIDER_SWITCH[provider]); const switchesChanged = switchFields.some(field => changes[field] !== undefined)
  const selected = changes.provider?.kind === 'set' ? draft.provider : acceptedValues.provider
  const available = switchFields.filter(field => {
    const change = changes[field]; if (change?.kind === 'set') return draft[field]; if (change?.kind === 'clear') return base?.[field] ?? DEFAULT_TTS_SETTINGS[field]
    return acceptedValues[field]
  })
  if (changes.provider?.kind === 'set' && selected !== 'xiaomi' && !available.includes(TTS_PROVIDER_SWITCH[selected])) throw new SaveSettingsError('host-rejected')
  const overridden = (field: string) => snapshot.user !== null && typeof snapshot.user === 'object' && Object.hasOwn(snapshot.user, field)
  const ops: Parameters<ConfigForm<TtsSettings>['mutate']>[0][number][] = []
  const write = (field: EditableSettingField, value: SettingsValues[EditableSettingField]): void => {
    const change = changes[field]; if (!change) return; const accepted = snapshot.value?.[field] ?? acceptedValues[field]
    if (change.kind === 'set' && settingsValueEqual(accepted, value)) return; if (change.kind === 'clear' && !overridden(field)) return
    ops.push(change.kind === 'clear' ? { op: 'unset', path: [field] } : inheritDefault(base, { op: 'set', path: [field], value }))
  }
  for (const field of EDITABLE_SETTING_FIELDS) { if (field !== 'provider') write(field, draft[field]) }
  if (switchesChanged || changes.provider) {
    for (const field of switchFields) {
      const raw = snapshot.value?.[field] ?? DEFAULT_TTS_SETTINGS[field]
      if (!changes[field] && raw !== acceptedValues[field]) ops.push(inheritDefault(base, { op: 'set', path: [field], value: acceptedValues[field] }))
    }
  }
  for (const [provider, field] of PROVIDER_KEY_FIELDS) {
    if (changes[field]?.kind === 'set' && (keys[provider] ?? '').trim()) { ops.push({ op: 'set', path: [field], value: (keys[provider] ?? '').trim() }) }
  }
  if (changes.openApiToken?.kind === 'set' && openApiToken.trim()) { ops.push({ op: 'set', path: ['openApiToken'], value: openApiToken.trim() }) } else if (changes.openApiToken?.kind === 'clear') { ops.push({ op: 'set', path: ['openApiToken'], value: '' }) }
  write('provider', draft.provider)
  if (switchesChanged && !changes.provider && selected !== 'xiaomi' && !available.includes(TTS_PROVIDER_SWITCH[selected])) { ops.push(inheritDefault(base, { op: 'set', path: ['provider'], value: 'xiaomi' })) }
  if (ops.length && !await scope.mutate(ops, snapshot.revision)) throw new SaveSettingsError('host-rejected')
}
