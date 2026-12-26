import type { ExternalSpeechSelection, SpeechEngineState } from '../../host-api.js'
import { ExternalSpeechFields } from './external-speech-fields.js'
import type { ReactElement } from 'react'
import { useCallback, useState } from 'react'
import { SegmentedControl } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { VoiceReadingSelect } from './voice-reading-select.js'
import { BREEZE_TTS_2_6_MODEL, BREEZE_TTS_MODEL, DOUBAO_V3_MODEL, doubaoVoiceField, TTS_LOCAL_SPEECH_MODES, FISH_TTS_MODELS, TTS_MODELS } from '../shared.js'
import type { Translate } from '../localization.js'
import { BuiltInVoicePicker } from './controls/built-in-voice-picker.js'
import type { CatalogPreview } from './controls/voice-catalog.js'
import { FieldInfo } from './controls/field-info.js'
import { LocalVoiceModule } from './local-voice-module.js'
import { DoubaoVoicePicker } from './controls/doubao-voice-picker.js'
import { FishVoicePicker } from './controls/fish-voice-picker.js'
import { BreezeVoicePicker } from './controls/breeze-voice-picker.js'
import { VoiceIdInput } from './controls/voice-id-input.js'
import { SpeechInstructionPicker, speechInstructionHint } from './controls/speech-instruction-picker.js'
import { VoiceDesignPresetPicker, CUSTOM_VOICE_DESIGN_OPTION, isPresetVoiceDesignPrompt } from './controls/voice-design-picker.js'
import { useSettingsSearch } from './settings-search-context.js'
import { SettingFieldHeading } from './field-heading.js'
import type { EditableSettingField, SettingField, SettingsValues } from './types.js'
export const DETAIL_FIELDS = [
  'provider', 'doubaoModel', 'doubaoVoice', 'doubaoV3Voice', 'doubaoClonedVoice', 'fishModel', 'fishVoice', 'breezeModel', 'breezeVoice', 'breezeInstruction', 'doubaoInstruction', 'instruction', 'model', 'localSpeechMode', 'localVoiceURI', 'localVoiceEngine', 'mossEnabled', 'mossBaseURL', 'mossVoice', 'mossVoiceName', 'voice', 'voiceDesignPrompt', 'voiceDesignCustomPrompt', 'voiceVolume', 'voiceRate', 'readScope', 'autoPlay',
] as const satisfies readonly EditableSettingField[]
export interface DetailsModuleProps {
  external?: SpeechEngineState | null | undefined; draft: Pick<SettingsValues, typeof DETAIL_FIELDS[number]>; externalSelection?: ExternalSpeechSelection | undefined
  onExternalSelectionChange?: ((selection: ExternalSpeechSelection) => void) | undefined; t: Translate; minimal: boolean; writable: boolean; overrides: readonly SettingField[]; resetField: (field: EditableSettingField) => void
  onChange: <K extends EditableSettingField>(field: K, value: SettingsValues[K]) => void; onVoiceVolumeChange: (value: number) => void; onVoiceVolumePreview: (value: number) => void; onVoiceVolumeCancel: () => void; onVoiceVolumeInteractionEnd: (value: number) => void; onVoiceRateChange: (value: number) => void; onVoiceRateInteractionEnd: (value: number) => void; onVoiceDesignPromptChange: (value: string) => void; onMossVoiceChange: (voiceId: string, voiceName: string) => void
}
export function ModelControl({ draft, external, t, writable, overrides, resetField, onChange, compact = false }: Pick<DetailsModuleProps, 'draft' | 'external' | 't' | 'writable' | 'overrides' | 'resetField' | 'onChange'> & { compact?: boolean }): ReactElement | null {
  const { provider, doubaoModel, fishModel, breezeModel, model, autoPlay } = draft
  const { hide } = useSettingsSearch()
  if (external || hide('model')) return null
  const modelField = provider === 'doubao' ? 'doubaoModel' : provider === 'fish' ? 'fishModel' : provider === 'breeze' ? 'breezeModel' : 'model'
  const fieldOverridden = overrides.includes(modelField)
  const hint = provider === 'breeze'
    ? breezeModel === BREEZE_TTS_2_6_MODEL ? 'settings.breezeV26Hint' : 'settings.breezeModelHint'
    : provider === 'doubao' && doubaoModel === DOUBAO_V3_MODEL
      ? 'settings.doubaoV3Hint'
      : autoPlay
        ? provider === 'doubao' ? 'settings.doubaoStreamingHint' : provider === 'fish' ? 'settings.fishStreamingHint' : model === 'mimo-v2.5-tts' ? 'settings.modelAutoPlayHintPreset' : 'settings.modelAutoPlayHintVoiceDesign'
        : null
  const control = provider === 'doubao'
    ? <SegmentedControl id={compact ? 'xmimo-tts-doubao-model-bar' : 'xmimo-tts-doubao-model'} value={doubaoModel} options={[{ value: 'seed-tts-2.0', label: t('settings.doubaoStandardModel') }, { value: 'seed-icl-2.0', label: t('settings.doubaoCloneModel') }, { value: DOUBAO_V3_MODEL, label: t('settings.doubaoV3Model') }]} label={t('settings.model')} disabled={!writable} onChange={next => onChange('doubaoModel', next)} className="xmimo-tts-settings-segmented xmimo-tts-doubao-models" />
    : provider === 'fish'
      ? <VoiceReadingSelect label={t('settings.model')} value={fishModel} disabled={!writable}
        align="start" buttonVariant="toolbar" className="xmimo-tts-model-selector"
        options={FISH_TTS_MODELS.map(id => ({ id, label: id.endsWith('-free') ? t('settings.fishFreeModel') + ' · ' + id : id }))}
        onSelect={next => onChange('fishModel', next as typeof fishModel)} />
      : provider === 'breeze'
        ? <SegmentedControl id={compact ? 'xmimo-tts-breeze-model-bar' : 'xmimo-tts-breeze-model'} value={breezeModel}
          options={[
            { value: BREEZE_TTS_MODEL, label: t('settings.breezeStandardModel') },
            { value: 'breeze-tts-2-multilingual', label: t('settings.breezeMultilingualModel') },
            { value: BREEZE_TTS_2_6_MODEL, label: t('settings.breezeV26Model') },
          ]}
          label={t('settings.model')} disabled={!writable} onChange={next => onChange('breezeModel', next)} className="xmimo-tts-settings-segmented xmimo-tts-breeze-models" />
        : <div className="xmimo-tts-settings-segmented-wrap" data-xmimo-select-option="true">
          <SegmentedControl id={compact ? 'xmimo-tts-model-bar' : 'xmimo-tts-model'} value={model} options={[{ value: TTS_MODELS[0], label: t('settings.presetModelShort') }, { value: TTS_MODELS[1], label: t('settings.voiceDesignModelShort') }]} label={t('settings.model')} disabled={!writable} onChange={next => onChange('model', next)} className="xmimo-tts-settings-segmented xmimo-tts-xiaomi-models" />
        </div>
  return <div className="xmimo-tts-model" data-compact={compact || undefined}>
    <SettingFieldHeading label={t(compact ? 'workbench.model' : 'settings.model')}
      suffix={hint ? <FieldInfo label={t('settings.model')} text={t(hint)} /> : undefined}
      overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')}
      overridden={fieldOverridden} resettable disabled={!writable} onReset={() => resetField(modelField)} />
    {control}
  </div>
}

export function InstructionModule({ draft, external, t, writable, overrides, resetField, onChange }: Pick<DetailsModuleProps, 'draft' | 'external' | 't' | 'writable' | 'overrides' | 'resetField' | 'onChange'>): ReactElement | null {
  const { provider, doubaoModel, breezeInstruction, instruction } = draft
  const { hide } = useSettingsSearch()
  const supportsInstruction = (provider !== 'doubao' || doubaoModel !== 'seed-icl-2.0') && provider !== 'fish'
  if (external || !supportsInstruction || hide('instruction')) return null
  const instructionField = provider === 'doubao' ? 'doubaoInstruction' : provider === 'breeze' ? 'breezeInstruction' : 'instruction'
  const activeInstruction = provider === 'breeze' ? breezeInstruction : provider === 'doubao' ? draft.doubaoInstruction : instruction
  return <section className="xmimo-work-panel xmimo-work-instruction xmimo-tts-speech-instruction">
    <SettingFieldHeading label={t('settings.speechInstruction')}
      suffix={<FieldInfo label={t('settings.speechInstructionInfo')} text={speechInstructionHint(provider, t) + ' ' + t('settings.speechInstructionLimitations')} />}
      overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')}
      overridden={overrides.includes(instructionField)} resettable disabled={!writable} onReset={() => resetField(instructionField)} />
    <SpeechInstructionPicker provider={provider} value={activeInstruction} disabled={!writable} onChange={next => onChange(instructionField, next)} t={t} />
  </section>
}

export function DetailsModule({ draft, external, externalSelection, onExternalSelectionChange, t, minimal, writable, overrides,
  resetField, onChange, onVoiceDesignPromptChange, preview, showModel = true, showInstruction = true }: DetailsModuleProps & {
    preview?: CatalogPreview | undefined; showModel?: boolean; showInstruction?: boolean
  }): ReactElement {
  const { provider, doubaoModel, doubaoClonedVoice, fishVoice, breezeVoice, breezeInstruction,
    instruction, model, voice, voiceDesignPrompt, voiceDesignCustomPrompt } = draft
  const { hide } = useSettingsSearch()
  const providerWritable = writable && !external
  const fieldOverridden = (field: SettingField) => overrides.includes(field)
  const instructionField = provider === 'doubao' ? 'doubaoInstruction' : provider === 'breeze' ? 'breezeInstruction' : 'instruction'
  const supportsInstruction = (provider !== 'doubao' || doubaoModel !== 'seed-icl-2.0') && provider !== 'fish'
  const activeInstruction = provider === 'breeze' ? breezeInstruction : provider === 'doubao' ? draft.doubaoInstruction : instruction
  const voiceField = doubaoVoiceField(doubaoModel)
  const isClone = provider === 'doubao' && doubaoModel === 'seed-icl-2.0'
  const isDesign = provider === 'xiaomi' && model === 'mimo-v2.5-tts-voicedesign'
  const heading = (label: string | ReactElement, field: EditableSettingField, disabled: boolean, suffix?: ReactElement) => <SettingFieldHeading
    label={label} suffix={suffix} overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')}
    overridden={fieldOverridden(field)} resettable disabled={disabled} onReset={() => resetField(field)}
  />
  const title = external ? t('workbench.selectVoice') : isClone ? t('settings.doubaoClonedVoiceLabel') : isDesign ? t('settings.voiceDesignModelShort') : t('workbench.selectVoice')
  return <section className="xmimo-work-panel xmimo-work-fields">
    <h2>{title}</h2>
    {external ? <ExternalSpeechFields engine={external} selection={externalSelection} writable={writable} t={t} onChange={onExternalSelectionChange ?? (() => {})} /> : <>
      {showModel && <ModelControl draft={draft} external={external} t={t} writable={providerWritable} overrides={overrides} resetField={resetField} onChange={onChange} />}
      {provider === 'fish' ? <div className="xmimo-tts-voice" hidden={hide('voice')}>
        {heading(t('workbench.voiceLabel'), 'fishVoice', !providerWritable, <small className="xmimo-tts-doubao-voice-hint"><a href="https://fish.audio/?aff=EYEI4TKZPE26I" target="_blank" rel="noopener noreferrer">{t('settings.fishVoiceLibrary')}</a></small>)}
        <FishVoicePicker preview={preview} value={fishVoice} disabled={!providerWritable} t={t} onChange={next => onChange('fishVoice', next)} />
      </div> : provider === 'breeze' ? <div className="xmimo-tts-voice" hidden={hide('voice')}>
        {heading(t('workbench.voiceLabel'), 'breezeVoice', !providerWritable)}
        <BreezeVoicePicker preview={preview} value={breezeVoice} disabled={!providerWritable} t={t} onChange={next => onChange('breezeVoice', next)} />
      </div> : provider === 'doubao' ? <div className={`xmimo-tts-voice xmimo-tts-doubao-voice${isClone ? ' xmimo-tts-cloned-voice' : ''}`} hidden={hide(isClone ? 'clonedVoice' : 'voice')}>
        {heading(
          t(isClone ? 'settings.doubaoClonedVoiceLabel' : 'workbench.voiceLabel'),
          voiceField,
          !providerWritable,
          <small className="xmimo-tts-doubao-voice-hint">
            <a href={isClone ? 'https://console.volcengine.com/speech/new/experience/clone?projectName=default' : 'https://console.volcengine.com/speech/new/voices?projectName=default'} target="_blank" rel="noopener noreferrer">{t(isClone ? 'settings.doubaoCreateVoice' : 'settings.doubaoVoiceLibrary')}</a>
            {isClone ? <FieldInfo label={t('settings.doubaoClonedVoiceLabel')} text={t('settings.doubaoCloneHint')} /> : null}
          </small>,
        )}
        {isClone
          ? <VoiceIdInput kind="cloned" value={doubaoClonedVoice} disabled={!providerWritable} label={t('settings.doubaoClonedVoice')} historyLabel={t('settings.doubaoClonedVoiceHistory')} t={t} onChange={next => onChange('doubaoClonedVoice', next)} />
          : <DoubaoVoicePicker key={doubaoModel} model={doubaoModel} preview={preview} value={draft[voiceField]} disabled={!providerWritable} minimal={minimal} onChange={next => onChange(voiceField, next)} t={t} />}
      </div> : null}
      {isDesign ? <div className="xmimo-tts-voice-design-prompt" hidden={hide('voiceDesign')}>
        {heading(t('settings.voiceDesignPrompt'), 'voiceDesignPrompt', !providerWritable, <FieldInfo label={t('settings.voiceDesignPrompt')} text={t('settings.voiceDesignPromptHint')} />)}
        <VoiceDesignPresetPicker
          value={isPresetVoiceDesignPrompt(voiceDesignPrompt) ? voiceDesignPrompt : CUSTOM_VOICE_DESIGN_OPTION}
          disabled={!providerWritable} label={t('settings.voiceDesignPrompt')} customLabel={t('settings.customVoiceOption')}
          customSummary={t('settings.customVoiceSummary')} minimal={minimal}
          onChange={value => onChange('voiceDesignPrompt', value === CUSTOM_VOICE_DESIGN_OPTION ? voiceDesignCustomPrompt : value)}
        />
        <textarea aria-label={t('settings.voiceDesignPrompt')} value={voiceDesignPrompt} rows={3} disabled={!providerWritable} placeholder={t('settings.voiceDesignPromptHint')} onChange={event => onVoiceDesignPromptChange(event.target.value)} />
      </div> : null}
      {provider === 'xiaomi' && model === 'mimo-v2.5-tts' ? <div className="xmimo-tts-voice" hidden={hide('voice')}>
        {heading(t('settings.voice'), 'voice', !providerWritable)}
        <BuiltInVoicePicker preview={preview} value={voice} disabled={!providerWritable} label={t('settings.voice')} minimal={minimal} onChange={next => onChange('voice', next)} />
      </div> : null}
      {showInstruction && supportsInstruction ? <div className="xmimo-tts-voice xmimo-tts-speech-instruction" hidden={hide('instruction')}>
        {heading(t('settings.speechInstruction'), instructionField, !providerWritable, <FieldInfo label={t('settings.speechInstructionInfo')} text={speechInstructionHint(provider, t) + ' ' + t('settings.speechInstructionLimitations')} />)}
        <SpeechInstructionPicker provider={provider} value={activeInstruction} disabled={!providerWritable} onChange={next => onChange(instructionField, next)} t={t} />
      </div> : null}
    </>}
  </section>
}

export function LocalSettings({ draft, t, minimal, writable, overrides, resetField, onChange, onMossVoiceChange }: DetailsModuleProps) {
  const { localSpeechMode, localVoiceEngine, mossEnabled, localVoiceURI, mossBaseURL, mossVoice, mossVoiceName } = draft
  const { hide } = useSettingsSearch()
  const fieldOverridden = useCallback((field: SettingField) => overrides.includes(field), [overrides])
  const [localVoicesAvailable, setLocalVoicesAvailable] = useState<boolean | null>(null)
  const onLocalVoicesAvailabilityChange = useCallback((available: boolean) => setLocalVoicesAvailable(available), [])
  const localVoiceAvailable = localVoiceEngine !== 'browser' || localVoicesAvailable !== false
  const hint = localSpeechMode === 'auto' ? 'settings.localSpeechAutoHint' : localSpeechMode === 'local-first' ? 'settings.localSpeechFirstHint' : 'settings.localSpeechDisabledHint'
  return <section className="xmimo-work-panel xmimo-work-fields">
    <h2>{t('workbench.voicePolicy')}</h2>
    <div className="xmimo-tts-format" hidden={hide('localSpeechMode')}>
      <SettingFieldHeading label={t('settings.localSpeechMode')}
        suffix={<FieldInfo label={t('settings.localSpeechMode')} text={t(hint)} />}
        overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')}
        overridden={fieldOverridden('localSpeechMode')} resettable disabled={!writable} onReset={() => resetField('localSpeechMode')} />
      <div className="xmimo-tts-settings-segmented-wrap" data-xmimo-select-option="true">
        <SegmentedControl
          id="xmimo-tts-local-speech-mode" value={localSpeechMode} label={t('settings.localSpeechMode')} disabled={!writable}
          onChange={next => onChange('localSpeechMode', next)} className="xmimo-tts-settings-segmented xmimo-tts-speech-policy"
          options={TTS_LOCAL_SPEECH_MODES.map(item => ({
            value: item, label: t(item === 'auto' ? 'settings.localSpeechAuto' : item === 'local-first' ? 'settings.localSpeechFirst' : 'settings.localSpeechDisabled'),
            disabled: !localVoiceAvailable && item === 'local-first',
          }))}
        />
      </div>
      {!localVoiceAvailable && <small role="status">{t('settings.localSpeechUnavailableHint')}</small>}
    </div>
    <LocalVoiceModule
      t={t} minimal={minimal} writable={writable} localSpeechMode={localSpeechMode} engine={localVoiceEngine}
      mossEnabled={mossEnabled} browserVoiceURI={localVoiceURI} mossBaseURL={mossBaseURL} mossVoice={mossVoice} mossVoiceName={mossVoiceName}
      fieldOverridden={fieldOverridden} resetField={resetField}
      onEngineChange={next => onChange('localVoiceEngine', next)} onBrowserVoiceChange={next => onChange('localVoiceURI', next)}
      onMossBaseURLChange={next => onChange('mossBaseURL', next)} onMossVoiceChange={onMossVoiceChange}
      onBrowserAvailabilityChange={onLocalVoicesAvailabilityChange}
    />
  </section>
}
