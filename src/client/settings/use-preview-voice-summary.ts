import { doubaoVoicePresets } from '../../doubao-voices.js'
import { useMemo } from 'react'
import { doubaoVoiceField, TTS_VOICE_DESIGN_PRESETS, fishVoiceLabel, breezeVoiceLabel } from '../shared.js'
import type { Translate } from '../localization.js'
import type { PreviewVoiceSummary } from './preview-module.js'
import { speechInstructionLabel } from './controls/speech-instruction-picker.js'
import { formatVoiceRate } from './voice-reading-options.js'
import type { useSettingsDraft } from './use-settings-draft.js'

export function usePreviewVoiceSummary(settings: ReturnType<typeof useSettingsDraft>, t: Translate): PreviewVoiceSummary {
  const { draft, external, externalDraft } = settings
  const { provider, voiceRate, model, localVoiceEngine, mossEnabled } = draft
  const doubaoClone = draft.doubaoModel === 'seed-icl-2.0'
  return useMemo<PreviewVoiceSummary>(() => {
    const rateLabel = formatVoiceRate(voiceRate)
    if (external && draft.localSpeechMode !== 'local-first') {
      const selectedModelId = externalDraft.value?.model ?? external.selection?.model
      const selectedVoiceId = externalDraft.value?.voice ?? external.selection?.voice
      const activeModel = external.models?.find(item => item.id === selectedModelId)
      const voiceLabel = activeModel?.voices.find(item => item.id === selectedVoiceId)?.name ?? selectedVoiceId ?? external.voiceName ?? external.name
      const activeInstruction = externalDraft.value?.speechInstruction ?? external.selection?.speechInstruction ?? ''
      const instructionLabel = activeModel?.speechInstruction && activeInstruction.trim()
        ? activeModel.instructions?.find(item => item.id === activeInstruction)?.name ?? t('settings.speechInstructionCustom') : null
      return {
        voiceLabel, providerLabel: external.name, avatar: selectedVoiceId ? { provider: external.provider, id: selectedVoiceId, model: selectedModelId } : undefined, instructionLabel, instructionTitle: activeInstruction.trim() || undefined, rateLabel,
      }
    }
    if (draft.localSpeechMode === 'local-first') {
      if (mossEnabled && localVoiceEngine === 'moss') {
        return { voiceLabel: draft.mossVoiceName || draft.mossVoice || t('settings.mossVoice'), providerLabel: t('settings.localVoiceEngineMoss'), avatar: draft.mossVoice ? { provider: 'moss', id: draft.mossVoice } : undefined, rateLabel }
      }
      return { voiceLabel: draft.localVoiceURI || t('settings.localVoice'), providerLabel: t('settings.localVoiceEngineBrowser'), avatar: draft.localVoiceURI ? { provider: 'browser', id: draft.localVoiceURI } : undefined, rateLabel }
    }
    const providerLabel = t(provider === 'doubao' ? 'settings.providerDoubao' : provider === 'fish' ? 'settings.providerFish' : provider === 'breeze' ? 'settings.providerBreeze' : 'settings.providerXiaomi')
    const voiceDesignPreset = TTS_VOICE_DESIGN_PRESETS.find(item => item.prompt === draft.voiceDesignPrompt)
    const doubaoVoice = draft[doubaoVoiceField(draft.doubaoModel)]
    const voiceLabel = provider === 'doubao'
      ? (doubaoVoicePresets(draft.doubaoModel).find(item => item.value === doubaoVoice)?.name ?? (doubaoVoice || t('settings.doubaoVoiceId')))
      : provider === 'fish' ? (draft.fishVoice.trim() ? fishVoiceLabel(draft.fishVoice) : t('settings.fishDefaultVoice'))
        : provider === 'breeze' ? breezeVoiceLabel(draft.breezeVoice) : model === 'mimo-v2.5-tts-voicedesign' ? voiceDesignPreset?.label ?? t('settings.customVoiceOption') : draft.voice
    const avatarId = provider === 'doubao' ? doubaoVoice
      : provider === 'fish' ? draft.fishVoice : provider === 'breeze' ? draft.breezeVoice
        : model === 'mimo-v2.5-tts-voicedesign' ? (voiceDesignPreset?.label ?? draft.voiceDesignPrompt) : draft.voice
    const supportsInstruction = (provider !== 'doubao' || !doubaoClone) && provider !== 'fish'
    const activeInstruction = provider === 'breeze' ? draft.breezeInstruction : provider === 'doubao' ? draft.doubaoInstruction : draft.instruction
    return {
      voiceLabel, providerLabel, rateLabel,
      avatar: avatarId.trim() ? { provider, id: avatarId, model: provider === 'xiaomi' ? model : provider === 'doubao' ? draft.doubaoModel : provider === 'fish' ? draft.fishModel : draft.breezeModel } : undefined,
      instructionLabel: supportsInstruction ? speechInstructionLabel(provider, activeInstruction, t) : null,
      instructionTitle: supportsInstruction && activeInstruction.trim() ? activeInstruction.trim() : undefined,
    }
  }, [doubaoClone, draft, external, externalDraft.value, localVoiceEngine, model, mossEnabled, provider, t, voiceRate])
}
