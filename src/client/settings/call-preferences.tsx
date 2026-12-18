import { useEffect, useRef } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuPhone } from 'react-icons/lu'
import { RiArrowDownSLine } from '../icons.js'
import type { Translate } from '../localization.js'
import { FieldInfo } from './controls/field-info.js'
import { SettingFieldHeading } from './field-heading.js'
import { useSettingsSearch } from './settings-search-context.js'
import { useNestedDisclosure } from './use-nested-disclosure.js'
import type { SettingsValues, SettingField } from './types.js'

const OPTIONS = [
  ['voiceCallKeepOnSwitch', 'call.keepOnSwitch', 'call.keepOnSwitchHint'],
  ['voiceCallSmartPause', 'call.smartPause', 'call.pauseHint'],
  ['voiceCallShowHoldButton', 'call.showHoldButton', 'call.showHoldButtonHint'],
  ['voiceCallIncoming', 'call.allowIncoming', 'call.incomingHint'],
  ['voiceCallExternal', 'call.allowExternal', 'call.externalHint'],
] as const
const TOTAL = [['voiceCallEnabled', 'call.switch', 'call.hint']] as const
export const CALL_FIELDS = ['voiceCallEnabled', ...OPTIONS.map(([key]) => key)] as const satisfies readonly SettingField[]
export type CallField = typeof CALL_FIELDS[number]
export const CALL_FIELD_LABELS = {
  voiceCallEnabled: 'call.switch',
  voiceCallKeepOnSwitch: 'call.keepOnSwitch', voiceCallSmartPause: 'call.smartPause', voiceCallShowHoldButton: 'call.showHoldButton',
  voiceCallIncoming: 'call.allowIncoming', voiceCallExternal: 'call.allowExternal',
} as const satisfies Record<CallField, string>

interface Props {
  draft: Pick<SettingsValues, CallField>
  t: Translate
  writable: boolean
  parentOpen: boolean
  openRequest: number
  overrides: readonly SettingField[]
  resetField(field: CallField): void
  onSettingChange<K extends CallField>(field: K, value: SettingsValues[K]): void
}

export function CallPreferencesPanel({ t, draft, writable, parentOpen, openRequest, overrides, resetField, onSettingChange: change }: Props) {
  const { result, hide } = useSettingsSearch()
  const searchCalls = result?.groups.has('calls') === true
  const disclosure = useNestedDisclosure(parentOpen, searchCalls, openRequest)
  const panel = useRef<HTMLDetailsElement>(null)
  const scrolledRequest = useRef(0)
  useEffect(() => {
    if (!parentOpen || !openRequest || scrolledRequest.current === openRequest) return
    scrolledRequest.current = openRequest
    const animation = requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(animation)
  }, [parentOpen, openRequest])
  useEffect(() => {
    if (!searchCalls || !result) return
    const key = [...result.visible].find(field => field.startsWith('voiceCall'))
    if (!key) return
    const animation = requestAnimationFrame(() => panel.current?.querySelector(`[data-call-setting="${key}"]`)?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(animation)
  }, [searchCalls, result])
  const changed = CALL_FIELDS.filter(field => overrides.includes(field))
  const toggleRows = (rows: readonly (typeof OPTIONS[number] | typeof TOTAL[number])[]) => rows.map(([key, label, hint]) =>
    <div className="xmimo-tts-announcement-source" key={key} data-call-setting={key} hidden={hide(key)}>
      <span className="xmimo-tts-announcement-heading"><span>{t(label)}</span><FieldInfo label={t(label)} text={t(hint)} /></span>
      <Switch label={t(label)} checked={draft[key]} disabled={!writable} onChange={next => change(key, next)} />
    </div>)
  return <details {...disclosure} ref={panel} className="xmimo-tts-more-settings" hidden={result !== null && !searchCalls}>
    <summary className="xmimo-tts-more-settings-trigger" hidden={searchCalls}>
      <span className="xmimo-tts-more-settings-icon xmimo-tts-call-preferences-icon" aria-hidden="true"><LuPhone size={16} focusable="false" /></span>
      <span className="xmimo-tts-more-settings-copy">{t('call.start')}</span>
      <RiArrowDownSLine className="xmimo-tts-voice-picker-chevron" size={16} aria-hidden="true" focusable="false" />
    </summary>
    <div className="xmimo-tts-more-settings-body">
      <section className="xmimo-tts-format xmimo-tts-switch-grid" aria-label={t('call.start')}>
        <SettingFieldHeading label={t('call.start')} overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')}
          overridden={changed.length > 0} resettable disabled={!writable} onReset={() => changed.forEach(resetField)} />
        {toggleRows(TOTAL)}
        {draft.voiceCallEnabled ? toggleRows(OPTIONS) : null}
      </section>
    </div>
  </details>
}
