import { useClientStyle } from '../style/inject.js'
import openApiStyle from '../style/open-api.css?raw'
import { useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react'
import { Button, CodeBlock, Tag, Tooltip, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  RiArrowDownSLine,
  RiArrowRightSLine,
  RiCheckLine,
  RiDeleteBin6Line,
  RiEyeLine,
  RiEyeOffLine,
  RiFileCopyLine,
  RiFileTextLine,
  RiKey2Line,
  RiLink,
  RiRefreshLine,
  RiSparkling2Line,
  RiTerminalBoxLine,
} from '../icons.js'
import { DEFAULT_PASSPORT_SETTINGS, PASSPORT_STATUS_ROUTE, PASSPORT_TOKEN_COPY_ROUTE, type PassportConnectionStatus } from '../../types/passport.js'
import { TTS_CAPABILITIES_ROUTE, TTS_DESKTOP_WRITE_HEADER } from '../shared.js'
import { hostRoute } from '../host-route.js'
import type { Translate } from '../localization.js'
import type { ApiKeyStatus } from './api-key-state.js'
import { copyText } from './copy-text.js'
import { SettingFieldHeading } from './field-heading.js'
import { WorkbenchInput } from './controls/workbench-input.js'
import { FieldInfo } from './controls/field-info.js'
import { useSettingsSearch } from './settings-search-context.js'
import {
  OPEN_API_CAPABILITIES,
  buildCapabilityCurl,
  buildOpenApiAgentPrompt,
  buildOpenApiDocs,
  buildPassportAgentPrompt,
  resolvePassportHealthUrl,
  type OpenApiCapabilityId,
  type OpenApiCopyContext,
  type OpenApiLocale,
  type OpenApiScope,
} from './open-api-catalog.js'
import { OpenApiPreviewModal, type OpenApiPreviewMode } from './open-api-preview-modal.js'

export interface OpenApiSettingsProps {
  t: Translate
  writable: boolean
  status: ApiKeyStatus
  value: string
  pendingClear: boolean
  lastSavedToken: string
  onChange: (value: string) => void
  onClear: () => void
  voiceCallEnabled?: boolean | undefined
  voiceCallExternal?: boolean | undefined
  onOpenCallSettings?: (() => void) | undefined
  onOpenStudio?: (() => void) | undefined
  onOpenPassportSettings?: (() => void) | undefined
}

type CopyKind =
  | 'idle'
  | 'endpoint'
  | 'token'
  | 'snippet'
  | 'docs'
  | 'agentPrompt'
  | 'passportUrl'
  | 'passportHealth'
  | 'passportConfig'
  | 'passportPrompt'
  | 'passportCurl'
  | 'failed'
  | `cap-url:${string}`
  | `cap-info:${OpenApiCapabilityId}`
  | `cap-prompt:${OpenApiCapabilityId}`
  | `cap-curl:${OpenApiCapabilityId}`

const CAPABILITY_TAG_TONES: Record<OpenApiCapabilityId, TagTone> = {
  capabilities: 'neutral',
  'open-synthesize': 'info',
  'export-audio': 'info',
  'open-studio': 'solid',
  calls: 'warning',
}

export function generateOpenApiToken(): string {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

export function resolveOpenApiBaseUrl(): string {
  const route = hostRoute(TTS_CAPABILITIES_ROUTE).replace(/\/capabilities$/u, '')
  return typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null' ? `${window.location.origin}${route}` : route
}

export function buildOpenApiQuickSnippet(baseUrl: string, token: string): string {
  return `# DSH TTS OpenAPI\ncurl -H "Authorization: Bearer ${token.trim() || '<openApiToken>'}" "${baseUrl.replace(/\/+$/u, '')}/capabilities"`
}

export function resolvePassportSynthesizeUrl(status?: Pick<PassportConnectionStatus, 'host' | 'port'> | null): string {
  const rawHost = status?.host?.trim() || ''
  const host = !rawHost || rawHost === '0.0.0.0' || rawHost === '::' ? '127.0.0.1' : rawHost
  const port = status?.port ?? DEFAULT_PASSPORT_SETTINGS.port
  return `http://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${port}/api/synthesize`
}

export function buildPassportSynthesizeHttpConfig(url: string, lanAddress?: string, token?: string): string {
  const normalizedUrl = url.replace(/\/+$/u, '')
  const lines = [
    `地址: ${normalizedUrl}`,
    '方法: POST',
    `请求头: Authorization: Bearer ${token?.trim() || '<AI Passport 访问令牌>'}`,
    '请求体: {"text": "{text}", "format": "wav"}',
    '音频字段: 留空',
  ]
  if (/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::(\d+))?(?:\/|$)/iu.test(normalizedUrl)) {
    const port = normalizedUrl.match(/^https?:\/\/[^/:]+:(\d+)/iu)?.[1] ?? String(DEFAULT_PASSPORT_SETTINGS.port)
    lines.push(lanAddress?.trim() ? `局域网参考: http://${lanAddress.trim()}:${port}/api/synthesize` : '提示: 仅本机访问可用 127.0.0.1；如需局域网其他设备访问，请将 AI Passport 监听地址设为 0.0.0.0 并替换为电脑局域网 IP')
  }
  return lines.join('\n')
}

export function buildPassportSynthesizeCurl(url: string, token?: string): string {
  return `curl -X POST "${url.replace(/\/+$/u, '')}" -H "Authorization: Bearer ${token?.trim() || '<AI Passport 访问令牌>'}" -H "Content-Type: application/json" -d "{\\"text\\":\\"测试语音\\",\\"format\\":\\"wav\\"}" --output speech.wav`
}

async function fetchPassportCopyToken(): Promise<string> {
  try {
    const response = await fetch(hostRoute(PASSPORT_TOKEN_COPY_ROUTE), { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { [TTS_DESKTOP_WRITE_HEADER]: '1' } })
    if (!response.ok) return ''
    const body = await response.json() as { token?: unknown }
    return typeof body.token === 'string' ? body.token.trim() : ''
  } catch {
    return ''
  }
}

export function OpenApiSettings({
  t,
  writable,
  status,
  value,
  pendingClear,
  lastSavedToken,
  onChange,
  onClear,
  voiceCallEnabled,
  voiceCallExternal,
  onOpenCallSettings,
  onOpenStudio,
  onOpenPassportSettings,
}: OpenApiSettingsProps): ReactElement {
  useClientStyle('open-api', openApiStyle)
  const { hide } = useSettingsSearch()
  const inputId = useId()
  const hintId = useId()
  const passportHintId = useId()
  const passportHealthId = useId()
  const copyTimerRef = useRef<number | null>(null)
  const [revealed, setRevealed] = useState(false)
  const [copied, setCopied] = useState<CopyKind>('idle')
  const [expanded, setExpanded] = useState<Partial<Record<OpenApiCapabilityId, boolean>>>({})
  const [previewState, setPreviewState] = useState<{ open: boolean; mode: OpenApiPreviewMode; scope: OpenApiScope }>({ open: false, mode: 'prompt', scope: 'all' })
  const [passportStatus, setPassportStatus] = useState<PassportConnectionStatus | null>(null)
  const [passportPhase, setPassportPhase] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [passportRefresh, setPassportRefresh] = useState(0)

  useEffect(() => {
    const request = new AbortController()
    setPassportPhase('loading')
    void fetch(hostRoute(PASSPORT_STATUS_ROUTE), { cache: 'no-store', credentials: 'same-origin', signal: request.signal })
      .then(async response => {
        if (!response.ok) throw new Error('passport-status-unavailable')
        const body = await response.json() as PassportConnectionStatus
        if (typeof body.configured !== 'boolean') throw new Error('passport-status-unavailable')
        if (!request.signal.aborted) {
          setPassportStatus(body)
          setPassportPhase('ready')
        }
      })
      .catch(() => {
        if (!request.signal.aborted) {
          setPassportStatus(null)
          setPassportPhase('unavailable')
        }
      })
    return () => request.abort()
  }, [passportRefresh])

  useEffect(() => () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = null
    }
  }, [])

  const locale: OpenApiLocale = t('locale.lang') === 'zh' ? 'zh' : 'en'
  const hasDraft = value.trim().length > 0
  const savedConfigured = status === 'recognized'
  const copyableToken = hasDraft ? value.trim() : pendingClear ? '' : lastSavedToken
  const endpointUrl = resolveOpenApiBaseUrl()
  const passportUrl = resolvePassportSynthesizeUrl(passportStatus)
  const passportHealthUrl = resolvePassportHealthUrl(passportStatus)
  const passportLan = passportStatus?.addresses?.[0]?.address
  const passportListening = passportPhase === 'ready' && !!passportStatus?.listening
  const callsAuthorized = voiceCallEnabled === undefined && voiceCallExternal === undefined
    ? undefined
    : Boolean(voiceCallEnabled && voiceCallExternal)

  const copyContext = useMemo<OpenApiCopyContext>(() => ({
    baseUrl: endpointUrl,
    token: copyableToken,
    locale,
    ...(callsAuthorized === undefined ? {} : { callsEnabled: callsAuthorized }),
    passport: {
      url: passportUrl,
      listening: passportListening,
      ...(passportLan ? { lanAddress: passportLan } : {}),
    },
  }), [endpointUrl, copyableToken, locale, callsAuthorized, passportUrl, passportListening, passportLan])

  const badgeKey = pendingClear ? 'settings.openApiPendingClear' : hasDraft ? 'settings.openApiPendingSave'
    : status === 'loading' ? 'settings.openApiStatusLoading' : savedConfigured ? 'settings.openApiStatusEnabled'
      : status === 'unavailable' ? 'settings.openApiStatusUnavailable' : 'settings.openApiStatusDisabled'
  const badgeTone = pendingClear || hasDraft ? 'pending' : savedConfigured ? 'enabled' : 'disabled'
  const passportBadgeKey = passportPhase === 'loading' ? 'settings.openApiStatusLoading'
    : passportPhase === 'unavailable' ? 'settings.openApiStatusUnavailable'
      : passportListening ? 'settings.passportApiStatusListening' : 'settings.passportApiStatusStopped'
  const passportHint = passportPhase === 'ready'
    ? t('settings.passportApiHint') + ' ' + t(passportListening ? 'settings.passportApiListeningHint' : 'settings.passportApiStoppedHint')
    : t('settings.passportApiHint')
  const revealLabel = t(revealed ? 'settings.openApiHideToken' : 'settings.openApiShowToken')

  const setCopiedWithReset = (kind: CopyKind): void => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = null
    }
    setCopied(kind)
    if (kind !== 'idle' && kind !== 'failed') {
      copyTimerRef.current = window.setTimeout(() => {
        setCopied('idle')
        copyTimerRef.current = null
      }, 2200)
    }
  }

  const triggerCopy = (kind: Exclude<CopyKind, 'idle' | 'failed'>, text: string): void => {
    void copyText(text).then(ok => setCopiedWithReset(ok ? kind : 'failed'))
  }

  const triggerPassportCopy = (kind: 'passportConfig' | 'passportPrompt' | 'passportCurl', build: (token: string) => string): void => {
    void fetchPassportCopyToken().then(token => copyText(build(token))).then(ok => setCopiedWithReset(ok ? kind : 'failed'))
  }

  const triggerFullCopy = (kind: 'docs' | 'agentPrompt'): void => {
    void (passportListening ? fetchPassportCopyToken() : Promise.resolve('')).then(passportToken => {
      const ctxWithPassport: OpenApiCopyContext = {
        ...copyContext,
        ...(copyContext.passport ? { passport: { ...copyContext.passport, ...(passportToken ? { token: passportToken } : {}) } } : {}),
      }
      const text = kind === 'docs' ? buildOpenApiDocs(ctxWithPassport, 'all') : buildOpenApiAgentPrompt(ctxWithPassport, 'all')
      return copyText(text)
    }).then(ok => setCopiedWithReset(ok ? kind : 'failed'))
  }

  const toggleDetails = (id: OpenApiCapabilityId): void => {
    setExpanded(current => ({ ...current, [id]: !current[id] }))
  }

  const endpointRow = (id: string, label: string, url: string, kind: 'endpoint' | 'passportUrl' | 'passportHealth') => (
    <div className="xmimo-tts-open-api-endpoint">
      <small id={id}>{label}</small>
      <Tooltip label={t('settings.openApiCopyEndpointHint')} side="top" openOnClick portal>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="xmimo-tts-open-api-endpoint-copy"
          aria-label={t('settings.openApiCopyEndpointHint') + ' ' + url}
          onClick={() => triggerCopy(kind, url)}
        >
          <code>{url}</code>
          {copied === kind ? <RiCheckLine size={13} aria-hidden="true" /> : <RiFileCopyLine size={13} aria-hidden="true" />}
          {copied === kind ? <span role="status">{t('settings.openApiCopied')}</span> : null}
        </Button>
      </Tooltip>
    </div>
  )

  return (
    <section className="xmimo-tts-format xmimo-tts-open-api" aria-label={t('settings.openApiTitle')} hidden={hide('openApi')}>
      <SettingFieldHeading
        label={t('settings.openApiTitle')}
        resettable={false}
        disabled={!writable}
        suffix={<>
          <FieldInfo label={t('settings.openApiTitle')} text={t('settings.openApiHint')} />
          <span className={`xmimo-tts-open-api-badge xmimo-tts-open-api-badge-${badgeTone}`} role="status">{t(badgeKey)}</span>
        </>}
      />
      <div className="xmimo-tts-open-api-grid">
        <div className="xmimo-tts-open-api-main">
          <div className="xmimo-tts-open-api-input-wrap">
            <WorkbenchInput
              icon={<RiKey2Line size={16} aria-hidden="true" />}
              id={inputId}
              type="text"
              value={value}
              name="xmimo-tts-open-api-credential"
              className={revealed ? '' : 'xmimo-work-secret-input'}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-label={t('settings.openApiTokenLabel')}
              aria-describedby={hintId}
              data-1p-ignore="true"
              data-bwignore="true"
              data-lpignore="true"
              data-form-type="other"
              placeholder={t(pendingClear ? 'settings.openApiPendingClearPlaceholder' : savedConfigured ? 'settings.openApiConfiguredPlaceholder' : 'settings.openApiPlaceholder')}
              disabled={!writable}
              onChange={event => {
                onChange(event.target.value)
                setCopiedWithReset('idle')
              }}
            />
            <Tooltip label={revealLabel} side="top" openOnClick portal>
              <Button
                variant="ghost"
                size="sm"
                type="button"
                className="xmimo-tts-open-api-eye"
                aria-label={revealLabel}
                disabled={!writable}
                onClick={() => setRevealed(current => !current)}
              >
                {revealed ? <RiEyeOffLine size={15} aria-hidden="true" /> : <RiEyeLine size={15} aria-hidden="true" />}
              </Button>
            </Tooltip>
          </div>
          {endpointRow(hintId, t('settings.openApiEndpointLabel'), endpointUrl, 'endpoint')}
        </div>
        <div className="xmimo-tts-open-api-side">
          <div className="xmimo-tts-open-api-actions">
            <Button type="button" variant="outline" size="sm" disabled={!writable} onClick={() => {
              onChange(generateOpenApiToken())
              setRevealed(true)
              setCopiedWithReset('idle')
            }}>
              <RiKey2Line size={14} aria-hidden="true" /><span>{t('settings.openApiGenerate')}</span>
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={!writable || (!savedConfigured && !hasDraft)} onClick={() => {
              onClear()
              setCopiedWithReset('idle')
            }}>
              <RiDeleteBin6Line size={14} aria-hidden="true" /><span>{t('settings.openApiClear')}</span>
            </Button>
          </div>
          <div className="xmimo-tts-open-api-copy-actions">
            <Tooltip label={t(copyableToken ? 'settings.openApiCopyTokenHint' : 'settings.openApiCopyTokenDisabledHint')} side="top" openOnClick portal>
              <Button type="button" variant="ghost" size="sm" aria-disabled={!copyableToken} onClick={() => {
                if (copyableToken) triggerCopy('token', copyableToken)
              }}>
                {copied === 'token' ? <RiCheckLine size={14} aria-hidden="true" /> : <RiFileCopyLine size={14} aria-hidden="true" />}
                <span>{t(copied === 'token' ? 'settings.openApiCopied' : 'settings.openApiCopyToken')}</span>
              </Button>
            </Tooltip>
            <Button type="button" variant="ghost" size="sm" onClick={() => triggerCopy('snippet', buildOpenApiQuickSnippet(endpointUrl, copyableToken))}>
              {copied === 'snippet' ? <RiCheckLine size={14} aria-hidden="true" /> : <RiTerminalBoxLine size={14} aria-hidden="true" />}
              <span>{t(copied === 'snippet' ? 'settings.openApiCopied' : 'settings.openApiCopySnippet')}</span>
            </Button>
          </div>
        </div>
      </div>

      <div className="xmimo-tts-open-api-quick-bar">
        <Tooltip label={t('settings.openApiCopyAgentPromptHint')} side="top" openOnClick portal>
          <Button type="button" variant="outline" size="sm" onClick={() => triggerFullCopy('agentPrompt')}>
            {copied === 'agentPrompt' ? <RiCheckLine size={14} aria-hidden="true" /> : <RiSparkling2Line size={14} aria-hidden="true" />}
            <span>{t(copied === 'agentPrompt' ? 'settings.openApiCopied' : 'settings.openApiCopyAgentPrompt')}</span>
          </Button>
        </Tooltip>
        <Tooltip label={t('settings.openApiCopyDocsHint')} side="top" openOnClick portal>
          <Button type="button" variant="ghost" size="sm" onClick={() => triggerFullCopy('docs')}>
            {copied === 'docs' ? <RiCheckLine size={14} aria-hidden="true" /> : <RiFileTextLine size={14} aria-hidden="true" />}
            <span>{t(copied === 'docs' ? 'settings.openApiCopied' : 'settings.openApiCopyDocs')}</span>
          </Button>
        </Tooltip>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setPreviewState({ open: true, mode: 'prompt', scope: 'all' })}
        >
          <RiEyeLine size={14} aria-hidden="true" />
          <span>{t('settings.openApiPreview')}</span>
        </Button>
      </div>

      <div className="xmimo-tts-open-api-caps" aria-label={t('settings.openApiCapabilitiesTitle')}>
        <SettingFieldHeading
          label={t('settings.openApiCapabilitiesTitle')}
          resettable={false}
          disabled={!writable}
          suffix={<>
            <FieldInfo label={t('settings.openApiCapabilitiesTitle')} text={t('settings.openApiCapabilitiesHint')} />
            <Tag tone="neutral">{t('settings.openApiCapabilitiesCount').replace('{count}', String(OPEN_API_CAPABILITIES.length))}</Tag>
          </>}
        />
        <ul className="xmimo-tts-open-api-cap-list">
          {OPEN_API_CAPABILITIES.map(item => {
            const isExpanded = Boolean(expanded[item.id])
            const infoCopyKind = `cap-info:${item.id}` as const
            const promptCopyKind = `cap-prompt:${item.id}` as const
            const curlCopyKind = `cap-curl:${item.id}` as const
            const capCurl = buildCapabilityCurl(item.id, copyContext)
            return (
              <li key={item.id} className="xmimo-tts-open-api-cap-item">
                <div className="xmimo-tts-open-api-cap-head">
                  <div className="xmimo-tts-open-api-cap-title-group">
                    <strong>{t(item.titleKey)}</strong>
                    <Tag tone={CAPABILITY_TAG_TONES[item.id]}>{t(item.badgeKey)}</Tag>
                    <FieldInfo label={t(item.titleKey)} text={t(item.hintKey)} />
                    {item.id === 'calls' && callsAuthorized !== undefined ? (
                      <Tag tone={callsAuthorized ? 'success' : 'warning'}>
                        {t(callsAuthorized ? 'settings.openApiCallsAuthorized' : 'settings.openApiCallsNeedsSetup')}
                      </Tag>
                    ) : null}
                  </div>
                  <div className="xmimo-tts-open-api-cap-links">
                    {item.id === 'calls' && callsAuthorized === false && onOpenCallSettings ? (
                      <Button type="button" variant="ghost" size="sm" onClick={onOpenCallSettings}>
                        {t('settings.openApiCallsGoEnable')}
                      </Button>
                    ) : null}
                    {item.id === 'open-studio' && onOpenStudio ? (
                      <Button type="button" variant="ghost" size="sm" onClick={onOpenStudio}>
                        {t('settings.openApiOpenStudio')}
                      </Button>
                    ) : null}
                  </div>
                </div>
                <p className="xmimo-tts-open-api-cap-summary">{t(item.summaryKey)}</p>
                <div className="xmimo-tts-open-api-cap-foot">
                  <div className="xmimo-tts-open-api-cap-routes">
                    {item.routes.map(route => {
                      const routeKey = `${item.id}:${route.method}:${route.pathSuffix}`
                      const urlCopyKind = `cap-url:${routeKey}` as const
                      const fullUrl = `${endpointUrl.replace(/\/+$/u, '')}${route.pathSuffix}`
                      const authText = t(route.auth === 'signed-url' ? 'settings.openApiCapAuthSigned' : 'settings.openApiCapAuthBearer')
                      return (
                        <Tooltip key={routeKey} label={`${t('settings.openApiCapPathCopyHint')} · ${authText}`} side="top" openOnClick portal>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="xmimo-tts-open-api-route-chip"
                            aria-label={`${route.method} ${fullUrl} ${t('settings.openApiCapPathCopyHint')}`}
                            onClick={() => triggerCopy(urlCopyKind, fullUrl)}
                          >
                            <Tag tone={route.method.includes('POST') ? 'info' : 'neutral'}>{route.method}</Tag>
                            <code>{route.pathSuffix}</code>
                            {copied === urlCopyKind ? <RiCheckLine size={12} aria-hidden="true" /> : <RiFileCopyLine size={12} aria-hidden="true" />}
                          </Button>
                        </Tooltip>
                      )
                    })}
                  </div>
                  <div className="xmimo-tts-open-api-cap-actions">
                    <Button type="button" variant="ghost" size="sm" onClick={() => triggerCopy(infoCopyKind, buildOpenApiDocs(copyContext, item.id))}>
                      {copied === infoCopyKind ? <RiCheckLine size={13} aria-hidden="true" /> : <RiFileTextLine size={13} aria-hidden="true" />}
                      <span>{t(copied === infoCopyKind ? 'settings.openApiCopied' : 'settings.openApiCapCopyInfo')}</span>
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => triggerCopy(promptCopyKind, buildOpenApiAgentPrompt(copyContext, item.id))}>
                      {copied === promptCopyKind ? <RiCheckLine size={13} aria-hidden="true" /> : <RiSparkling2Line size={13} aria-hidden="true" />}
                      <span>{t(copied === promptCopyKind ? 'settings.openApiCopied' : 'settings.openApiCapCopyPrompt')}</span>
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => triggerCopy(curlCopyKind, capCurl)}>
                      {copied === curlCopyKind ? <RiCheckLine size={13} aria-hidden="true" /> : <RiTerminalBoxLine size={13} aria-hidden="true" />}
                      <span>{t(copied === curlCopyKind ? 'settings.openApiCopied' : 'settings.openApiCapCopyCurl')}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-expanded={isExpanded}
                      onClick={() => toggleDetails(item.id)}
                    >
                      {isExpanded ? <RiArrowDownSLine size={14} aria-hidden="true" /> : <RiArrowRightSLine size={14} aria-hidden="true" />}
                      <span>{t(isExpanded ? 'settings.openApiCapHideDetails' : 'settings.openApiCapDetails')}</span>
                    </Button>
                  </div>
                </div>
                {isExpanded ? (
                  <div className="xmimo-tts-open-api-cap-drawer">
                    {item.highlights && item.highlights.length > 0 ? (
                      <div className="xmimo-tts-open-api-cap-fields">
                        <small>{t('settings.openApiCapFieldsLabel')}</small>
                        <div className="xmimo-tts-open-api-cap-tags">
                          {item.highlights.map(field => (
                            <code key={field}>{field}</code>
                          ))}
                        </div>
                      </div>
                    ) : null}
                    <div className="xmimo-tts-open-api-cap-code">
                      <CodeBlock
                        code={capCurl}
                        lang="bash"
                        copyLabel={t('settings.openApiCapCopyCurl')}
                        copiedLabel={t('settings.openApiCopied')}
                      />
                    </div>
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
      </div>

      <div className="xmimo-tts-open-api-passport" aria-label={t('settings.passportApiTitle')}>
        <SettingFieldHeading
          label={t('settings.passportApiTitle')}
          resettable={false}
          disabled={!writable}
          suffix={<>
            <FieldInfo label={t('settings.passportApiTitle')} text={passportHint} />
            <span className={`xmimo-tts-open-api-badge xmimo-tts-open-api-badge-${passportListening ? 'enabled' : 'disabled'}`} role="status">{t(passportBadgeKey)}</span>
          </>}
        />
        <div className="xmimo-tts-open-api-grid">
          <div className="xmimo-tts-open-api-main">
            {endpointRow(passportHintId, t('settings.passportApiEndpointLabel'), passportUrl, 'passportUrl')}
            {endpointRow(passportHealthId, t('settings.passportApiHealthLabel'), passportHealthUrl, 'passportHealth')}
          </div>
          <div className="xmimo-tts-open-api-side">
            <div className="xmimo-tts-open-api-copy-actions">
              <Tooltip label={t('settings.openApiCopyHttpConfigHint')} side="top" openOnClick portal>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => triggerPassportCopy('passportConfig', token => buildPassportSynthesizeHttpConfig(passportUrl, passportLan, token))}
                >
                  {copied === 'passportConfig' ? <RiCheckLine size={14} aria-hidden="true" /> : <RiLink size={14} aria-hidden="true" />}
                  <span>{t(copied === 'passportConfig' ? 'settings.openApiCopied' : 'settings.openApiCopyHttpConfig')}</span>
                </Button>
              </Tooltip>
              <Tooltip label={t('settings.passportApiCopyAgentPromptHint')} side="top" openOnClick portal>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => triggerPassportCopy('passportPrompt', token => buildPassportAgentPrompt(passportUrl, passportLan, token, locale))}
                >
                  {copied === 'passportPrompt' ? <RiCheckLine size={14} aria-hidden="true" /> : <RiSparkling2Line size={14} aria-hidden="true" />}
                  <span>{t(copied === 'passportPrompt' ? 'settings.openApiCopied' : 'settings.passportApiCopyAgentPrompt')}</span>
                </Button>
              </Tooltip>
              <Button type="button" variant="ghost" size="sm" onClick={() => triggerPassportCopy('passportCurl', token => buildPassportSynthesizeCurl(passportUrl, token))}>
                {copied === 'passportCurl' ? <RiCheckLine size={14} aria-hidden="true" /> : <RiTerminalBoxLine size={14} aria-hidden="true" />}
                <span>{t(copied === 'passportCurl' ? 'settings.openApiCopied' : 'settings.openApiCopySnippet')}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={passportPhase === 'loading'}
                onClick={() => setPassportRefresh(v => v + 1)}
              >
                <RiRefreshLine size={14} aria-hidden="true" /><span>{t('settings.passportApiRefresh')}</span>
              </Button>
              {!passportListening && onOpenPassportSettings ? (
                <Button type="button" variant="ghost" size="sm" onClick={onOpenPassportSettings}>
                  {t('settings.passportApiOpenSettings')}
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {copied === 'failed' ? <small className="xmimo-tts-failed" role="alert">{t('settings.openApiCopyFailed')}</small> : null}

      <OpenApiPreviewModal
        t={t}
        open={previewState.open}
        context={copyContext}
        initialMode={previewState.mode}
        initialScope={previewState.scope}
        onClose={() => setPreviewState(current => ({ ...current, open: false }))}
      />
    </section>
  )
}
