import { useSyncExternalStore } from 'react'
import type { ReactElement } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuAudioLines } from '../core-icons.js'
import type { PluginDetailProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { resolveTtsSettings } from '../shared.js'
import type { TtsSettings } from '../shared.js'
import type { LocaleKey, Translate } from '../localization.js'
import { useApiKeyStatus } from '../conversation/api-key-status.js'
import { externalEngine } from '../engine-state.js'
import { IDLE_PLUGIN_CHANGES, type SnapshotSource } from '../plugin-activity.js'
import type { ApiKeyStatus } from './api-key-state.js'
import { apiKeyStatusStore } from './api-key-status-store.js'
import { providerLabelKey } from './provider-label.js'
import { useSettingsSnapshot } from './scope.js'
interface DetailProps extends PluginDetailProps { t: Translate; scope?: ConfigForm<TtsSettings> | undefined; onOpenWorkbench?: (() => void) | undefined }
interface DetailBadgeProps extends DetailProps { scope: ConfigForm<TtsSettings>; changes?: SnapshotSource<boolean> | undefined }
function isTtsBundle({ subject }: PluginDetailProps): boolean { return subject.kind === 'bundle' && subject.pkg.name === 'dsh-xiaomi-tts' }
export function PluginDetailActions(props: DetailProps): ReactElement | null {
  if (!isTtsBundle(props) || !props.scope) return null
  return <WorkbenchAction scope={props.scope} t={props.t} onOpen={props.onOpenWorkbench} />
}
function WorkbenchAction({ scope, t, onOpen }: { scope: ConfigForm<TtsSettings>; t: Translate; onOpen: (() => void) | undefined }): ReactElement | null {
  const snapshot = useSettingsSnapshot(scope); if (snapshot.status !== 'ready' || !resolveTtsSettings(snapshot.value).showInSidebar || !onOpen) return null
  return <div className="xmimo-ui-scope xmimo-tts-detail-actions">
    <Button type="button" variant="outline" size="sm" aria-label={t('detail.workshop')} title={t('detail.workshop')} onClick={onOpen}>
      <LuAudioLines size={14} aria-hidden="true" focusable="false" />
      <span className="xmimo-tts-detail-action-label">{t('detail.workshop')}</span>
    </Button>
  </div>
}
const STATUS_KEYS: Record<ApiKeyStatus, LocaleKey> = {
  loading: 'detail.keyLoading', missing: 'detail.keyMissing', recognized: 'detail.keyRecognized', unrecognized: 'detail.keyUnrecognized', unavailable: 'detail.keyUnavailable',
}
export function PluginDetailBadge(props: DetailBadgeProps): ReactElement | null {
  if (!isTtsBundle(props)) return null
  return <KeyBadge scope={props.scope} t={props.t} changes={props.changes} />
}
function KeyBadge({ scope, t, changes = IDLE_PLUGIN_CHANGES }: Omit<DetailBadgeProps, 'subject'>): ReactElement {
  const snapshot = useSettingsSnapshot(scope); const changing = useSyncExternalStore(changes.subscribe, changes.getSnapshot, changes.getSnapshot)
  const { provider } = resolveTtsSettings(snapshot.value); const external = externalEngine()
  const status = useApiKeyStatus(snapshot.status === 'ready' && !changing, external ? 'external' : provider)
  const key = changing ? 'plugin.changing' : external ? status === 'unavailable' ? 'settings.externalDisconnected' : external.ready ? 'settings.externalManaged' : 'settings.externalNotReady' : snapshot.status === 'unavailable' ? 'detail.keyUnavailable' : STATUS_KEYS[status]
  return <span className="xmimo-ui-scope xmimo-tts-detail-status">
    <span role="status">{external?.name ?? t(providerLabelKey(provider))} · {t(key)}</span>
    {!changing && snapshot.status === 'ready' && status === 'unavailable'
      ? <Button type="button" variant="toolbar" size="sm" onClick={apiKeyStatusStore.invalidate}>{t('detail.retry')}</Button>
      : null}
  </span>
}
