import { useMemo, useSyncExternalStore } from 'react'
import type { StudioRole } from '../../shared.js'
import { readVoiceIdLibrary, subscribeVoiceIds, voiceIdRevision } from '../settings/voice-id-history.js'
import {
  buildBreezeCustomVoiceChoices,
  buildBreezePresetChoices,
  buildDoubaoClonedVoiceChoices,
  buildDoubaoStandardCustomVoiceChoices,
  buildDoubaoStandardPresetChoices,
  buildFishCustomVoiceChoices,
  buildFishPresetChoices,
  buildXiaomiVoiceDesignChoices,
  type StudioRoleSettingsSlice, type StudioVoiceIdLibrary,
} from './studio-voice-options.js'

export function useStudioVoices(settings: StudioRoleSettingsSlice, roles: readonly StudioRole[], doubaoModel: string) {
  const voiceIdRev = useSyncExternalStore(subscribeVoiceIds, voiceIdRevision, () => 0)
  const voiceIdLibrary = useMemo<StudioVoiceIdLibrary>(readVoiceIdLibrary, [voiceIdRev])
  const voiceDesignChoices = useMemo(() => buildXiaomiVoiceDesignChoices(), [])
  const doubaoClonedChoices = useMemo(() => buildDoubaoClonedVoiceChoices(voiceIdLibrary, settings, roles), [voiceIdLibrary, settings, roles])
  const doubaoStandardPresetChoices = useMemo(() => buildDoubaoStandardPresetChoices(voiceIdLibrary, doubaoModel), [voiceIdLibrary, doubaoModel])
  const doubaoStandardCustomChoices = useMemo(() => buildDoubaoStandardCustomVoiceChoices(voiceIdLibrary, settings, roles, doubaoModel), [voiceIdLibrary, settings, roles, doubaoModel])
  const breezePresetChoices = useMemo(() => buildBreezePresetChoices(voiceIdLibrary), [voiceIdLibrary])
  const breezeCustomChoices = useMemo(() => buildBreezeCustomVoiceChoices(voiceIdLibrary, settings, roles), [voiceIdLibrary, settings, roles])
  const fishPresetChoices = useMemo(() => buildFishPresetChoices(voiceIdLibrary), [voiceIdLibrary])
  const fishCustomChoices = useMemo(() => buildFishCustomVoiceChoices(voiceIdLibrary, settings, roles), [voiceIdLibrary, settings, roles])
  return {
    voiceIdLibrary, voiceDesignChoices, doubaoClonedChoices, doubaoStandardPresetChoices, doubaoStandardCustomChoices,
    breezePresetChoices, breezeCustomChoices, fishPresetChoices, fishCustomChoices,
  }
}
