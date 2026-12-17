import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Button, SegmentedControl, Switch, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { CALL_PAUSES, CALL_POSITIONS, CALL_TONES, type CallTone, type CallWindowPosition } from '../../types/voice-call.js'
import { RiSettings3Line } from '../icons.js'
import type { Translate } from '../localization.js'
import { FieldInfo } from './controls/field-info.js'
import { SettingFieldHeading } from './field-heading.js'
import { useSettingsSearch } from './settings-search-context.js'
import type { SettingsValues, SettingField } from './types.js'

const RINGTONE_PREVIEW_MS = 4500
const POSITION_LABELS: Record<CallWindowPosition, 'call.positionRight' | 'call.positionComposer' | 'call.positionLeft'> = {
  right: 'call.positionRight',
  composer: 'call.positionComposer',
  left: 'call.positionLeft',
}
const toggles = [
  ['voiceCallEnabled', 'call.switch', 'call.hint'],
  ['voiceCallKeepOnSwitch', 'call.keepOnSwitch', 'call.keepOnSwitchHint'],
  ['voiceCallJobs', 'call.jobs', 'call.jobsHint'],
  ['voiceCallIncoming', 'call.allowIncoming', 'call.incomingHint'],
  ['voiceCallExternal', 'call.allowExternal', 'call.externalHint'],
  ['voiceCallImmersive', 'call.immersive', 'call.immersiveHint'],
  ['voiceCallSmartPause', 'call.smartPause', 'call.pauseHint'],
  ['voiceCallShowHoldButton', 'call.showHoldButton', 'call.showHoldButtonHint'],
] as const
export const CALL_FIELDS = [...toggles.map(([key]) => key), 'voiceCallPosition', 'voiceCallPause', 'voiceCallRingtone'] as const satisfies readonly SettingField[]
export type CallField = typeof CALL_FIELDS[number]
interface Props {
  draft: Pick<SettingsValues, CallField | 'soundEnabled'>
  t: Translate
  writable: boolean
  visible?: boolean
  onPreviewRingtone(tone: CallTone): () => void
  overrides: readonly SettingField[]
  resetField(field: CallField): void
  onSettingChange<K extends CallField>(field: K, value: SettingsValues[K]): void
  onOpenHostAsrSettings?: (() => void) | undefined
}
export function CallPreferencesPanel({ t, draft, writable, visible = true, onPreviewRingtone, overrides, resetField, onSettingChange: change, onOpenHostAsrSettings }: Props) {
  const id = useId()
  const { result } = useSettingsSearch()
  const [previewing, setPreviewing] = useState(false)
  const stopPreviewRef = useRef<(() => void) | null>(null)
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stopPreview = useCallback(() => {
    if (previewTimerRef.current !== null) { clearTimeout(previewTimerRef.current); previewTimerRef.current = null }
    stopPreviewRef.current?.(); stopPreviewRef.current = null
    setPreviewing(false)
  }, [])
  const startPreview = useCallback((tone: CallTone) => {
    stopPreview()
    if (!draft.soundEnabled) return
    stopPreviewRef.current = onPreviewRingtone(tone)
    setPreviewing(true)
    previewTimerRef.current = setTimeout(() => {
      previewTimerRef.current = null
      stopPreviewRef.current?.(); stopPreviewRef.current = null
      setPreviewing(false)
    }, RINGTONE_PREVIEW_MS)
  }, [draft.soundEnabled, onPreviewRingtone, stopPreview])
  const shown = visible && (!result || result.groups.has('calls'))
  useEffect(() => { if (!shown || !draft.soundEnabled) stopPreview() }, [shown, draft.soundEnabled, stopPreview])
  useEffect(() => stopPreview, [stopPreview])
  if (result && !result.groups.has('calls')) return null
  const changed = CALL_FIELDS.filter(field => overrides.includes(field))
  return <section className="xmimo-tts-format xmimo-tts-switch-grid xmimo-call-preferences" aria-label={t('call.title')}>
    <SettingFieldHeading label={<span className="xmimo-tts-announcement-heading">{t('call.title')} <Tag tone="warning">{t('call.experimental')}</Tag>
      {onOpenHostAsrSettings && <button type="button" className="xmimo-tts-component-link" onClick={onOpenHostAsrSettings}>
        <RiSettings3Line size={15} aria-hidden="true" />{t('call.openHostAsr')}</button>}</span>}
      overriddenLabel={t('settings.overridden')} resetLabel={t('settings.reset')} overridden={!!changed.length}
      disabled={!writable} resettable onReset={() => changed.forEach(resetField)} />
    {toggles.map(([key, label, hint]) => <div className="xmimo-tts-announcement-source" key={key}>
      <span className="xmimo-tts-announcement-heading">
        <span>{t(label)}</span>
        <FieldInfo label={t(label)} text={t(hint)} />
      </span>
      <Switch label={t(label)} checked={draft[key]} disabled={!writable} onChange={next => change(key, next)} />
    </div>)}
    <div className="xmimo-call-segment">
      <div className="xmimo-tts-announcement-source">
        <span className="xmimo-tts-announcement-heading">{t('call.position')}</span>
      </div>
      <SegmentedControl id={id + '-position'} label={t('call.position')} value={draft.voiceCallPosition} disabled={!writable}
        options={CALL_POSITIONS.map(value => ({ value, label: t(POSITION_LABELS[value]) }))}
        onChange={value => { change('voiceCallPosition', value) }} />
    </div>
    <div className="xmimo-call-segment">
      <div className="xmimo-tts-announcement-source">
        <span className="xmimo-tts-announcement-heading">{t('call.pause')}</span>
      </div>
      <SegmentedControl id={id + '-pause'} label={t('call.pause')} value={draft.voiceCallPause} disabled={!writable}
        options={CALL_PAUSES.map(value => ({ value, label: t(`call.${value}`) }))}
        onChange={value => { change('voiceCallPause', value) }} />
    </div>
    <div className="xmimo-call-ringtone">
      <div className="xmimo-tts-announcement-source">
        <span className="xmimo-tts-announcement-heading">
          <span>{t('call.ringtone')}</span>
          <FieldInfo label={t('call.ringtone')} text={t(draft.soundEnabled ? 'call.ringtoneHint' : 'call.ringtoneMuted')} />
        </span>
        <Button type="button" variant="outline" size="sm" disabled={!draft.soundEnabled} aria-pressed={previewing}
          onClick={() => previewing ? stopPreview() : startPreview(draft.voiceCallRingtone)}>
          {t(previewing ? 'action.stop' : 'call.testTone')}
        </Button>
      </div>
      <SegmentedControl id={id} label={t('call.ringtone')} value={draft.voiceCallRingtone} disabled={!writable}
        options={CALL_TONES.map(value => ({ value, label: t(`call.ringtone.${value}`) }))}
        onChange={value => { change('voiceCallRingtone', value); if (previewing) startPreview(value) }} />
    </div>
  </section>
}
