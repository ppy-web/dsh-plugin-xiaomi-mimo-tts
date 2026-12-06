import { useEffect, useState, type ReactElement } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { QqbotStatus, QqToolStatus } from '../../types/qqbot-status.js'
import type { LocaleKey, Translate } from '../localization.js'
import { loadQqbotStatus } from './qqbot-status.js'

type StatusView = { status: 'loading' | 'unavailable' } | { status: 'ready'; value: QqbotStatus }

export function QqbotStatusPanel({ t }: { t: Translate }): ReactElement {
  const [view, setView] = useState<StatusView>({ status: 'loading' })
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const lifetime = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async (): Promise<void> => {
      try {
        const value = await loadQqbotStatus(AbortSignal.any([lifetime.signal, AbortSignal.timeout(8000)]))
        if (!lifetime.signal.aborted) setView({ status: 'ready', value })
      } catch {
        if (!lifetime.signal.aborted) setView({ status: 'unavailable' })
      } finally {
        if (!lifetime.signal.aborted) timer = setTimeout(() => { void refresh() }, 10000)
      }
    }
    void refresh()
    return () => { lifetime.abort(); if (timer !== undefined) clearTimeout(timer) }
  }, [revision])
  const recheck = (): void => { setView({ status: 'loading' }); setRevision(current => current + 1) }
  const label = (status: QqToolStatus): string => t(status === 'available' ? 'qq.statusReady' : status === 'missing' ? 'qq.statusMissing' : 'qq.statusUnknown')
  const row = (name: string, status: QqToolStatus): ReactElement => <div><dt>{name}</dt><dd data-status={status}>{label(status)}</dd></div>
  let hints: LocaleKey[] = []
  if (view.status === 'ready') {
    const value = view.value
    if (!value.toolsReady) hints.push('qq.statusToolsHint')
    if (!value.relayReady) hints.push('qq.statusRelayHint')
    if (value.toolsReady && value.sender === 'missing') hints.push('qq.statusSenderHint')
    if (value.toolsReady && value.sender === 'unknown') hints.push('qq.statusSenderUnknownHint')
    if (value.lastTurn?.sender === 'missing' && value.sender !== 'missing') hints.push('qq.statusScopedSenderHint')
    if (value.lastTurn?.voice === 'missing' && value.sender !== 'missing') hints.push('qq.statusVoiceHint')
    if (value.lastTurn?.sender === 'unknown' || value.lastTurn?.voice === 'unknown') hints.push('qq.statusLastUnknownHint')
    if (!hints.length) hints = ['qq.statusReadyHint']
  }
  return <div className="xmimo-qq-route-status" aria-label={t('qq.statusTitle')}>
    <div className="xmimo-qq-heading"><strong>{t('qq.statusTitle')}</strong>
      <Button type="button" variant="outline" size="sm" disabled={view.status === 'loading'} onClick={recheck}>{t('qq.statusRecheck')}</Button>
    </div>
    {view.status === 'loading' ? <p role="status">{t('qq.statusChecking')}</p> : null}
    {view.status === 'unavailable' ? <p role="status">{t('qq.statusUnavailable')}</p> : null}
    {view.status === 'ready' ? <>
      <dl className="xmimo-qq-route-status-list">
        {row(t('qq.statusTools'), view.value.toolsReady ? 'available' : 'missing')}
        {row(t('qq.statusRelay'), view.value.relayReady ? 'available' : 'missing')}
        {row(t('qq.statusSender'), view.value.sender)}
        {view.value.lastTurn ? <>
          {row(t('qq.statusLastSender'), view.value.lastTurn.sender)}
          {row(t('qq.statusLastVoice'), view.value.lastTurn.voice)}
        </> : null}
      </dl>
      {view.value.lastTurn ? <p className="xmimo-qq-route-status-time">{t('qq.statusLastTurn')}: <time dateTime={new Date(view.value.lastTurn.time).toISOString()}>{new Date(view.value.lastTurn.time).toLocaleString()}</time></p>
        : <p className="xmimo-qq-route-status-time">{t('qq.statusNoTurn')}</p>}
      {hints.map(key => <p className="xmimo-qq-route-status-hint" key={key}>{t(key)}</p>)}
      <small>{t('qq.statusScopeHint')}</small>
    </> : null}
  </div>
}
