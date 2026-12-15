import { useId, useState } from 'react'
import { Button, IconInfoOutlineRegular, SegmentedControl, Switch, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../shared.js'
import { CALL_AVATARS, CALL_PAUSES, CALL_POSITIONS, CALL_SENSITIVITIES, type CallAvatarMode, type CallSettings, type CallWindowPosition } from '../../types/voice-call.js'
import type { Translate } from '../localization.js'
import { inheritDefault, resolvedSettingsSnapshot, useSettingsSnapshot } from './scope.js'

const AVATAR_LABELS: Record<CallAvatarMode, 'call.avatarWhale' | 'call.avatarLive2dBust' | 'call.avatarLive2dFull'> = {
  whale: 'call.avatarWhale',
  'live2d-bust': 'call.avatarLive2dBust',
  'live2d-full': 'call.avatarLive2dFull',
}

const POSITION_LABELS: Record<CallWindowPosition, 'call.positionComposer' | 'call.positionRight'> = {
  composer: 'call.positionComposer',
  right: 'call.positionRight',
}

function SettingHint({ label, hint }: { label: string; hint: string }) {
  return <Tooltip label={hint} side="top" maxWidth={228} portal openOnClick>
    <Button variant="ghost" size="sm" className="xmimo-call-info" aria-label={label}>
      <IconInfoOutlineRegular />
    </Button>
  </Tooltip>
}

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
    <p className="xmimo-call-setting-label">
      <span>{t('call.avatar')}</span>
      {value.voiceCallAvatar !== 'whale' ? <SettingHint label={t('call.avatar')} hint={t('call.avatarCredits')} /> : null}
    </p>
    <SegmentedControl id={id + '-avatar'} label={t('call.avatar')} value={value.voiceCallAvatar}
      options={CALL_AVATARS.map(item => ({ value: item, label: t(AVATAR_LABELS[item]) }))}
      disabled={disabled} onChange={next => save('voiceCallAvatar', next)} />
    <div className="xmimo-call-setting-row xmimo-call-inline-segment">
      <span className="xmimo-call-setting-label">{t('call.position')}</span>
      <SegmentedControl id={id + '-position'} label={t('call.position')} value={value.voiceCallPosition}
        options={CALL_POSITIONS.map(item => ({ value: item, label: t(POSITION_LABELS[item]) }))}
        disabled={disabled} onChange={next => save('voiceCallPosition', next)} />
    </div>
    <p>{t('call.pause')}</p>
    <SegmentedControl id={id} label={t('call.pause')} value={value.voiceCallPause}
      options={CALL_PAUSES.map(item => ({ value: item, label: t(`call.${item}`) }))}
      disabled={disabled} onChange={next => save('voiceCallPause', next)} />
    <p>{t('call.sensitivity')}</p>
    <SegmentedControl id={id + '-sensitivity'} label={t('call.sensitivity')} value={value.voiceCallSensitivity}
      options={CALL_SENSITIVITIES.map(item => ({ value: item, label: t(`call.${item}`) }))}
      disabled={disabled} onChange={next => save('voiceCallSensitivity', next)} />
    {([
      ['voiceCallSmartPause', 'call.smartPause', 'call.pauseHint'],
      ['voiceCallBargeIn', 'call.bargeIn', 'call.bargeHint'],
      ['voiceCallWaitForReply', 'call.waitForReply', 'call.waitForReplyHint'],
    ] as const).map(([key, label, hint]) => <div key={key} className="xmimo-call-setting-row">
      <span className="xmimo-call-setting-label">
        <span>{t(label)}</span>
        <SettingHint label={t(label)} hint={t(hint)} />
      </span>
      <Switch label={t(label)} checked={value[key]} disabled={disabled} onChange={next => void save(key, next)} />
    </div>)}
    <p role="status" className="xmimo-call-settings-status">{t(!snapshot.writable ? 'settings.readOnly' : saving ? 'settings.saving' : failed ? 'settings.failed' : 'call.savedHint')}</p>
  </section>
}
