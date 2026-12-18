import type { ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import { ttsSelectionKey } from '../../types/providers.js'
import type { TtsSettings } from '../../types/settings.js'
import { resolvedSettingsSnapshot } from './scope.js'
export function selectConversationSettings(snapshot: ConfigFormSnapshot<TtsSettings>) {
  const settings = resolvedSettingsSnapshot(snapshot); const { readScope, savingReplay, localSpeechMode, localVoiceEngine, localVoiceURI, mossBaseURL, mossVoice } = settings
  const ready = snapshot.status === 'ready'
  return { ready, autoPlay: ready && settings.autoPlay, savingReplay, selection: ttsSelectionKey(settings), readScope, localSpeechMode, localVoiceEngine, localVoiceURI, mossBaseURL, mossVoice }
}
export function selectReadAloudWaveSettings(snapshot: ConfigFormSnapshot<TtsSettings>) {
  const settings = resolvedSettingsSnapshot(snapshot)
  return { customizeReadAloudWave: settings.customizeReadAloudWave, readAloudWaveStyle: settings.readAloudWaveStyle, readAloudWaveRainbow: settings.readAloudWaveRainbow }
}
