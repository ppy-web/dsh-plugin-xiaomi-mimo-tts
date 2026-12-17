import { useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react'
import { Button, IconFolderOpenOutlineRegular, IconInfoOutlineRegular, IconRefreshOutlineRegular, SegmentedControl, Switch, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../shared.js'
import { CALL_AVATARS, CALL_SENSITIVITIES, type CallAvatarMode, type CallSettings } from '../../types/voice-call.js'
import type { Translate } from '../localization.js'
import { hostRoute } from '../host-route.js'
import { CALL_LIVE2D_DIRECTORY_ROUTE, CALL_LIVE2D_MODELS_ROUTE, TTS_DESKTOP_WRITE_HEADER, TTS_QQ_GROUP_NUMBER } from '../../constants.js'
import { resolvedSettingsSnapshot, useSettingsSnapshot } from './scope.js'
import { getCallSettingsWrites } from './call-settings-writes.js'
import { VoiceReadingSelect } from './voice-reading-select.js'

const AVATAR_LABELS: Record<CallAvatarMode, 'call.avatarWhale' | 'call.avatarLive2dBust' | 'call.avatarLive2dFull'> = {
  whale: 'call.avatarWhale',
  'live2d-bust': 'call.avatarLive2dBust',
  'live2d-full': 'call.avatarLive2dFull',
}
const MODEL_DOWNLOAD_URL = 'https://github.com/ppy-web/dsh-plugin-xiaomi-mimo-tts/raw/bf4fdfa3fa3ee3ed4dec663330c74ab0856aeb0d/assets/live2d/kujira.livliv'
const MODEL_GALLERY_URL = 'https://github.com/livliv-dev/player#meet-the-cast'
type ModelStatus = 'checking' | 'ready' | 'missing' | 'error'

function SettingHint({ label, hint }: { label: string; hint: string }) {
  return <Tooltip label={hint} side="top" maxWidth={228} portal openOnClick>
    <Button variant="ghost" size="sm" className="xmimo-call-info" aria-label={label}>
      <IconInfoOutlineRegular />
    </Button>
  </Tooltip>
}

export function CallSettingsPanel({ scope, t, companion = false }: { scope: ConfigForm<TtsSettings>; t: Translate; companion?: boolean | undefined }) {
  const snapshot = useSettingsSnapshot(scope)
  const writes = useMemo(() => getCallSettingsWrites(scope), [scope])
  const writeState = useSyncExternalStore(writes.subscribe, writes.getSnapshot, writes.getSnapshot)
  const writable = snapshot.status === 'ready' && snapshot.writable
  const [modelStatus, setModelStatus] = useState<ModelStatus>('checking')
  const [models, setModels] = useState<string[]>([])
  const [modelDirectory, setModelDirectory] = useState('~/.dsh-xiaomi-tts/livliv/')
  const [checkingRevision, setCheckingRevision] = useState(0)
  const [installOpen, setInstallOpen] = useState(false)
  const [openingDirectory, setOpeningDirectory] = useState(false)
  const [directoryFailed, setDirectoryFailed] = useState(false)
  const id = useId()
  useEffect(() => () => { void writes.flush() }, [writes])
  useEffect(() => { if (writable) void writes.flush() }, [writable, writes])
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
  if (snapshot.status !== 'ready' || !snapshot.value?.voiceCallEnabled) return null
  const value = { ...resolvedSettingsSnapshot(snapshot), ...writeState.patch }
  const disabled = !writable
  const selectedModel = value.voiceCallModel || models[0] || ''
  const modelMissing = !!value.voiceCallModel && !models.includes(value.voiceCallModel)
  function save<K extends keyof CallSettings>(key: K, next: CallSettings[K]) {
    writes.set(key, next)
  }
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
  return <section className="xmimo-call-settings">
    <p className="xmimo-call-setting-label">
      <span>{t('call.avatar')}</span>
      <SettingHint label={t('call.avatar')} hint={t('call.avatarCredits')} />
    </p>
    {modelStatus === 'ready' ? <SegmentedControl id={id + '-avatar'} label={t('call.avatar')} value={value.voiceCallAvatar}
      options={CALL_AVATARS.map(item => ({ value: item, label: t(AVATAR_LABELS[item]) }))}
      disabled={disabled} onChange={next => save('voiceCallAvatar', next)} /> : <>
      <div className="xmimo-call-avatar-install-row">
        <Button type="button" size="sm" variant="outline" aria-pressed={true} disabled={disabled}
          onClick={() => void save('voiceCallAvatar', 'whale')}>{t('call.avatarWhale')}</Button>
        {modelStatus === 'missing' ? <Button type="button" size="sm" variant="outline"
          aria-expanded={installOpen} aria-controls={id + '-model-install'} onClick={() => setInstallOpen(open => !open)}>{t('call.modelDownload')}</Button>
          : <Button type="button" size="sm" variant="outline" disabled={modelStatus === 'checking'}
            onClick={() => setCheckingRevision(revision => revision + 1)}>{t(modelStatus === 'checking' ? 'call.modelChecking' : 'call.modelRetry')}</Button>}
      </div>
      {modelStatus === 'error' && <p role="status">{t('call.modelCheckFailed')}</p>}
      {installOpen && modelStatus === 'missing' && <div id={id + '-model-install'} className="xmimo-call-model-install">
        <p><a href={MODEL_DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">{t('call.modelDownloadFile')}</a>{t('call.modelInstallSuffix')}</p>
        <Tooltip label={t('call.modelOpenDirectory')} side="top" portal openOnClick>
          <button type="button" className="xmimo-call-model-path" disabled={openingDirectory} onClick={() => void openDirectory()}>
            {modelDirectory}
          </button>
        </Tooltip>
        <p>{t('call.modelQqPrefix')}<Tooltip label={`${t('call.modelQqName')}: ${TTS_QQ_GROUP_NUMBER}`} side="top" portal openOnClick>
          <button type="button" className="xmimo-call-model-qq">{t('call.modelQqName')}</button>
        </Tooltip>{t('call.modelQqSuffix')}</p>
        <div className="xmimo-call-model-actions">
          <a className="xmimo-call-model-gallery" href={MODEL_GALLERY_URL} target="_blank" rel="noopener noreferrer">{t('call.modelGallery')} ↗</a>
          <Button type="button" size="sm" variant="outline" onClick={() => setCheckingRevision(revision => revision + 1)}>{t('call.modelRecheck')}</Button>
        </div>
      </div>}
    </>}
    {modelStatus === 'ready' && <>
      <p className="xmimo-call-setting-label"><span>{t('call.modelSelect')}</span>
        <a className="xmimo-call-model-gallery" href={MODEL_GALLERY_URL} target="_blank" rel="noopener noreferrer">{t('call.modelGallery')} ↗</a>
      </p>
      <div className="xmimo-call-model-select-row">
        <div className="xmimo-call-model-select">
          <VoiceReadingSelect label={t('call.modelSelect')} value={selectedModel} options={models.map(name => ({ id: name, label: name }))}
            fallbackLabel={t('call.modelMissing')} buttonVariant="outline" disabled={disabled} onSelect={name => void save('voiceCallModel', name)} />
        </div>
        <div className="xmimo-call-model-controls">
          <Tooltip label={t('call.modelOpenDirectory')} portal openOnClick><Button type="button" size="sm" variant="ghost"
            aria-label={t('call.modelOpenDirectory')} disabled={openingDirectory} onClick={() => void openDirectory()}><IconFolderOpenOutlineRegular /></Button></Tooltip>
          <Tooltip label={t('call.modelRefresh')} portal openOnClick><Button type="button" size="sm" variant="ghost"
            aria-label={t('call.modelRefresh')} onClick={() => setCheckingRevision(revision => revision + 1)}><IconRefreshOutlineRegular /></Button></Tooltip>
        </div>
      </div>
      {modelMissing && <p role="status">{t('call.modelMissing')}</p>}
    </>}
    {directoryFailed && <p role="status">{t('call.modelOpenDirectoryFailed')}</p>}
    {!companion && <>
      <p>{t('call.sensitivity')}</p>
      <SegmentedControl id={id + '-sensitivity'} label={t('call.sensitivity')} value={value.voiceCallSensitivity}
        options={CALL_SENSITIVITIES.map(item => ({ value: item, label: t(`call.${item}`) }))}
        disabled={disabled} onChange={next => save('voiceCallSensitivity', next)} />
      {([
        ['voiceCallBargeIn', 'call.bargeIn', 'call.bargeHint'],
        ['voiceCallWaitForReply', 'call.waitForReply', 'call.waitForReplyHint'],
      ] as const).map(([key, label, hint]) => <div key={key} className="xmimo-call-setting-row">
        <span className="xmimo-call-setting-label">
          <span>{t(label)}</span>
          <SettingHint label={t(label)} hint={t(hint)} />
        </span>
        <Switch label={t(label)} checked={value[key]} disabled={disabled} onChange={next => void save(key, next)} />
      </div>)}
    </>}
    <p role="status" className="xmimo-call-settings-status">{t(!writable ? 'settings.readOnly' : writeState.pending ? 'settings.saving' : writeState.failed ? 'settings.failed' : companion ? 'call.companionSavedHint' : 'call.savedHint')}</p>
  </section>
}
