import { useEffect, useRef, useState, type RefObject } from 'react'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuChevronRight, LuSettings } from 'react-icons/lu'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../shared.js'
import type { Translate } from '../localization.js'
import type { AudioFocus } from '../playback/tab-audio-focus.js'
import type { SoundEffectsController } from '../sound-effects/types.js'
import { VoiceReadingSelect } from '../settings/voice-reading-select.js'
import { CallSettingsPanel } from '../settings/call-settings.js'
import type { CallSession, CallView } from './call-session.js'

export function InputLevel({ call, t }: { call: RefObject<CallSession | null>; t: Translate }) {
  const meter = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const timer = window.setInterval(() => {
      const value = Math.round((call.current?.level() ?? 0) * 100)
      meter.current?.style.setProperty('--level', value + '%')
      meter.current?.setAttribute('aria-valuenow', String(value))
    }, 100)
    return () => window.clearInterval(timer)
  }, [call])
  return <div ref={meter} className="xmimo-call-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0} aria-label={t('call.level')} />
}

export function CallOptionsPanel({ call, view, scope, t, canCancel, companion = false, audioFocus, soundEffects, onOpenCallSettings }: {
  call: RefObject<CallSession | null>; view: CallView; scope: ConfigForm<TtsSettings>; t: Translate; canCancel: boolean; companion?: boolean | undefined
  audioFocus: AudioFocus; soundEffects: Pick<SoundEffectsController, 'playRingtone'>
  onOpenCallSettings?: (() => void) | undefined
}) {
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([])
  const [stopping, setStopping] = useState(false)
  useEffect(() => {
    if (companion || !view.since || !navigator.mediaDevices) return
    let active = true
    async function refresh() {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices()
        if (active) setInputs(devices.filter(d => d.kind === 'audioinput' && d.deviceId))
      } catch { if (active) setInputs([]) }
    }
    void refresh()
    navigator.mediaDevices.addEventListener('devicechange', refresh)
    return () => { active = false; navigator.mediaDevices.removeEventListener('devicechange', refresh) }
  }, [companion, view.since])
  return <div className="xmimo-call-options">
    {!companion && <>
      <div className="xmimo-call-mic-row">
        <span className="xmimo-call-setting-label">{t('call.mic')}</span>
        <div className="xmimo-call-mic-select">
          <VoiceReadingSelect label={t('call.mic')} value={view.deviceId} buttonVariant="outline" align="start"
            fallbackLabel={t('call.defaultMic')} options={inputs.map((d, i) => ({ id: d.deviceId, label: d.label || t('call.mic') + ' ' + (i + 1) }))}
            disabled={!inputs.length || view.switching || view.phase === 'listening'} onSelect={id => void call.current?.selectMicrophone(id)} />
        </div>
      </div>
      <InputLevel call={call} t={t} />
      {view.switching || view.note === 'deviceFailed' ? <small role="status">{t(view.switching ? 'call.switching' : 'call.deviceFailed')}</small> : null}
    </>}
    <CallSettingsPanel scope={scope} t={t} companion={companion} audioFocus={audioFocus} onPreviewRingtone={soundEffects.playRingtone} />
    {onOpenCallSettings ? <div className="xmimo-call-options-navigation">
      <Button type="button" variant="ghost" size="sm" className="xmimo-call-more-settings" onClick={onOpenCallSettings}>
        <LuSettings size={14} aria-hidden="true" /><span>{t('call.moreSettings')}</span><LuChevronRight size={14} aria-hidden="true" />
      </Button>
    </div> : null}
    {canCancel && <div className="xmimo-call-options-actions">
      <Tooltip side="top" label={t('call.taskHint')} portal>
        <Button variant="outline" size="sm" disabled={stopping} data-xmimo-call-cue="stop" onClick={async () => {
          setStopping(true)
          try { await call.current?.cancelTask() } finally { setStopping(false) }
        }}>{t('call.stopTask')}</Button>
      </Tooltip>
    </div>}
    {view.note === 'cancelFailed' && <p role="alert">{t('call.cancelFailed')}</p>}
  </div>
}
