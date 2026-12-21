import type { ReactElement, Ref } from 'react'
import { useId } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { WorkbenchInput } from './controls/workbench-input.js'
import { LuKeyRound } from 'react-icons/lu'
import type { TtsProvider } from '../../types/providers.js'
import type { Translate } from '../localization.js'
import { hostRoute } from '../host-route.js'
import { FieldInfo } from './controls/field-info.js'
import { providerLabelKey } from './provider-label.js'
import { useEngineState } from '../use-engine-state.js'
import type { SpeechEngineState } from '../../host-api.js'
import type { ApiKeyViewState } from './api-key-state.js'

export interface ApiKeyModuleProps {
  provider: TtsProvider; external?: SpeechEngineState | null | undefined; t: Translate; value: string; message: string; status?: ApiKeyViewState | undefined; invalid: boolean
  missing: boolean; writable: boolean; onChange: (value: string) => void; inputRef?: Ref<HTMLInputElement> | undefined
  onOpenProviderSettings?: ((bundle: string) => void) | undefined
}
export function ApiKeyModule({ t, provider, external = null, value, message, status, invalid, missing, writable, onChange, onOpenProviderSettings, inputRef }: ApiKeyModuleProps): ReactElement {
  const engineView = useEngineState()
  if (external) { message = `${external.name} · ${t(engineView.status !== 'ready' ? 'settings.externalDisconnected' : external.ready ? 'settings.externalManaged' : 'settings.externalNotReady')}`; invalid = false; writable = false }
  const tone = external
    ? (engineView.status !== 'ready' ? 'danger' : external.ready ? 'success' : 'pending')
    : (invalid || status === 'unrecognized' || status === 'pending-invalid')
        ? 'danger'
        : status === 'recognized' ? 'success' : status === 'pending-save' ? 'pending' : (missing || status === 'missing') ? 'warning' : 'neutral'
  const messageId = useId()
  const keyUrl = provider === 'doubao' ? 'https://console.volcengine.com/speech/new/setting/apikeys?projectName=default' : provider === 'fish' ? 'https://fish.audio/?aff=EYEI4TKZPE26I' : provider === 'breeze' ? 'https://breezeblue.ai/zh?code=JHKLSJ' : 'https://platform.xiaomimimo.com?ref=GQDDDU'
  const title = external?.name ?? t(providerLabelKey(provider)) + ' · API Key'
  return <section className="xmimo-work-panel xmimo-work-key">
    <h2>
      <LuKeyRound size={16} aria-hidden="true" />{title}
      {!external && (provider === 'fish' || provider === 'breeze') && <FieldInfo label={title} text={t('settings.overseasNetworkHint')} />}
    </h2>
    {!external && <WorkbenchInput
      ref={inputRef} type="password" value={value} name="xmimo-tts-api-key"
      autoComplete="new-password" autoCorrect="off" spellCheck={false}
      aria-label={t('settings.apiKey')} aria-autocomplete="none" aria-describedby={messageId} aria-invalid={invalid}
      data-1p-ignore="true" data-bwignore="true" data-lpignore="true"
      placeholder={t('settings.secretPlaceholder')} disabled={!writable} onChange={event => onChange(event.currentTarget.value)}
    />}
    <div className="xmimo-work-key-info">
      <small id={messageId} data-tone={tone} role={invalid ? 'alert' : 'status'}>{message}</small>
      {external?.managementBundle && onOpenProviderSettings
        ? <Button size="sm" onClick={() => onOpenProviderSettings(external.managementBundle!)}>{t('settings.manageProviders')}</Button>
        : !external || external.managementPath ? <a href={external?.managementPath ? hostRoute(external.managementPath) : keyUrl} target="_blank"
          rel="noopener noreferrer">{t(external ? 'settings.manageProviders' : 'settings.getApiKey')} ↗</a> : null}
    </div>
  </section>
}
