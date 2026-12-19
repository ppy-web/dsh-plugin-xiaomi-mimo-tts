import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { FieldInfo } from './controls/field-info.js'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactElement } from 'react'
import { engineStateStore } from '../engine-state.js'
import type { Translate } from '../localization.js'
import type { QqbotVoice, ResolvedTtsSettings, StudioRole, TtsProvider } from '../../types/index.js'
import { buildQqVoiceCatalog, qqVoiceAvailable, qqVoiceKey, type QqVoiceCandidate } from './qqbot-voice-catalog.js'
import { addQqVoices, removeQqVoices } from './qqbot-voice-transfer.js'
import { readVoiceIdHistory, readVoiceIdNames, subscribeVoiceIds, voiceIdRevision } from './voice-id-history.js'
import { apiKeyStatusStore } from './api-key-status-store.js'
function useLazyStudioRoles(): readonly StudioRole[] {
  const [roles, setRoles] = useState<readonly StudioRole[]>([])
  useEffect(() => {
    let disposed = false; let unsub: (() => void) | undefined
    void import('../studio/studio-client-store.js').then(mod => {
      if (disposed) return; setRoles(mod.studioClient.getSnapshot().roles); unsub = mod.studioClient.subscribe(() => { if (!disposed) setRoles(mod.studioClient.getSnapshot().roles) })
    }).catch(() => {})
    return () => { disposed = true; unsub?.() }
  }, [])
  return roles
}
function useBuiltinKeyStatus(provider: TtsProvider) {
  const subscribe = useCallback((listener: () => void) => apiKeyStatusStore.subscribe(provider, listener), [provider])
  const getSnapshot = useCallback(() => apiKeyStatusStore.getSnapshot(provider), [provider]); return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
export function QqbotVoicePicker({ value, settings, disabled, t, onChange }: {
  value: readonly QqbotVoice[]; settings: ResolvedTtsSettings; disabled: boolean; t: Translate; onChange: (value: QqbotVoice[]) => void
}): ReactElement {
  const [availableQuery, setAvailableQuery] = useState(''); const [selectedQuery, setSelectedQuery] = useState('')
  const [availableChecked, setAvailableChecked] = useState<Set<string>>(() => new Set()); const [selectedChecked, setSelectedChecked] = useState<Set<string>>(() => new Set())
  const revision = useSyncExternalStore(subscribeVoiceIds, voiceIdRevision, () => 0)
  const engineView = useSyncExternalStore(engineStateStore.subscribe, engineStateStore.getSnapshot, engineStateStore.getSnapshot)
  const engine = engineView.status === 'ready' ? engineView.engine : null; const studioRoles = useLazyStudioRoles()
  const xiaomi = useBuiltinKeyStatus('xiaomi'), doubao = useBuiltinKeyStatus('doubao'); const fish = useBuiltinKeyStatus('fish'), breeze = useBuiltinKeyStatus('breeze')
  const library = useMemo(() => Object.fromEntries((['standard', 'cloned', 'fish', 'breeze'] as const).map(kind => [kind, { history: readVoiceIdHistory(kind), names: readVoiceIdNames(kind) }])), [revision])
  const catalog = useMemo(() => buildQqVoiceCatalog(settings, engine, library, studioRoles), [settings, engine, library, studioRoles])
  const selected = useMemo(() => new Set(value.map(qqVoiceKey)), [value])
  const availableCatalog = useMemo(() => { const statuses = { xiaomi, doubao, fish, breeze }; return catalog.filter(item => qqVoiceAvailable(item, settings, engine, statuses)) }, [catalog, settings, engine, xiaomi, doubao, fish, breeze])
  const selectedVoices = useMemo(() => { const statuses = { xiaomi, doubao, fish, breeze }; return value.filter(item => qqVoiceAvailable(item, settings, engine, statuses)) }, [value, settings, engine, xiaomi, doubao, fish, breeze])
  const availableVoices = availableCatalog.filter(item => !selected.has(qqVoiceKey(item))); const external = engine?.external ?? (engine?.provider.startsWith('external:') ? engine : null)
  const providerName = (item: QqVoiceCandidate): string => item.provider === external?.provider ? external.name : item.provider
  const matches = (item: QqVoiceCandidate, query: string): boolean => !query || `${item.name} ${providerName(item)} ${item.provider} ${item.model} ${item.voice}`.toLocaleLowerCase().includes(query)
  const availableSearch = availableQuery.trim().toLocaleLowerCase(); const selectedSearch = selectedQuery.trim().toLocaleLowerCase()
  const visibleAvailable = availableVoices.filter(item => matches(item, availableSearch)); const visibleSelected = selectedVoices.filter(item => matches(item, selectedSearch))
  const availableKeys = visibleAvailable.map(qqVoiceKey); const selectedKeys = visibleSelected.map(item => item.id)
  const markedAvailable = availableVoices.filter(item => availableChecked.has(qqVoiceKey(item))); const markedSelected = selectedVoices.filter(item => selectedChecked.has(item.id))
  const toggle = (setter: typeof setAvailableChecked, keys: readonly string[], checked: boolean): void => {
    setter(current => { const next = new Set(current); for (const key of keys) checked ? next.add(key) : next.delete(key); return next })
  }
  const addVoices = (): void => {
    if (disabled || !markedAvailable.length) return
    onChange(addQqVoices(value, markedAvailable, () => globalThis.crypto?.randomUUID?.() ?? `voice-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`))
    toggle(setAvailableChecked, markedAvailable.map(qqVoiceKey), false)
  }
  const removeVoices = (): void => {
    if (disabled || !markedSelected.length) return; const ids = new Set(markedSelected.map(item => item.id)); onChange(removeQqVoices(value, markedSelected))
    toggle(setSelectedChecked, [...ids], false)
  }
  const selectAll = (keys: string[], checked: Set<string>, setter: typeof setAvailableChecked, label: string): ReactElement => {
    const count = keys.filter(key => checked.has(key)).length
    return <label className="xmimo-qq-transfer-select-all">
      <input type="checkbox" disabled={disabled || keys.length === 0} checked={keys.length > 0 && count === keys.length}
        ref={node => { if (node) node.indeterminate = count > 0 && count < keys.length }}
        onChange={event => toggle(setter, keys, event.currentTarget.checked)} aria-label={`${t('qq.voiceSelectAll')} ${label}`} />
      <span>{t('qq.voiceSelectAll')}</span>
    </label>
  }
  return <section aria-label={t('qq.voiceList')}>
    <div className="xmimo-qq-heading"><h4>{t('qq.voiceList')}<FieldInfo label={t('qq.voiceList')} text={t('qq.voiceListHint')} /></h4><span>{t('qq.voiceSelected')}: {selectedVoices.length}</span></div>
    <div className="xmimo-qq-voice-transfer">
      <div className="xmimo-qq-transfer-panel" role="group" aria-label={t('qq.voiceAvailable')}>
        <div className="xmimo-qq-transfer-title"><h5>{t('qq.voiceAvailable')}</h5><span>{markedAvailable.length ? `${t('qq.voiceMarked')} ${markedAvailable.length} / ` : ''}{availableVoices.length}</span></div>
        <div className="xmimo-qq-transfer-toolbar">
          <input type="search" value={availableQuery} onChange={event => setAvailableQuery(event.currentTarget.value)}
            aria-label={`${t('qq.voiceSearch')} ${t('qq.voiceAvailable')}`} placeholder={t('qq.voiceSearchHint')} />
          {selectAll(availableKeys, availableChecked, setAvailableChecked, t('qq.voiceAvailable'))}
        </div>
        <ul className="xmimo-qq-transfer-list">
          {visibleAvailable.map(item => {
            const key = qqVoiceKey(item)
            return <li key={key}><label className="xmimo-qq-transfer-row">
              <input type="checkbox" disabled={disabled} checked={availableChecked.has(key)} onChange={event => toggle(setAvailableChecked, [key], event.currentTarget.checked)} />
              <span><strong>{item.name}</strong><small>{providerName(item)} · {item.model}</small></span>
            </label></li>
          })}
          {visibleAvailable.length === 0 ? <li className="xmimo-qq-transfer-empty" role="status">{t(availableCatalog.length === 0 ? 'qq.voiceNoneAvailable' : availableVoices.length === 0 ? 'qq.voiceAllSelected' : 'qq.voiceNoMatches')}</li> : null}
        </ul>
      </div>
      <div className="xmimo-qq-transfer-actions">
        <Tooltip label={t('qq.voiceMoveToSelected')} side="top" portal>
          <Button type="button" variant="outline" disabled={disabled || markedAvailable.length === 0} onClick={addVoices} aria-label={t('qq.voiceMoveToSelected')}><span aria-hidden="true">→</span></Button>
        </Tooltip>
        <Tooltip label={t('qq.voiceMoveToAvailable')} side="top" portal>
          <Button type="button" variant="outline" disabled={disabled || markedSelected.length === 0} onClick={removeVoices} aria-label={t('qq.voiceMoveToAvailable')}><span aria-hidden="true">←</span></Button>
        </Tooltip>
      </div>
      <div className="xmimo-qq-transfer-panel" role="group" aria-label={t('qq.voiceSelectedList')}>
        <div className="xmimo-qq-transfer-title"><h5>{t('qq.voiceSelectedList')}</h5><span>{markedSelected.length ? `${t('qq.voiceMarked')} ${markedSelected.length} / ` : ''}{selectedVoices.length}</span></div>
        <div className="xmimo-qq-transfer-toolbar">
          <input type="search" value={selectedQuery} onChange={event => setSelectedQuery(event.currentTarget.value)}
            aria-label={`${t('qq.voiceSearch')} ${t('qq.voiceSelectedList')}`} placeholder={t('qq.voiceSearchHint')} />
          {selectAll(selectedKeys, selectedChecked, setSelectedChecked, t('qq.voiceSelectedList'))}
        </div>
        <ul className="xmimo-qq-transfer-list">
          {visibleSelected.map(item => <li className="xmimo-qq-transfer-row xmimo-qq-transfer-selected" key={item.id}>
            <input type="checkbox" disabled={disabled} checked={selectedChecked.has(item.id)} aria-label={`${t('qq.voiceSelect')} ${item.name}`}
              onChange={event => toggle(setSelectedChecked, [item.id], event.currentTarget.checked)} />
            <span><input value={item.name} disabled={disabled} maxLength={200} aria-label={`${t('qq.voiceName')} ${item.name} ${item.provider} ${item.model}`}
              onChange={event => onChange(value.map(voice => voice.id === item.id ? { ...voice, name: event.currentTarget.value } : voice))} />
              <small>{providerName(item)} · {item.model}</small></span>
          </li>)}
          {visibleSelected.length === 0 ? <li className="xmimo-qq-transfer-empty" role="status">{t(selectedVoices.length === 0 ? 'qq.voiceListEmpty' : 'qq.voiceNoMatches')}</li> : null}
        </ul>
      </div>
    </div>
  </section>
}
