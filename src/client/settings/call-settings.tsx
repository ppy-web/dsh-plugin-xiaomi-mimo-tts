import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Button, IconFolderOpenOutlineRegular, IconInfoOutlineRegular, IconRefreshOutlineRegular, LinkIconMedium, SegmentedControl, Switch, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../shared.js'
import { CALL_AVATARS, CALL_PAUSES, CALL_SENSITIVITIES, CALL_TONES, type CallAvatarMode, type CallSettings, type CallTone } from '../../types/voice-call.js'
import type { Translate } from '../localization.js'
import { hostRoute } from '../host-route.js'
import { CALL_LIVE2D_DIRECTORY_ROUTE, CALL_LIVE2D_MODELS_ROUTE, TTS_DESKTOP_WRITE_HEADER, TTS_QQ_GROUP_NUMBER } from '../../constants.js'
import { resolvedSettingsSnapshot, useSettingsSnapshot } from './scope.js'
import { getCallSettingsWrites, type CallSettingsWrites } from './call-settings-writes.js'
import { VoiceReadingSelect } from './voice-reading-select.js'
import type { AudioFocus } from '../playback/tab-audio-focus.js'
import { useClientStyle } from '../style/inject.js'
import settingsStyle from './call-settings.css?raw'

export const AVATAR_LABELS: Record<CallAvatarMode, 'call.avatarWhale' | 'call.avatarLive2dBust' | 'call.avatarLive2dFull'> = {
  whale: 'call.avatarWhale',
  'live2d-bust': 'call.avatarLive2dBust',
  'live2d-full': 'call.avatarLive2dFull',
}
const MODEL_DOWNLOAD_URL = 'https://github.com/ppy-web/dsh-plugin-xiaomi-mimo-tts/raw/bf4fdfa3fa3ee3ed4dec663330c74ab0856aeb0d/assets/live2d/kujira.livliv'
const MODEL_GALLERY_URL = 'https://livliv.ai/?invite=L5E59WPT'
const LIVLIV_URL = 'https://livliv.ai/'
type ModelStatus = 'checking' | 'ready' | 'missing' | 'error'

function SettingHint({ label, hint }: { label: string; hint: string }) {
  return <Tooltip label={hint} side="top" maxWidth={228} portal openOnClick>
    <Button variant="ghost" size="sm" className="xmimo-call-info" aria-label={label}>
      <IconInfoOutlineRegular />
    </Button>
  </Tooltip>
}

type AvatarFields = Pick<CallSettings, 'voiceCallAvatar' | 'voiceCallModel'>
export function CallAppearanceFields({ value, t, disabled, change, size = 'sm' }: {
  size?: 'sm' | 'md'; value: AvatarFields; t: Translate; disabled: boolean; change: CallSettingsWrites['set']
}) {
  const [modelStatus, setModelStatus] = useState<ModelStatus>('checking')
  const [models, setModels] = useState<string[]>([])
  const [modelDirectory, setModelDirectory] = useState('~/.dsh-xiaomi-tts/livliv/')
  const [checkingRevision, setCheckingRevision] = useState(0)
  const [installOpen, setInstallOpen] = useState(false)
  const [openingDirectory, setOpeningDirectory] = useState(false)
  const [directoryFailed, setDirectoryFailed] = useState(false)
  const id = useId()
  useEffect(() => {
    const controller = new AbortController()
    setModelStatus('checking')
    void fetch(hostRoute(CALL_LIVE2D_MODELS_ROUTE), { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) })
      .then(async response => {
        if (!response.ok) throw new Error('model-list-failed')
        const data: unknown = await response.json()
        if (controller.signal.aborted) return
        if (!data || typeof data !== 'object' || !('directory' in data) || typeof data.directory !== 'string' || !('models' in data) || !Array.isArray(data.models) || !data.models.every(name => typeof name === 'string')) throw new Error('invalid-model-list')
        setModelDirectory(data.directory)
        setModels(data.models)
        setModelStatus(data.models.length ? 'ready' : 'missing')
      }).catch(() => { if (!controller.signal.aborted) setModelStatus('error') })
    return () => controller.abort()
  }, [checkingRevision])
  const selectedModel = value.voiceCallModel || models[0] || ''
  const modelMissing = !!value.voiceCallModel && !models.includes(value.voiceCallModel)
  async function openDirectory() {
    setOpeningDirectory(true)
    setDirectoryFailed(false)
    try {
      const response = await fetch(hostRoute(CALL_LIVE2D_DIRECTORY_ROUTE), {
        method: 'POST', credentials: 'same-origin', headers: { [TTS_DESKTOP_WRITE_HEADER]: '1' }, signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) setDirectoryFailed(true)
    } catch { setDirectoryFailed(true) } finally { setOpeningDirectory(false) }
  }
  return <>
    <div className="xmimo-call-setting-field" data-call-setting="voiceCallAvatar">
      <span className="xmimo-call-setting-label"><span>{t('call.avatar')}</span>
        <SettingHint label={t('call.avatar')} hint={t('call.avatarCredits')} />
      </span>
      {modelStatus === 'ready' ? <SegmentedControl id={id + '-avatar'} label={t('call.avatar')} value={value.voiceCallAvatar}
        options={CALL_AVATARS.map(item => ({ value: item, label: t(AVATAR_LABELS[item]) }))}
        disabled={disabled} onChange={next => change('voiceCallAvatar', next)} /> :
        <Button type="button" size={size} variant="outline" className="xmimo-call-avatar-choice" aria-pressed={value.voiceCallAvatar === 'whale'} disabled={disabled}
          onClick={() => change('voiceCallAvatar', 'whale')}>{t('call.avatarWhale')}</Button>}
    </div>
    <div className="xmimo-call-setting-field" data-call-setting="voiceCallModel">
      <span className="xmimo-call-setting-label xmimo-call-model-heading">
        <span>{t('call.modelSelect')}</span>
        <a className="xmimo-call-model-credit" href={LIVLIV_URL} target="_blank" rel="noopener noreferrer">
          <LinkIconMedium kind="url" href={LIVLIV_URL} size={13} />{t('call.modelPoweredBy')}
        </a>
        {modelStatus === 'ready' ? <a className="xmimo-call-model-gallery" href={MODEL_GALLERY_URL} target="_blank" rel="noopener noreferrer">{t('call.modelGallery')} ↗</a> : null}
      </span>
      {modelStatus !== 'ready' ? <>
        <div className="xmimo-call-avatar-install-row">
          {modelStatus === 'missing' ? <Button type="button" size={size} variant="outline"
            aria-expanded={installOpen} aria-controls={id + '-model-install'} onClick={() => setInstallOpen(open => !open)}>{t('call.modelDownload')}</Button>
            : <Button type="button" size={size} variant="outline" disabled={modelStatus === 'checking'}
              onClick={() => setCheckingRevision(revision => revision + 1)}>{t(modelStatus === 'checking' ? 'call.modelChecking' : 'call.modelRetry')}</Button>}
        </div>
        {modelStatus === 'error' && <p role="status">{t('call.modelCheckFailed')}</p>}
        {installOpen && modelStatus === 'missing' && <div id={id + '-model-install'} className="xmimo-call-model-install">
          <p><a href={MODEL_DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">{t('call.modelDownloadFile')}</a>{t('call.modelInstallSuffix')}</p>
          <Tooltip label={t('call.modelOpenDirectory')} side="top" portal openOnClick>
            <Button type="button" variant="outline" size="sm" className="xmimo-call-model-path" disabled={openingDirectory} onClick={() => void openDirectory()}>
              {modelDirectory}
            </Button>
          </Tooltip>
          <p>{t('call.modelQqPrefix')}<Tooltip label={`${t('call.modelQqName')}: ${TTS_QQ_GROUP_NUMBER}`} side="top" portal openOnClick>
            <Button type="button" variant="ghost" size="sm" className="xmimo-call-model-qq">{t('call.modelQqName')}</Button>
          </Tooltip>{t('call.modelQqSuffix')}</p>
          <div className="xmimo-call-model-actions">
            <a className="xmimo-call-model-gallery" href={MODEL_GALLERY_URL} target="_blank" rel="noopener noreferrer">{t('call.modelGallery')} ↗</a>
            <Button type="button" size={size} variant="outline" onClick={() => setCheckingRevision(revision => revision + 1)}>{t('call.modelRecheck')}</Button>
          </div>
        </div>}
      </> : <>
        <div className="xmimo-call-model-select-row">
          <div className="xmimo-call-model-select">
            <VoiceReadingSelect label={t('call.modelSelect')} value={selectedModel} options={models.map(name => ({ id: name, label: name }))}
               fallbackLabel={t('call.modelMissing')} buttonVariant="outline" size={size} disabled={disabled} onSelect={name => change('voiceCallModel', name)} />
          </div>
          <div className="xmimo-call-model-controls">
            <Tooltip side="top" label={t('call.modelOpenDirectory')} portal openOnClick><Button type="button" size={size} variant="ghost"
              aria-label={t('call.modelOpenDirectory')} disabled={openingDirectory} onClick={() => void openDirectory()}><IconFolderOpenOutlineRegular /></Button></Tooltip>
            <Tooltip side="top" label={t('call.modelRefresh')} portal openOnClick><Button type="button" size={size} variant="ghost"
              aria-label={t('call.modelRefresh')} onClick={() => setCheckingRevision(revision => revision + 1)}><IconRefreshOutlineRegular /></Button></Tooltip>
          </div>
        </div>
        {modelMissing && <p role="status">{t('call.modelMissing')}</p>}
      </>}
      {directoryFailed && <p role="status">{t('call.modelOpenDirectoryFailed')}</p>}
    </div>
  </>
}

interface RingtoneFieldsProps {
  t: Translate
  tone: CallTone
  disabled: boolean
  soundEnabled: boolean
  audioFocus: AudioFocus
  onToneChange(tone: CallTone): void
  onPreviewRingtone(tone: CallTone): (() => void) | null
}

function RingtoneField({ t, tone, disabled, soundEnabled, audioFocus, onToneChange, onPreviewRingtone }: RingtoneFieldsProps) {
  const id = useId()
  const preview = useRef<(() => void) | null>(null)
  const stopPreview = useCallback(() => {
    preview.current?.()
    preview.current = null
  }, [])
  useEffect(() => {
    if (!soundEnabled) return
    const off = audioFocus.subscribe(() => { if (!audioFocus.canPlay()) stopPreview() })
    return () => {
      off()
      stopPreview()
    }
  }, [audioFocus, soundEnabled, stopPreview])

  const previewTone = (selected: CallTone): void => {
    if (disabled || !soundEnabled || !audioFocus.canPlay()) return
    stopPreview()
    const stop = onPreviewRingtone(selected)
    if (!stop) return
    const timer = setTimeout(stopPreview, 4500)
    preview.current = () => {
      clearTimeout(timer)
      stop()
    }
  }

  return <div className="xmimo-call-setting-field" data-call-setting="voiceCallRingtone">
    <span className="xmimo-call-setting-label"><span id={id + '-label'}>{t('call.ringtone')}</span>
      <SettingHint label={t('call.ringtone')} hint={t(soundEnabled ? 'call.ringtoneHint' : 'call.ringtoneMuted')} />
    </span>
    <fieldset className="xmimo-call-ringtone" aria-labelledby={id + '-label'} data-xmimo-sound-preview="" disabled={disabled}
      onClickCapture={event => {
        // SegmentedControl emits no change when the current button is activated again.
        if (event.target instanceof Element && event.target.closest('button[role="tab"][aria-selected="true"]:enabled')) previewTone(tone)
      }}>
      <SegmentedControl id={id} label={t('call.ringtone')} value={tone} disabled={disabled}
        options={CALL_TONES.map(value => ({ value, label: t(`call.ringtone.${value}`) }))}
        onChange={selected => {
          onToneChange(selected)
          previewTone(selected)
        }} />
    </fieldset>
  </div>
}

type AudioFields = Pick<CallSettings, 'voiceCallSensitivity' | 'voiceCallPause' | 'voiceCallBargeIn' | 'voiceCallWaitForReply'>
  & { voiceCallRingtone: CallTone; soundEnabled: boolean }

export function CallAudioFields({ value, t, disabled, change, audioFocus, onPreviewRingtone, hide = () => false }: {
  value: AudioFields
  t: Translate
  disabled: boolean
  change: CallSettingsWrites['set']
  audioFocus: AudioFocus
  onPreviewRingtone: RingtoneFieldsProps['onPreviewRingtone']
  hide?(key: Exclude<keyof AudioFields, 'soundEnabled'>): boolean
}) {
  const id = useId()
  return <>
  <div className="xmimo-call-setting-field" hidden={hide('voiceCallSensitivity')} data-call-setting="voiceCallSensitivity">
    <span className="xmimo-call-setting-label"><span>{t('call.sensitivity')}</span>
      <SettingHint label={t('call.sensitivity')} hint={t('call.recognizerHint')} />
    </span>
    <SegmentedControl id={id + '-sensitivity'} label={t('call.sensitivity')} value={value.voiceCallSensitivity}
      options={CALL_SENSITIVITIES.map(item => ({ value: item, label: t(`call.${item}`) }))}
      disabled={disabled} onChange={next => change('voiceCallSensitivity', next)} />
  </div>
  <div className="xmimo-call-setting-field" hidden={hide('voiceCallPause')} data-call-setting="voiceCallPause">
    <span className="xmimo-call-setting-label">{t('call.pause')}</span>
    <SegmentedControl id={id + '-pause'} label={t('call.pause')} value={value.voiceCallPause}
      options={CALL_PAUSES.map(item => ({ value: item, label: t(`call.${item}`) }))}
      disabled={disabled} onChange={next => change('voiceCallPause', next)} />
  </div>
  {!hide('voiceCallRingtone') && <RingtoneField t={t} tone={value.voiceCallRingtone} disabled={disabled} soundEnabled={value.soundEnabled}
    audioFocus={audioFocus} onToneChange={next => change('voiceCallRingtone', next)} onPreviewRingtone={onPreviewRingtone} />}
  {([
    ['voiceCallBargeIn', 'call.bargeIn', 'call.bargeHint'],
    ['voiceCallWaitForReply', 'call.waitForReply', 'call.waitForReplyHint'],
  ] as const).map(([key, label, hint]) => <div key={key} hidden={hide(key)} data-call-setting={key} className="xmimo-call-setting-row">
    <span className="xmimo-call-setting-label"><span>{t(label)}</span><SettingHint label={t(label)} hint={t(hint)} /></span>
    <Switch label={t(label)} checked={value[key]} disabled={disabled} onChange={next => change(key, next)} />
  </div>)}
  </>
}

export function CallSettingsPanel({ scope, t, audioFocus, onPreviewRingtone }: {
  scope: ConfigForm<TtsSettings>; t: Translate
  audioFocus: AudioFocus; onPreviewRingtone: RingtoneFieldsProps['onPreviewRingtone']
}) {
  useClientStyle('call-settings', settingsStyle)
  const snapshot = useSettingsSnapshot(scope)
  const writes = useMemo(() => getCallSettingsWrites(scope), [scope])
  const writeState = useSyncExternalStore(writes.subscribe, writes.getSnapshot, writes.getSnapshot)
  const writable = snapshot.status === 'ready' && snapshot.writable
  useEffect(() => () => { void writes.flush() }, [writes])
  useEffect(() => { if (writable) void writes.flush() }, [writable, writes])
  const saved = resolvedSettingsSnapshot(snapshot)
  if (snapshot.status !== 'ready' || !saved.voiceCallEnabled) return null
  const value = { ...saved, ...writeState.patch }
  return <section className="xmimo-call-settings">
    <CallAppearanceFields value={value} t={t} disabled={!writable} change={writes.set} />
    {value.voiceCallAvatar !== 'whale' && <div className="xmimo-call-setting-row" data-call-setting="voiceCallRandomExpressions">
      <span className="xmimo-call-setting-label"><span>{t('call.randomExpressions')}</span>
        <SettingHint label={t('call.randomExpressions')} hint={t('call.randomExpressionsHint')} />
      </span>
      <Switch label={t('call.randomExpressions')} checked={value.voiceCallRandomExpressions} disabled={!writable} onChange={next => writes.set('voiceCallRandomExpressions', next)} />
    </div>}
    <CallAudioFields value={value} t={t} disabled={!writable} change={writes.set}
      audioFocus={audioFocus} onPreviewRingtone={onPreviewRingtone} />
    {!writable || writeState.pending || writeState.failed ? <p role="status" className="xmimo-call-settings-status">{t(!writable ? 'settings.readOnly' : writeState.pending ? 'settings.saving' : 'settings.failed')}</p> : null}
  </section>
}
