import { useState, type ComponentProps } from 'react'
import { Button, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuChevronDown } from 'react-icons/lu'
import { lazyPanel } from '../lazy-panel.js'
import type { Translate } from '../localization.js'
import { useClientStyle } from '../style/inject.js'
import { FieldInfo } from './controls/field-info.js'
import { SettingFieldHeading } from './field-heading.js'
import { useSettingsSearch } from './settings-search-context.js'
import { CallAppearanceFields, CallAudioFields, AVATAR_LABELS } from './call-settings.js'
import settingsStyle from './call-settings.css?raw'
import type { SettingsValues, SettingField } from './types.js'

const CallWindowPreview = lazyPanel(() => import('./call-window-preview.js').then(module => module.CallWindowPreview))

export const CALL_FIELD_LABELS = {
  voiceCallEnabled: 'call.switch',
  voiceCallKeepOnSwitch: 'call.keepOnSwitch',
  voiceCallSmartPause: 'call.smartPause',
  voiceCallShowHoldButton: 'call.showHoldButton',
  voiceCallIncoming: 'call.allowIncoming',
  voiceCallExternal: 'call.allowExternal',
  voiceCallBargeIn: 'call.bargeIn',
  voiceCallWaitForReply: 'call.waitForReply',
  voiceCallSensitivity: 'call.sensitivity',
  voiceCallPause: 'call.pause',
  voiceCallRingtone: 'call.ringtone',
  voiceCallAvatar: 'call.avatar',
  voiceCallModel: 'call.modelSelect',
  voiceCallRandomExpressions: 'call.randomExpressions',
  voiceCallImmersive: 'call.immersive',
  voiceCallCompanion: 'call.companionMode',
} as const
export type CallField = keyof typeof CALL_FIELD_LABELS
export const CALL_FIELDS = Object.keys(CALL_FIELD_LABELS) as CallField[]
const BEHAVIOR = ['voiceCallKeepOnSwitch', 'voiceCallSmartPause', 'voiceCallShowHoldButton'] as const
const INCOMING = ['voiceCallIncoming', 'voiceCallExternal'] as const
const AUDIO = ['voiceCallSensitivity', 'voiceCallPause', 'voiceCallRingtone', 'voiceCallBargeIn', 'voiceCallWaitForReply'] as const
const CALL_WINDOW_TOGGLES = ['voiceCallRandomExpressions', 'voiceCallImmersive', 'voiceCallCompanion'] as const
const CALL_WINDOW = ['voiceCallAvatar', 'voiceCallModel', ...CALL_WINDOW_TOGGLES] as const
const TOGGLES = {
  voiceCallEnabled: 'call.hint',
  voiceCallKeepOnSwitch: 'call.keepOnSwitchHint',
  voiceCallSmartPause: 'call.pauseHint',
  voiceCallShowHoldButton: 'call.showHoldButtonHint',
  voiceCallIncoming: 'call.incomingHint',
  voiceCallExternal: 'call.externalHint',
  voiceCallRandomExpressions: 'call.randomExpressionsHint',
  voiceCallImmersive: 'workbench.immersiveHint',
  voiceCallCompanion: 'workbench.companionHint',
} as const

export interface CallPreferencesProps extends Pick<ComponentProps<typeof CallAudioFields>, 'audioFocus' | 'onPreviewRingtone'> {
  draft: Pick<SettingsValues, CallField | 'soundEnabled'>
  t: Translate
  writable: boolean
  overrides: readonly SettingField[]
  resetField(field: CallField): void
  onSettingChange<K extends CallField>(field: K, value: SettingsValues[K]): void
}

function CallHeading({ settings, label, fields }: { settings: CallPreferencesProps; label: string; fields: readonly CallField[] }) {
  const { t, overrides, writable, resetField } = settings
  const { hide } = useSettingsSearch()
  const changed = fields.filter(field => overrides.includes(field) && !hide(field === 'voiceCallModel' ? 'voiceCallAvatar' : field))
  return <h2><SettingFieldHeading label={label} overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')}
    overridden={changed.length > 0} resettable disabled={!writable} onReset={() => changed.forEach(resetField)} /></h2>
}

function ToggleRows({ settings, fields }: { settings: CallPreferencesProps; fields: readonly (keyof typeof TOGGLES)[] }) {
  const { hide } = useSettingsSearch()
  const { draft, writable, onSettingChange, t } = settings
  return <>{fields.map(key => {
    if (hide(key)) return null
    const label = t(CALL_FIELD_LABELS[key])
    return <div key={key} className="xmimo-work-row" data-call-setting={key}>
      <SettingFieldHeading label={label} suffix={<FieldInfo label={label} text={t(TOGGLES[key])} />}
        overridden={key === 'voiceCallEnabled' && settings.overrides.includes(key)} overriddenLabel={t('settings.overridden')}
        resettable resetLabel={t('settings.reset')} disabled={!writable} onReset={() => settings.resetField(key)} />
      <Switch label={label} checked={draft[key]} disabled={!writable} onChange={next => onSettingChange(key, next)} />
    </div>
  })}</>
}

function CallPreviewPanel({ draft, t, writable, onEnable }: Pick<CallPreferencesProps, 'draft' | 't' | 'writable'> & { onEnable(): void }) {
  const [collapsed, setCollapsed] = useState(false)
  const avatar = t(AVATAR_LABELS[draft.voiceCallAvatar])
  if (collapsed) {
    return <aside className="xmimo-work-call-mini">
      <Button type="button" variant="outline" onClick={() => setCollapsed(false)}>
        <span className="xmimo-work-orb o0" aria-hidden="true"><i /><b /></span>
        <span>{t('workbench.callExpand')}</span>
      </Button>
    </aside>
  }
  return <aside className="xmimo-work-stack xmimo-work-call-preview-aside">
    <section className="xmimo-work-panel xmimo-work-call-scene">
      <div className="xmimo-work-call-scene-head">
        <h2>{t('workbench.callLook')}<FieldInfo label={t('workbench.callLook')} text={t('workbench.callPreviewHint')} /></h2>
        <Button type="button" variant="ghost" size="sm" className="xmimo-work-icon" aria-label={t('workbench.callCollapse')} onClick={() => setCollapsed(true)}>
          <LuChevronDown size={16} aria-hidden="true" />
        </Button>
      </div>
      <CallWindowPreview draft={draft} t={t} label={t('workbench.callLook') + ' · ' + avatar} />
    </section>
    <div className="xmimo-work-call-foot">
      <small>{t('workbench.callPreviewCaption')}</small>
      {writable && !draft.voiceCallEnabled && <Button type="button" size="sm" variant="ghost" className="xmimo-work-subtle-link" onClick={onEnable}>
        {t('workbench.callEnableShortcut')}
      </Button>}
    </div>
  </aside>
}

export function CallPreferencesPanel(settings: CallPreferencesProps) {
  useClientStyle('call-settings', settingsStyle)
  const { t, draft, writable, onSettingChange, audioFocus, onPreviewRingtone } = settings
  const { hide, result } = useSettingsSearch()
  const showWindow = !hide('voiceCallAvatar', ...CALL_WINDOW_TOGGLES)
  const showAudio = draft.voiceCallEnabled && !hide(...AUDIO)
  const showBehavior = draft.voiceCallEnabled && !hide(...BEHAVIOR)
  const showIncoming = draft.voiceCallEnabled && !hide(...INCOMING)
  return <div className="xmimo-work-call-desk" data-has-preview={showWindow && !result ? 'true' : undefined}>
    <div className="xmimo-work-stack xmimo-work-call-controls">
      {!hide('voiceCallEnabled') && <section className="xmimo-work-panel xmimo-work-call-master">
        <ToggleRows settings={settings} fields={['voiceCallEnabled']} />
      </section>}
      {showWindow && <section className="xmimo-work-panel xmimo-call-settings">
        <CallHeading settings={settings} fields={CALL_WINDOW} label={t('workbench.callStyle')} />
        {!hide('voiceCallAvatar') && <CallAppearanceFields size="md" t={t} value={draft} disabled={!writable} change={onSettingChange} />}
        <ToggleRows settings={settings} fields={CALL_WINDOW_TOGGLES} />
      </section>}
      {showBehavior && <section className="xmimo-work-panel">
        <CallHeading settings={settings} fields={BEHAVIOR} label={t('workbench.callBehavior')} />
        <ToggleRows settings={settings} fields={BEHAVIOR} />
      </section>}
      {showAudio && <section className="xmimo-work-panel xmimo-call-settings">
        <CallHeading settings={settings} fields={AUDIO} label={t('workbench.microphone')} />
        <CallAudioFields value={draft} t={t} disabled={!writable} change={onSettingChange} hide={hide}
          audioFocus={audioFocus} onPreviewRingtone={onPreviewRingtone} />
      </section>}
      {showIncoming && <section className="xmimo-work-panel">
        <CallHeading settings={settings} fields={INCOMING} label={t('workbench.incoming')} />
        <ToggleRows settings={settings} fields={INCOMING} />
      </section>}
    </div>
    {showWindow && !result && <CallPreviewPanel draft={draft} t={t} writable={writable} onEnable={() => onSettingChange('voiceCallEnabled', true)} />}
  </div>
}
