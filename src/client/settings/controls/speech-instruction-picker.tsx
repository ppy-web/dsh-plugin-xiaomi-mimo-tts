import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ReactElement } from 'react'
import type { LocaleKey, Translate } from '../../localization.js'
import type { TtsProvider } from '../../../types/providers.js'
const XIAOMI_PRESETS = [ 'Natural', 'Gentle', 'Cheerful', 'Calm', 'Story', 'Storyteller', 'Argument', 'Whisper', 'Cute', 'Cantonese', 'Henan', 'Sichuan', 'Dongbei'] as const
const DOUBAO_PRESETS = [
  'Natural', 'Gentle', 'Cheerful', 'Calm', 'Story', 'Storyteller', 'Argument', 'Whisper', 'Shy', 'Weary', 'Tearful', 'Coy', 'Cute', 'Cantonese', 'Shanghai', 'Henan', 'Beijing', 'Tianjin', 'Sichuan', 'Shaanxi', 'Dongbei',
] as const
const BREEZE_PRESETS = [
  'Natural', 'WhisperFear', 'ExcitedSurprise', 'SarcasticDisbelief', 'NervousHumor', 'RestrainedGrief', 'CalmNarration', 'Storyteller', 'WarmCompanion', 'PlayfulTeasing', 'SeriousAnnouncement', 'EncouragingSupport', 'SleepyBedtime',
] as const
function speechInstructionPresets(provider: TtsProvider, t: Translate) {
  const presets = provider === 'xiaomi'
    ? XIAOMI_PRESETS.map(preset => ({ preset, prompt: preset === 'Natural' ? '' : t(`settings.mimoInstruction${preset}Prompt`) }))
    : provider === 'breeze'
      ? BREEZE_PRESETS.map(preset => ({ preset, prompt: preset === 'Natural' ? '' : t(`settings.breezeInstructionText${preset}`) }))
      : DOUBAO_PRESETS.map(preset => ({ preset, prompt: preset === 'Natural' ? '' : t(`settings.speechInstruction${preset}Prompt`) }))
  return presets.map(({ preset, prompt }) => ({
    preset, prompt, label: provider === 'breeze' && preset !== 'Natural' ? t(`settings.breezeInstructionLabel${preset}` as LocaleKey) : t(`settings.speechInstruction${preset}` as LocaleKey),
  }))
}
export function speechInstructionLabel(provider: TtsProvider, value: string, t: Translate): string {
  return speechInstructionPresets(provider, t).find(preset => preset.prompt === value.trim())?.label ?? t('settings.speechInstructionCustom')
}
export function speechInstructionHint(provider: TtsProvider | 'external', t: Translate): string {
  return t(provider === 'external' ? 'settings.externalOptionsHint' : provider === 'xiaomi' ? 'settings.mimoInstructionHint' : provider === 'breeze' ? 'settings.breezeInstructionHint' : 'settings.doubaoInstructionHint')
}
export function SpeechInstructionPicker({ provider, value, disabled, onChange, t, options }: { provider: TtsProvider | 'external'; value: string; disabled: boolean; onChange: (value: string) => void; t: Translate; options?: { id: string; name: string }[] | undefined }): ReactElement {
  const presets = provider === 'external' ? [{ preset: '', prompt: '', label: t('settings.speechInstructionNatural') }, ...(options ?? []).map(item => ({ preset: item.id, prompt: item.id, label: item.name }))] : speechInstructionPresets(provider, t)
  const hint = speechInstructionHint(provider, t)
  return <div className="xmimo-tts-instruction-editor">
    <textarea
      value={value}
      rows={3}
      disabled={disabled}
      readOnly={provider === 'external' && options !== undefined}
      aria-label={t('settings.speechInstruction')}
      placeholder={t('settings.speechInstructionPlaceholder')}
      onChange={event => onChange(event.target.value)}
    />
    <div className="xmimo-tts-instruction-presets" role="group" aria-label={t('settings.speechInstructionPresets')}>
      {presets.map(({ preset, prompt, label }) => <Tooltip key={preset} label={prompt || hint} side="top" openOnClick portal>
        <button type="button" className="xmimo-tts-instruction-tag" disabled={disabled}
          aria-pressed={value.trim() === prompt} onClick={() => onChange(prompt)}>{label}</button>
      </Tooltip>)}
    </div>
  </div>
}
