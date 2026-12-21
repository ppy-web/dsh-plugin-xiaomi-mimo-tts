import { useEffect, useId, useState, type ReactElement } from 'react'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { RiCheckLine, RiDeleteBin6Line, RiEyeLine, RiEyeOffLine, RiFileCopyLine, RiKey2Line, RiLink, RiRefreshLine, RiTerminalBoxLine } from '../icons.js'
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
export interface OpenApiSettingsProps {
  t: Translate; writable: boolean; status: ApiKeyStatus; value: string; pendingClear: boolean; lastSavedToken: string; onChange: (value: string) => void; onClear: () => void
}
type CopyKind = 'idle' | 'endpoint' | 'token' | 'snippet' | 'passportUrl' | 'passportConfig' | 'passportCurl' | 'failed'
export function generateOpenApiToken(): string {
  const bytes = new Uint8Array(24); crypto.getRandomValues(bytes); return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}
export function resolveOpenApiBaseUrl(): string {
  const route = hostRoute(TTS_CAPABILITIES_ROUTE).replace(/\/capabilities$/u, '')
  return typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null' ? `${window.location.origin}${route}` : route
}
export function buildOpenApiQuickSnippet(baseUrl: string, token: string): string {
  return `# DSH TTS OpenAPI\ncurl -H "Authorization: Bearer ${token.trim() || '<openApiToken>'}" "${baseUrl.replace(/\/+$/u, '')}/capabilities"`
}
export function resolvePassportSynthesizeUrl(status?: Pick<PassportConnectionStatus, 'host' | 'port'> | null): string {
  const rawHost = status?.host?.trim() || ''; const host = !rawHost || rawHost === '0.0.0.0' || rawHost === '::' ? '127.0.0.1' : rawHost
  const port = status?.port ?? DEFAULT_PASSPORT_SETTINGS.port; return `http://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${port}/api/synthesize`
}
export function buildPassportSynthesizeHttpConfig(url: string, lanAddress?: string, token?: string): string {
  const normalizedUrl = url.replace(/\/+$/u, '')
  const lines = [ `地址: ${normalizedUrl}`, '方法: POST', `请求头: Authorization: Bearer ${token?.trim() || '<AI Passport 访问令牌>'}`, '请求体: {"text": "{text}", "format": "wav"}', '音频字段: 留空']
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
    if (!response.ok) return ''; const body = await response.json() as { token?: unknown }; return typeof body.token === 'string' ? body.token.trim() : ''
  } catch { return '' }
}
export function OpenApiSettings({ t, writable, status, value, pendingClear, lastSavedToken, onChange, onClear }: OpenApiSettingsProps): ReactElement {
  const { hide } = useSettingsSearch(); const inputId = useId(), hintId = useId(), passportHintId = useId(); const [revealed, setRevealed] = useState(false)
  const [copied, setCopied] = useState<CopyKind>('idle'); const [passportStatus, setPassportStatus] = useState<PassportConnectionStatus | null>(null)
  const [passportPhase, setPassportPhase] = useState<'loading' | 'ready' | 'unavailable'>('loading'); const [passportRefresh, setPassportRefresh] = useState(0)
  useEffect(() => {
    const request = new AbortController(); setPassportPhase('loading')
    void fetch(hostRoute(PASSPORT_STATUS_ROUTE), { cache: 'no-store', credentials: 'same-origin', signal: request.signal })
      .then(async response => {
        if (!response.ok) throw new Error('passport-status-unavailable'); const body = await response.json() as PassportConnectionStatus
        if (typeof body.configured !== 'boolean') throw new Error('passport-status-unavailable')
        if (!request.signal.aborted) { setPassportStatus(body); setPassportPhase('ready') }
      })
      .catch(() => { if (!request.signal.aborted) { setPassportStatus(null); setPassportPhase('unavailable') } })
    return () => request.abort()
  }, [passportRefresh])
  const hasDraft = value.trim().length > 0, savedConfigured = status === 'recognized'; const copyableToken = hasDraft ? value.trim() : pendingClear ? '' : lastSavedToken
  const endpointUrl = resolveOpenApiBaseUrl(), passportUrl = resolvePassportSynthesizeUrl(passportStatus)
  const passportLan = passportStatus?.addresses?.[0]?.address, passportListening = passportPhase === 'ready' && !!passportStatus?.listening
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
  const triggerCopy = (kind: Exclude<CopyKind, 'idle' | 'failed'>, text: string): void => { void copyText(text).then(ok => setCopied(ok ? kind : 'failed')) }
  const triggerPassportCopy = (kind: 'passportConfig' | 'passportCurl', build: (token: string) => string): void => {
    void fetchPassportCopyToken().then(token => copyText(build(token))).then(ok => setCopied(ok ? kind : 'failed'))
  }
  const endpointRow = (id: string, label: string, url: string, kind: 'endpoint' | 'passportUrl') => <div className="xmimo-tts-open-api-endpoint">
    <small id={id}>{label}</small>
    <Tooltip label={t('settings.openApiCopyEndpointHint')} side="top" openOnClick portal>
      <Button type="button" variant="ghost" size="sm" className="xmimo-tts-open-api-endpoint-copy" aria-label={t('settings.openApiCopyEndpointHint') + ' ' + url}
        onClick={() => triggerCopy(kind, url)}>
        <code>{url}</code>
        {copied === kind ? <RiCheckLine size={13} aria-hidden="true" /> : <RiFileCopyLine size={13} aria-hidden="true" />}
        {copied === kind ? <span role="status">{t('settings.openApiCopied')}</span> : null}
      </Button>
    </Tooltip>
  </div>
  return <section className="xmimo-tts-format xmimo-tts-open-api" aria-label={t('settings.openApiTitle')} hidden={hide('openApi')}>
    <SettingFieldHeading
      label={t('settings.openApiTitle')} resettable={false} disabled={!writable}
      suffix={<>
        <FieldInfo label={t('settings.openApiTitle')} text={t('settings.openApiHint')} />
        <span className={`xmimo-tts-open-api-badge xmimo-tts-open-api-badge-${badgeTone}`} role="status">{t(badgeKey)}</span>
      </>}
    />
    <div className="xmimo-tts-open-api-grid">
      <div className="xmimo-tts-open-api-main">
        <div className="xmimo-tts-open-api-input-wrap">
          <WorkbenchInput icon={<RiKey2Line size={16} aria-hidden="true" />}
            id={inputId} type="text" value={value} name="xmimo-tts-open-api-credential"
            className={revealed ? '' : 'xmimo-work-secret-input'}
            autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            aria-label={t('settings.openApiTokenLabel')} aria-describedby={hintId}
            data-1p-ignore="true" data-bwignore="true" data-lpignore="true" data-form-type="other"
            placeholder={t(pendingClear ? 'settings.openApiPendingClearPlaceholder' : savedConfigured ? 'settings.openApiConfiguredPlaceholder' : 'settings.openApiPlaceholder')}
            disabled={!writable} onChange={event => { onChange(event.target.value); setCopied('idle') }}
          />
          <Tooltip label={revealLabel} side="top" openOnClick portal>
            <Button variant="ghost" size="sm" type="button" className="xmimo-tts-open-api-eye" aria-label={revealLabel}
              disabled={!writable} onClick={() => setRevealed(current => !current)}>
              {revealed ? <RiEyeOffLine size={15} aria-hidden="true" /> : <RiEyeLine size={15} aria-hidden="true" />}
            </Button>
          </Tooltip>
        </div>
        {endpointRow(hintId, t('settings.openApiEndpointLabel'), endpointUrl, 'endpoint')}
      </div>
      <div className="xmimo-tts-open-api-side">
        <div className="xmimo-tts-open-api-actions">
          <Button type="button" variant="outline" size="sm" disabled={!writable} onClick={() => { onChange(generateOpenApiToken()); setRevealed(true); setCopied('idle') }}>
            <RiKey2Line size={14} aria-hidden="true" /><span>{t('settings.openApiGenerate')}</span>
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={!writable || (!savedConfigured && !hasDraft)} onClick={() => { onClear(); setCopied('idle') }}>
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
    <div className="xmimo-tts-open-api-passport" aria-label={t('settings.passportApiTitle')}>
      <SettingFieldHeading
        label={t('settings.passportApiTitle')} resettable={false} disabled={!writable}
        suffix={<>
          <FieldInfo label={t('settings.passportApiTitle')} text={passportHint} />
          <span className={`xmimo-tts-open-api-badge xmimo-tts-open-api-badge-${passportListening ? 'enabled' : 'disabled'}`} role="status">{t(passportBadgeKey)}</span>
        </>}
      />
      <div className="xmimo-tts-open-api-grid">
        <div className="xmimo-tts-open-api-main">
          {endpointRow(passportHintId, t('settings.passportApiEndpointLabel'), passportUrl, 'passportUrl')}
        </div>
        <div className="xmimo-tts-open-api-side">
          <div className="xmimo-tts-open-api-copy-actions">
            <Tooltip label={t('settings.openApiCopyHttpConfigHint')} side="top" openOnClick portal>
              <Button type="button" variant="outline" size="sm"
                onClick={() => triggerPassportCopy('passportConfig', token => buildPassportSynthesizeHttpConfig(passportUrl, passportLan, token))}>
                {copied === 'passportConfig' ? <RiCheckLine size={14} aria-hidden="true" /> : <RiLink size={14} aria-hidden="true" />}
                <span>{t(copied === 'passportConfig' ? 'settings.openApiCopied' : 'settings.openApiCopyHttpConfig')}</span>
              </Button>
            </Tooltip>
            <Button type="button" variant="ghost" size="sm" onClick={() => triggerPassportCopy('passportCurl', token => buildPassportSynthesizeCurl(passportUrl, token))}>
              {copied === 'passportCurl' ? <RiCheckLine size={14} aria-hidden="true" /> : <RiTerminalBoxLine size={14} aria-hidden="true" />}
              <span>{t(copied === 'passportCurl' ? 'settings.openApiCopied' : 'settings.openApiCopySnippet')}</span>
            </Button>
            <Button
              type="button" variant="ghost" size="sm"
              disabled={passportPhase === 'loading'} onClick={() => setPassportRefresh(v => v + 1)}
            >
              <RiRefreshLine size={14} aria-hidden="true" /><span>{t('settings.passportApiRefresh')}</span>
            </Button>
          </div>
        </div>
      </div>
    </div>
    {copied === 'failed' ? <small className="xmimo-tts-failed" role="alert">{t('settings.openApiCopyFailed')}</small> : null}
  </section>
}
