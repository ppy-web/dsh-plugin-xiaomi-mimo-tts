import { memo, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { VoiceReadingSelect } from './voice-reading-select.js'
import { usePairingCode } from './passport-pairing.js'
import { passportAsrOptions, passportPresetOptions } from './passport-options.js'
import { FieldInfo } from './controls/field-info.js'
import { useConnectorTabs } from './connector-tabs.js'
import { icon } from '../core-icons.js'
const FiCheck = /*#__PURE__*/ icon([{"viewBox":"0 0 24 24","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[["polyline",{"points":"20 6 9 17 4 12"}]]])
const FiCopy = /*#__PURE__*/ icon([{"viewBox":"0 0 24 24","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[["rect",{"x":"9","y":"9","width":"13","height":"13","rx":"2","ry":"2"}],["path",{"d":"M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"}]]])
const FiKey = /*#__PURE__*/ icon([{"viewBox":"0 0 24 24","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[["path",{"d":"M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"}]]])
const FiLink = /*#__PURE__*/ icon([{"viewBox":"0 0 24 24","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[["path",{"d":"M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"}],["path",{"d":"M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"}]]])
const FiRefreshCw = /*#__PURE__*/ icon([{"viewBox":"0 0 24 24","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[["polyline",{"points":"23 4 23 10 17 10"}],["polyline",{"points":"1 20 1 14 7 14"}],["path",{"d":"M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"}]]])
const FiWifi = /*#__PURE__*/ icon([{"viewBox":"0 0 24 24","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[["path",{"d":"M5 12.55a11 11 0 0 1 14.08 0"}],["path",{"d":"M1.42 9a16 16 0 0 1 21.16 0"}],["path",{"d":"M8.53 16.11a6 6 0 0 1 6.95 0"}],["line",{"x1":"12","y1":"20","x2":"12.01","y2":"20"}]]])
import type { PluginConfigViewProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../shared.js'
import { DEFAULT_PASSPORT_SETTINGS, resolvePassportAsrProvider, PASSPORT_NUMBER_FIELDS, PASSPORT_STATUS_ROUTE, PASSPORT_PRESETS_ROUTE, PASSPORT_DEVICE_ASSET_ROUTE, PASSPORT_SCREEN_ASSET_ROUTE } from '../../types/passport.js'
import type { PassportNumberField, PassportSettings } from '../../types/passport.js'
import type { PassportConnectionStatus, PassportPreset } from '../../types/passport.js'
import { IDLE_PLUGIN_CHANGES } from '../plugin-activity.js'
import type { SnapshotSource } from '../plugin-activity.js'
import type { LocaleKey, Translate } from '../localization.js'
import { savePassportDraft, validatePassportDraft, refreshPassportSession, generatePassportPairingCode } from './passport-draft.js'
import { useSettingsSnapshot, useSettingsTranslation } from './scope.js'
import { hostRoute } from '../host-route.js'
import { PASSPORT_PRESET_PROMPT } from './passport-prompt.js'
import { copyText } from './copy-text.js'
import { passportAsrTestError, requestPassportAsrTest } from './passport-asr-test.js'
import type { PassportAsrTestFailure } from './passport-asr-test.js'
import { extendTranslate } from '../core-localization.js'
import { passportEn, passportZh } from './passport-copy.js'
import { PASSPORT_CLIENT_STYLES } from '../style/passport-styles.js'
import { useClientStyle } from '../style/inject.js'
export interface PassportSettingsProps extends PluginConfigViewProps {
  scope: ConfigForm<PassportSettings>; ttsScope: ConfigForm<TtsSettings>; t: Translate; changes?: SnapshotSource<boolean>; localeRevision?: SnapshotSource<number> | undefined; tokenConfigured?: SnapshotSource<boolean>; guideHref?: string
  connectionStatus?: PassportConnectionStatus; presets?: PassportPreset[]; openHostAsrSettings?: () => void; onDirtyChange?: ((dirty: boolean) => void) | undefined; headerAction?: ReactNode
}
const GROUPS = [
  { id: 'connection', fields: ['host', 'port', 'accessToken', 'deviceId'] }, { id: 'workspace', fields: ['cwd'] },
  { id: 'capture', fields: ['silenceMs', 'minSpeechMs', 'speechThreshold', 'maxRecordingSeconds'] }, { id: 'limits', fields: ['maxReplySeconds', 'requestTimeoutMs'] },
] as const
interface Draft { base: PassportSettings; value: PassportSettings; revision: number }
type RecognitionChoices = PassportConnectionStatus['recognitionChoices']
function DeviceCallout({ part, label, help }: {
  part: 'power' | 'indicator' | 'usb' | 'up' | 'down' | 'ok'
  label: string
  help?: string
}) {
  return <div className={'xmimo-passport-callout xmimo-passport-callout-' + part}
    data-side={part === 'power' || part === 'indicator' || part === 'usb' ? 'left' : 'right'}>
    <strong>{label}</strong>
    {help && <>
      <span>{help}</span>
      <Tooltip label={help} openOnClick portal side="top">
        <Button type="button" variant="ghost" size="sm" aria-label={label + ' · ' + help}>{label}</Button>
      </Tooltip>
    </>}
  </div>
}

const PassportLiveSection = memo(function PassportLiveSection({ scope, hasTokenSource, snapshotStatus, snapshotRevision, changing, connectionStatus, pairingCode, hasToken, t, onMetaChange }: {
  scope: ConfigForm<PassportSettings>; hasTokenSource: boolean; snapshotStatus: string; snapshotRevision: number | undefined; changing: boolean
  connectionStatus?: PassportConnectionStatus | undefined; pairingCode: string; hasToken: boolean; t: Translate; onMetaChange: (configured: boolean, choices: RecognitionChoices) => void
}): ReactElement {
  const [connection, setConnection] = useState<PassportConnectionStatus | undefined>(undefined)
  const [hidden, setHidden] = useState(false)
  const visibleCode = hidden ? '' : pairingCode
  const [copied, setCopied] = useState('')
  const metaRef = useRef<{ configured: boolean | null; choicesKey: string }>({ configured: null, choicesKey: '' })
  const onMetaRef = useRef(onMetaChange)
  onMetaRef.current = onMetaChange
  useEffect(() => {
    if (hasTokenSource || snapshotStatus !== 'ready' || changing) return
    const request = new AbortController(), revision = snapshotRevision
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async (): Promise<void> => {
      try {
        const response = await fetch(hostRoute(PASSPORT_STATUS_ROUTE), { cache: 'no-store', credentials: 'same-origin', signal: request.signal })
        if (!response.ok) throw new Error('passport-status-unavailable')
        const value = await response.json() as PassportConnectionStatus
        if (!request.signal.aborted && scope.getSnapshot().revision === revision && typeof value.configured === 'boolean') {
          setConnection(value)
          const choicesKey = JSON.stringify(value.recognitionChoices ?? [])
          if (metaRef.current.configured !== value.configured || metaRef.current.choicesKey !== choicesKey) {
            metaRef.current = { configured: value.configured, choicesKey }
            onMetaRef.current(value.configured, value.recognitionChoices)
          }
        }
      } catch { if (!request.signal.aborted) setConnection(undefined) }
      if (!request.signal.aborted) timer = setTimeout(() => { void refresh() }, 1000)
    }
    void refresh()
    return () => {
      request.abort()
      clearTimeout(timer)
    }
  }, [scope, hasTokenSource, snapshotStatus, snapshotRevision, changing])
  const status = connectionStatus ?? connection
  const statusKey = status?.error === 'passport-port-in-use' ? 'passport.portInUse'
    : status?.error ? 'passport.listenFailed' : !status ? 'passport.statusLoading'
      : status.sessionError === 'passport-preset-changed' ? 'passport.presetChanged'
        : status.sessionError === 'passport-preset-unavailable' ? 'passport.presetUnavailable'
          : status.sessionError === 'passport-invalid-session-state' ? 'passport.sessionCorrupt'
            : status.sessionError === 'passport-session-unavailable' ? 'passport.sessionFailed'
      : typeof status.servicesReady !== 'boolean' ? 'passport.reloadRequired'
      : !status.servicesReady ? 'passport.servicesWaiting'
        : !status.listening ? 'passport.notListening'
          : ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(status.host) ? 'passport.localOnly'
            : !status.recognitionReady ? 'passport.asrWaiting' : status.connected ? 'passport.deviceConnected' : 'passport.deviceWaiting'
  const statusTone = statusKey === 'passport.deviceConnected' ? 'connected'
    : statusKey === 'passport.deviceWaiting' ? 'waiting' : ['passport.statusLoading', 'passport.notListening'].includes(statusKey) ? 'idle' : 'warning'
  return <>
    <div className="xmimo-passport-transfer">
      <div className="xmimo-passport-ip-field">
        <h4>{t('passport.computerIp')}<FieldInfo label={t('passport.computerIp')} text={t('passport.networkHint')} /></h4>
        {status?.addresses?.length ? <ul className="xmimo-passport-addresses">{status.addresses.map(item => <li key={item.address}>
          <div><strong>{item.address}</strong><span>{item.name}</span></div>
          <Button type="button" variant="outline" size="sm" onClick={() => { void copyText(item.address).then(ok => setCopied(ok ? item.address : 'failed')) }} aria-label={`${t(copied === item.address ? 'passport.copied' : 'passport.copyAddress')} ${item.address}`}>
            {copied === item.address ? <FiCheck aria-hidden="true" /> : <FiCopy aria-hidden="true" />}
            {t(copied === item.address ? 'passport.copied' : 'passport.copyAddress')}</Button>
        </li>)}</ul> : <p className="xmimo-qq-hint">{t('passport.addressUnavailable')}</p>}
        {copied ? <span className="xmimo-passport-copy-feedback" role="status">{t(copied === 'failed' ? 'passport.copyFailed' : 'passport.copied')}</span> : null}
      </div>
      <div className="xmimo-passport-pair-field">
        <h4>{t('passport.codeLabel')}<FieldInfo label={t('passport.codeLabel')} text={t('passport.devScope')} />
          {pairingCode ? <Button type="button" variant="ghost" size="sm" onClick={() => setHidden(value => !value)}>
            {t(hidden ? 'passport.showCode' : 'passport.hideCode')}
          </Button> : null}
        </h4>
        <p className="xmimo-qq-hint">{t(pairingCode ? 'passport.matchCode' : hasToken ? 'passport.codeSaved' : 'passport.codeEmpty')}</p>
        <div className="xmimo-passport-digits" aria-label={t('passport.codeLabel')}>
          {Array.from(visibleCode || (pairingCode ? '••••' : '----'), (digit, index) => <span key={index} aria-hidden="true">{digit === '-' ? '–' : digit}</span>)}
          <span className="xmimo-passport-sr-only">{visibleCode || t(pairingCode ? 'passport.hiddenCode' : hasToken ? 'passport.codeSaved' : 'passport.codeEmpty')}</span>
        </div>
      </div>
    </div>
    <div className="xmimo-passport-overview">
      <figure className="xmimo-passport-device">
        <div className="xmimo-passport-device-art">
          <img width={480} height={739} src={hostRoute(PASSPORT_DEVICE_ASSET_ROUTE)} alt={t('passport.deviceDiagram')} />
          <img className="xmimo-passport-device-screen" src={hostRoute(PASSPORT_SCREEN_ASSET_ROUTE)} alt="" aria-hidden="true" />
          <div className="xmimo-passport-device-reply" aria-label={t('passport.replyText')}>
            <span>{t('passport.replyText')}</span>
            <p>{status?.connected && status.activity?.reply || t('passport.noReply')}</p>
          </div>
        </div>
        <DeviceCallout part="power" label={t('passport.powerButton')} help={t('passport.powerHelp')} />
        <DeviceCallout part="indicator" label={t('passport.indicator')} />
        <DeviceCallout part="usb" label={t('passport.usbPort')} />
        <DeviceCallout part="up" label={t('passport.upButton')} help={t('passport.upHelp')} />
        <DeviceCallout part="down" label={t('passport.downButton')} help={t('passport.downHelp')} />
        <DeviceCallout part="ok" label={t('passport.okButton')} help={t('passport.okHelp')} />
      </figure>
      <div className="xmimo-passport-live">
        <h4>{t('passport.liveStatus')}</h4>
        <div className="xmimo-passport-status" data-tone={statusTone} role="status"> <span className="xmimo-passport-status-dot" aria-hidden="true" /> <span>{t(statusKey)}</span> </div>
        <dl className="xmimo-passport-facts">
          <div><dt>{t('passport.microphone')}</dt><dd>{status?.connected && status.activity ? t(status.activity.microphone === 'open' ? 'passport.micOpen' : 'passport.micMuted') : t('passport.unknown')}</dd></div>
          <div><dt>{t('passport.activity')}</dt><dd>{status?.connected && status.activity ? t(`passport.phase.${status.activity.phase}`) : t('passport.unknown')}</dd></div>
          <div><dt>{t('passport.port')}</dt><dd>{status?.listening ? status.port : '—'}</dd></div>
        </dl>
        <div className="xmimo-passport-live-text"><h5>{t('passport.transcript')}<FieldInfo label={t('passport.transcript')} text={t('passport.textHint')} /></h5><p>{status?.connected && status.activity?.transcript || t('passport.noTranscript')}</p></div>
      </div>
    </div>
  </>
})
const PASSPORT_DICTS = { zh: passportZh, en: passportEn }
export function PassportSettingsPage(props: PassportSettingsProps): ReactElement {
  const baseT = useSettingsTranslation(props.t, props.localeRevision)
  const t = useMemo(() => extendTranslate(baseT, PASSPORT_DICTS), [baseT])
  if (props.view === 'summary') return <>{t('passport.description')}</>
  return <PassportForm {...props} t={t} />
}
function PassportForm({ scope, t, changes = IDLE_PLUGIN_CHANGES, tokenConfigured, connectionStatus, presets, openHostAsrSettings, onDirtyChange, headerAction, guideHref = 'https://ppy-web.github.io/dsh-plugin-xiaomi-mimo-tts/#passport' }: PassportSettingsProps): ReactElement {
  const tabs = useConnectorTabs(t('passport.title'), 'device', [
    { value: 'device', label: t('passport.tabDevice') }, { value: 'speech', label: t('passport.tabSpeech') },
    { value: 'advanced', label: t('passport.tabAdvanced') },
  ], headerAction)
  const id = useId()
  useClientStyle('passport', PASSPORT_CLIENT_STYLES)
  const snapshot = useSettingsSnapshot(scope)
  const changing = useSyncExternalStore(changes.subscribe, changes.getSnapshot, changes.getSnapshot)
  const source = tokenConfigured ?? IDLE_PLUGIN_CHANGES
  const savedToken = useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot)
  const [liveToken, setLiveToken] = useState<{ scope: ConfigForm<PassportSettings> | null; configured: boolean }>({ scope: null, configured: false })
  const [recognitionChoices, setRecognitionChoices] = useState<RecognitionChoices>(undefined)
  const testRequest = useRef<AbortController | null>(null)
  const [asrTest, setAsrTest] = useState<'idle' | 'testing' | 'success' | 'failed'>('idle')
  const [asrTestError, setAsrTestError] = useState<PassportAsrTestFailure | null>(null)
  useEffect(() => () => { testRequest.current?.abort() }, [])
  const [promptCopy, setPromptCopy] = useState<'idle' | 'copied' | 'failed'>('idle')

  const [roster, setRoster] = useState<PassportPreset[] | undefined>(presets)
  const [rosterFailed, setRosterFailed] = useState(false)
  const [rosterVersion, setRosterVersion] = useState(0)
  useEffect(() => {
    if (presets) {
      setRoster(presets)
      return
    }
    if (snapshot.status !== 'ready' || changing) return
    const request = new AbortController()
    setRoster(undefined)
    setRosterFailed(false)
    void fetch(hostRoute(PASSPORT_PRESETS_ROUTE), { cache: 'no-store', credentials: 'same-origin', signal: request.signal })
      .then(async response => {
        if (!response.ok) throw new Error('passport-preset-unavailable')
        const value = await response.json() as { presets: PassportPreset[] }
        if (!Array.isArray(value.presets) || value.presets.some(item => typeof item.id !== 'string')) throw new Error('passport-preset-unavailable')
        if (!request.signal.aborted) setRoster(value.presets)
      }).catch(() => { if (!request.signal.aborted) setRosterFailed(true) })
    return () => request.abort()
  }, [presets, snapshot.status, changing, rosterVersion])
  const hasToken = savedToken || (liveToken.scope === scope && liveToken.configured) || !!snapshot.value?.accessToken
  const [pairingCode, setPairingCode] = usePairingCode(scope, snapshot.revision, hasToken,
    snapshot.status === 'ready' && snapshot.writable && !changing, snapshot.value?.accessToken ?? '')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'renewed' | 'failed'>('idle')
  const accepted = { ...DEFAULT_PASSPORT_SETTINGS, ...snapshot.value, asrProvider: resolvePassportAsrProvider(snapshot.value?.asrProvider), accessToken: snapshot.value?.accessToken ?? '' }
  const value = draft?.value ?? accepted
  const disabled = snapshot.status !== 'ready' || !snapshot.writable || changing || state === 'saving'
  const dirty = draft !== null && Object.keys(DEFAULT_PASSPORT_SETTINGS).some(field => draft.base[field as keyof PassportSettings] !== value[field as keyof PassportSettings])
  useEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])
  const conflict = draft !== null && draft.revision !== snapshot.revision
  const invalid = validatePassportDraft(value, hasToken)
  const knownPreset = !value.agentPreset || roster?.some(item => item.id === value.agentPreset && !item.unavailable)
  const edit = (field: keyof PassportSettings, next: string | number): void => {
    if (disabled || snapshot.revision === undefined) return
    const revision = snapshot.revision
    setDraft(previous => ({ base: previous?.base ?? accepted, revision: previous?.revision ?? revision, value: { ...(previous?.value ?? accepted), [field]: next } }))
    setState('idle')
    if (field === 'asrProvider') {
      testRequest.current?.abort()
      testRequest.current = null
      setAsrTest('idle')
      setAsrTestError(null)
    }
  }
  const testAsr = async (): Promise<void> => {
    if (testRequest.current) return
    const request = new AbortController()
    testRequest.current = request
    setAsrTest('testing')
    setAsrTestError(null)
    try {
      const error = await requestPassportAsrTest(value.asrProvider, request.signal)
      if (!request.signal.aborted) {
        setAsrTestError(error)
        setAsrTest(error ? 'failed' : 'success')
      }
    } catch { if (!request.signal.aborted) {
      setAsrTestError({ code: 'passport-asr-network-failed' })
      setAsrTest('failed')
    } }
    finally { if (testRequest.current === request) testRequest.current = null }
  }
  const save = async (): Promise<void> => {
    if (!draft || disabled || !dirty || conflict || invalid) return
    setState('saving')
    try {
      await savePassportDraft(scope, draft.base, draft.value, draft.revision, hasToken)
      if (draft.value.accessToken !== draft.base.accessToken) setPairingCode(/^\d{4}$/u.test(draft.value.accessToken) ? draft.value.accessToken : '')
      if (draft.value.accessToken) setLiveToken({ scope, configured: true })
      setDraft(null)
      setState('saved')
    } catch { setState('failed') }
  }
  const quickConnect = async (): Promise<void> => {
    if (disabled || conflict || snapshot.revision === undefined) return
    const code = generatePassportPairingCode()
    const next = { ...value, host: '0.0.0.0', accessToken: code }
    if (validatePassportDraft(next, true) !== null) {
      setState('failed')
      return
    }
    setState('saving')
    try {
      await savePassportDraft(scope, draft?.base ?? accepted, next, draft?.revision ?? snapshot.revision, hasToken)
      setDraft(null)
      setLiveToken({ scope, configured: true })
      setPairingCode(code)
      setState('saved')
    } catch { setState('failed') }
  }
  const renewSession = async (): Promise<void> => {
    if (disabled || conflict || invalid || !roster || !knownPreset || snapshot.revision === undefined) return
    setState('saving')
    try {
      await refreshPassportSession(scope, draft?.base ?? accepted, value, draft?.revision ?? snapshot.revision, roster, hasToken)
      if (value.accessToken !== (draft?.base ?? accepted).accessToken) setPairingCode(/^\d{4}$/u.test(value.accessToken) ? value.accessToken : '')
      if (value.accessToken) setLiveToken({ scope, configured: true })
      setDraft(null)
      setState('renewed')
    } catch { setState('failed') }
  }
  const activeChoices = connectionStatus?.recognitionChoices ?? recognitionChoices
  if (snapshot.status !== 'ready') return <p role="status">{t(snapshot.status === 'loading' ? 'passport.loading' : 'passport.unavailable')}</p>
  return <form noValidate className="xmimo-ui-scope xmimo-qq-settings xmimo-passport-settings" aria-label={t('passport.title')} onSubmit={event => {
    event.preventDefault()
    void save()
  }}>
    {tabs.bar}
    {changing ? <p role="status">{t('plugin.changing')}</p> : null}
    <div {...tabs.panel('device')}>
      <section className="xmimo-passport-quick" aria-labelledby={`${id}-quick`}>
        <div className="xmimo-passport-heading">
          <h4 id={`${id}-quick`}>{t('passport.quickTitle')}<FieldInfo label={t('passport.quickTitle')} text={t('passport.quickHint') + ' ' + t('passport.requirements')} /></h4>
          <Button type="button" variant="primary" size="sm" disabled={disabled || conflict} onClick={() => { void quickConnect() }}>
            {pairingCode ? <FiRefreshCw aria-hidden="true" /> : <FiLink aria-hidden="true" />}
            {t(state === 'saving' ? 'settings.saving' : 'passport.quickEnable')}
          </Button>
        </div>
        <PassportLiveSection
          scope={scope}
          hasTokenSource={tokenConfigured !== undefined}
          snapshotStatus={snapshot.status}
          snapshotRevision={snapshot.revision}
          changing={changing}
          connectionStatus={connectionStatus}
          pairingCode={pairingCode}
          hasToken={hasToken}
          t={t}
          onMetaChange={(configured, choices) => {
            setLiveToken({ scope, configured })
            setRecognitionChoices(choices)
          }}
        />
        <a className="xmimo-passport-guide" href={guideHref} target={guideHref.startsWith('#') ? undefined : '_blank'} rel={guideHref.startsWith('#') ? undefined : 'noopener noreferrer'}>{t('passport.guide')} ↗</a>
      </section>
    </div>
    <div {...tabs.panel('speech')}>
      <div className="xmimo-passport-options">
        <section aria-labelledby={`${id}-preset`}>
          <h4 id={`${id}-preset`}>{t('passport.session')}<FieldInfo label={t('passport.session')} text={t('passport.sessionHint') + ' ' + t('passport.agentPresetHint')} /></h4>
          <div className="xmimo-qq-field">
            <label htmlFor={`${id}-agentPreset`}>{t('passport.agentPreset')}</label>
            <div className="xmimo-passport-control-row">
              <VoiceReadingSelect id={`${id}-agentPreset`} label={t('passport.agentPreset')}
                buttonVariant="outline" size="md" align="start" rootClassName="xmimo-passport-select" minWidthFromAnchor
                value={value.agentPreset} disabled={disabled || !roster}
                options={passportPresetOptions(value.agentPreset, roster, t)} onSelect={next => edit('agentPreset', next)} />
              <Tooltip label={t('passport.reloadPresets')} side="top" portal>
                <Button type="button" variant="ghost" size="sm" disabled={disabled} aria-label={t('passport.reloadPresets')}
                  onClick={() => setRosterVersion(version => version + 1)}><FiRefreshCw aria-hidden="true" /></Button>
              </Tooltip>
            </div>
          </div>
          <div className="xmimo-passport-option-actions">
            <div className="xmimo-passport-prompt-action">
              <Button type="button" variant="outline" size="sm" onClick={() => { void copyText(PASSPORT_PRESET_PROMPT).then(success => setPromptCopy(success ? 'copied' : 'failed')) }}><FiCopy aria-hidden="true" />{t('passport.copyPrompt')}</Button>
              <FieldInfo label={t('passport.copyPrompt')} text={t('passport.promptAfter')} />
            </div>
            <Button type="button" variant="outline" size="sm" disabled={disabled || conflict || !!invalid || !roster || !knownPreset} onClick={() => { void renewSession() }}><FiRefreshCw aria-hidden="true" />{t(state === 'saving' ? 'settings.saving' : 'passport.newSession')}</Button>
          </div>
          <span className="xmimo-passport-option-feedback" role="status">{promptCopy === 'idle' ? '' : t(promptCopy === 'copied' ? 'passport.copied' : 'passport.promptCopyFailed')}</span>
          <p role="status" className="xmimo-qq-hint">{rosterFailed ? t('passport.presetsFailed') : !roster ? t('passport.presetsLoading')
            : !knownPreset ? t('passport.presetUnavailable') : state === 'renewed' ? t('passport.sessionRenewed') : ''}</p>
        </section>
        <section aria-labelledby={`${id}-recognition`}>
          <h4 id={`${id}-recognition`}>{t('passport.asrProvider')}<FieldInfo label={t('passport.asrProvider')} text={t('passport.asrSectionHint') + ' ' + t('passport.asrHostHint')} /></h4>
          <div className="xmimo-qq-field">
            <label htmlFor={`${id}-asr`}>{t('passport.asrService')}</label>
            <VoiceReadingSelect id={`${id}-asr`} label={t('passport.asrService')}
              buttonVariant="outline" size="md" align="start" rootClassName="xmimo-passport-select" minWidthFromAnchor
              value={value.asrProvider} disabled={disabled}
              options={passportAsrOptions(value.asrProvider, activeChoices, t)} onSelect={next => edit('asrProvider', next)} />
            <div className="xmimo-passport-option-actions">
              {openHostAsrSettings ? <Button type="button" variant="outline" size="sm" onClick={openHostAsrSettings}><FiKey aria-hidden="true" />{t('passport.configureHostAsr')}</Button> : null}
              <div className="xmimo-passport-prompt-action">
                <Button type="button" variant="outline" size="sm" disabled={changing || asrTest === 'testing'} onClick={() => { void testAsr() }}><FiWifi aria-hidden="true" />{t(asrTest === 'testing' ? 'passport.asrTesting' : 'passport.asrTest')}</Button>
                <FieldInfo label={t('passport.asrTest')} text={t('passport.asrTestHint')} />
              </div>
            </div>
            <small role="status">{asrTest === 'success' ? t('passport.asrTestSuccess') : asrTest === 'failed' && asrTestError ? passportAsrTestError(asrTestError, t) : ''}</small>
          </div>
        </section>
      </div>
    </div>
    <div {...tabs.panel('advanced')}>
      {GROUPS.map(group => <section key={group.id} aria-labelledby={`${id}-${group.id}`}>
        <h4 id={`${id}-${group.id}`}>{t(`passport.${group.id}`)}<FieldInfo label={t(`passport.${group.id}`)} text={t(`passport.${group.id}Hint`)} /></h4>
        <div className="xmimo-qq-grid">
          {group.fields.map(field => {
            const numeric = field in PASSPORT_NUMBER_FIELDS
            const range = numeric ? PASSPORT_NUMBER_FIELDS[field as PassportNumberField] : undefined
            const fieldId = `${id}-${field}`
            const label = t(`passport.${field}`)
            return <div className="xmimo-qq-field" key={field}>
              <div className="xmimo-connector-label"><label htmlFor={fieldId}>{label}</label><FieldInfo label={label} text={t(`passport.${field}Hint` as LocaleKey)} /></div>
              <input id={fieldId} name={field} type={numeric ? 'number' : field === 'accessToken' ? 'password' : 'text'}
                autoComplete="off" spellCheck={false} disabled={disabled} required={field === 'host' || (field === 'accessToken' && !hasToken)}
                min={range?.min} max={range?.max} step={range?.step} minLength={field === 'accessToken' ? 4 : undefined} maxLength={field === 'accessToken' ? 192 : undefined}
                placeholder={field === 'accessToken' && hasToken ? t('passport.tokenSaved') : undefined}
                aria-invalid={dirty && invalid === field ? true : undefined}
                value={typeof value[field] === 'number' && Number.isNaN(value[field]) ? '' : value[field]}
                onChange={event => edit(field, numeric ? event.currentTarget.valueAsNumber : event.currentTarget.value)} />
            </div>
          })}
        </div>
        {group.id === 'connection' && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(value.host) ? <p className="xmimo-qq-hint" role="note">{t('passport.loopback')}</p> : null}
      </section>)}
    </div>
    <div className="xmimo-tts-card-footer xmimo-qq-footer"><div className="xmimo-tts-card-actions">
      <span role="status">{!snapshot.writable ? t('settings.readOnly') : conflict ? t('whale.conflict')
        : dirty && invalid ? `${t('passport.error')}${t(`passport.${invalid}`)}` : state === 'failed' ? t('settings.failed') : state === 'saved' && !dirty ? t('settings.saved') : ''}</span>
      <div className="xmimo-tts-card-action-buttons">
        <FieldInfo label={t('settings.save')} text={t('passport.savedHint')} />
        <Button type="button" variant="outline" size="sm" disabled={!draft || state === 'saving'} onClick={() => {
          setDraft(null)
          setState('idle')
        }}>{t('settings.discard')}</Button>
        <Button type="submit" variant="primary" size="sm" className="xmimo-tts-save" disabled={disabled || !dirty || conflict || invalid !== null}>{t(state === 'saving' ? 'settings.saving' : 'settings.save')}</Button>
      </div>
    </div></div>
  </form>
}
