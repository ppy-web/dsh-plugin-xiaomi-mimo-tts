import type { ReactElement, Ref } from 'react'
import { useId } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { WorkbenchInput } from './controls/workbench-input.js'
import { LuKeyRound } from 'react-icons/lu'
import type { TtsProvider } from '../../types/providers.js'
import { TTS_API_KEY_WHALE_ASSET_ROUTE } from '../shared.js'
import type { Translate } from '../localization.js'
import { hostRoute } from '../host-route.js'
import { FieldInfo } from './controls/field-info.js'
import { providerLabelKey } from './provider-label.js'
import { useEngineState } from '../use-engine-state.js'
import type { SpeechEngineState } from '../../host-api.js'
import type { ApiKeyViewState } from './api-key-state.js'
import { DOUBAO_ACTIVATE_URL } from './plugin-links.js'

export interface ApiKeyModuleProps {
  provider: TtsProvider; external?: SpeechEngineState | null | undefined; t: Translate; value: string; message: string; status?: ApiKeyViewState | undefined; invalid: boolean
  missing: boolean; minimal?: boolean | undefined; writable: boolean; onChange: (value: string) => void; inputRef?: Ref<HTMLInputElement> | undefined
  onOpenProviderSettings?: ((bundle: string) => void) | undefined
}
export function ApiKeyModule({ t, provider, external = null, value, message, status, invalid, missing, minimal = false, writable, onChange, onOpenProviderSettings, inputRef }: ApiKeyModuleProps): ReactElement {
  const engineView = useEngineState()
  if (external) { message = `${external.name} · ${t(engineView.status !== 'ready' ? 'settings.externalDisconnected' : external.ready ? 'settings.externalManaged' : 'settings.externalNotReady')}`; invalid = false; writable = false }
  const tone = external
    ? (engineView.status !== 'ready' ? 'danger' : external.ready ? 'success' : 'pending')
    : (invalid || status === 'unrecognized' || status === 'pending-invalid')
        ? 'danger'
        : status === 'recognized' ? 'success' : status === 'pending-save' ? 'pending' : (missing || status === 'missing') ? 'warning' : 'neutral'
  const messageId = useId()
  const keyUrl = provider === 'doubao' ? 'https://console.volcengine.com/speech/new/setting/apikeys?projectName=default' : provider === 'fish' ? 'https://fish.audio/?aff=EYEI4TKZPE26I' : provider === 'breeze' ? 'https://breezeblue.ai/zh?code=JHKLSJ' : 'https://mimo.mi.com/platform/console/api-keys'
  const title = external?.name ?? t(providerLabelKey(provider)) + ' · API Key'
  const showWhale = !external && !minimal
  const showMissingRing = !external && writable && (status ? status === 'missing' : missing)
  return <section className="xmimo-work-panel xmimo-work-key" data-has-whale={showWhale || undefined} data-missing={showMissingRing || undefined}>
    {showMissingRing && <span className="xmimo-work-key-ring" aria-hidden="true" />}
    <h2>
      <LuKeyRound size={16} aria-hidden="true" />{title}
      {!external && (provider === 'fish' || provider === 'breeze') && <FieldInfo label={title} text={t('settings.overseasNetworkHint')} />}
    </h2>
    {!external && <div className="xmimo-work-key-input">
      {showWhale && <span className="xmimo-work-key-whale" style={{ backgroundImage: `url("${hostRoute(TTS_API_KEY_WHALE_ASSET_ROUTE)}")` }} aria-hidden="true" />}
      <WorkbenchInput
        ref={inputRef} type="text" value={value} name="xmimo-tts-provider-credential"
        className="xmimo-work-secret-input"
        autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
        aria-label={t('settings.apiKey')} aria-autocomplete="none" aria-describedby={messageId} aria-invalid={invalid}
        data-1p-ignore="true" data-bwignore="true" data-lpignore="true" data-form-type="other"
        placeholder={t('settings.secretPlaceholder')} disabled={!writable} onChange={event => onChange(event.currentTarget.value)}
      />
    </div>}
    <div className="xmimo-work-key-info">
      <small id={messageId} data-tone={tone} role={invalid ? 'alert' : 'status'}>{message}</small>
      {external?.managementBundle && onOpenProviderSettings
        ? <Button size="sm" onClick={() => onOpenProviderSettings(external.managementBundle!)}>{t('settings.manageProviders')}</Button>
        : !external || external.managementPath ? <span className="xmimo-work-key-links">
          <a href={external?.managementPath ? hostRoute(external.managementPath) : keyUrl} target="_blank"
            rel="noopener noreferrer">{t(external ? 'settings.manageProviders' : 'settings.getApiKey')} ↗</a>
          {!external && provider === 'doubao' && <a href={DOUBAO_ACTIVATE_URL} target="_blank"
            rel="noopener noreferrer">{t('settings.activateDoubaoService')} ↗</a>}
        </span> : null}
    </div>
  </section>
}
