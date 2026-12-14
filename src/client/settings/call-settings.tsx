import { useId, useState } from 'react'
import { SegmentedControl, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../shared.js'
import { CALL_PAUSES, CALL_SENSITIVITIES, type CallSettings } from '../../types/voice-call.js'
import type { Translate } from '../localization.js'
import { inheritDefault, resolvedSettingsSnapshot, useSettingsSnapshot } from './scope.js'

export function CallSettingsPanel({ scope, t }: { scope: ConfigForm<TtsSettings>; t: Translate }) {
  const snapshot = useSettingsSnapshot(scope)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const id = useId()
  if (snapshot.status !== 'ready' || !snapshot.value?.voiceCallEnabled) return null
  const value = resolvedSettingsSnapshot(snapshot)
  const disabled = !snapshot.writable || saving
  async function save<K extends keyof CallSettings>(key: K, next: CallSettings[K]) {
    setSaving(true)
    try {
      const change = inheritDefault(snapshot.base, { op: 'set', path: [key], value: next })
      const saved = await scope.mutate([change], snapshot.revision)
      setFailed(!saved)
    } catch { setFailed(true) } finally { setSaving(false) }
  }
  return <section className="xmimo-call-settings">
    <p>{t('call.pause')}</p>
    <SegmentedControl id={id} label={t('call.pause')} value={value.voiceCallPause}
      options={CALL_PAUSES.map(value => ({ value, label: t(`call.${value}`) }))}
      disabled={disabled} onChange={next => save('voiceCallPause', next)} />
    <p>{t('call.sensitivity')}</p>
    <SegmentedControl id={id + '-sensitivity'} label={t('call.sensitivity')} value={value.voiceCallSensitivity}
      options={CALL_SENSITIVITIES.map(value => ({ value, label: t(`call.${value}`) }))}
      disabled={disabled} onChange={next => save('voiceCallSensitivity', next)} />
    {([['voiceCallSmartPause', 'call.smartPause', 'call.pauseHint'], ['voiceCallBargeIn', 'call.bargeIn', 'call.bargeHint']] as const).map(([key, label, hint]) => <div key={key} style={{ marginBlockStart: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <span>{t(label)}</span>
        <Switch label={t(label)} checked={value[key]} disabled={disabled} onChange={next => void save(key, next)} />
      </div>
      <small>{t(hint)}</small>
    </div>)}
    <p role="status">{t(!snapshot.writable ? 'settings.readOnly' : saving ? 'settings.saving' : failed ? 'settings.failed' : 'call.savedHint')}</p>
  </section>
}
