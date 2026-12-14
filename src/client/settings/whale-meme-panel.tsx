import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  DEFAULT_RECOMMENDED_MEME_PACK_ID,
  DSH_MEME_PACKS_LICENSES_URL,
  DSH_MEME_PACKS_REPO_URL,
  DSH_MEME_REPO_URL,
  type MemePackCatalogEntry,
  type MemePacksSnapshot,
} from '../../types/meme-packs.js'
import type { LocaleKey, Translate } from '../localization.js'
import { loadMemePacks, MemePackRequestError, runMemePackAction } from './qqbot-meme-packs.js'

const RECOMMENDED_FALLBACK: Pick<MemePackCatalogEntry, 'id' | 'name' | 'count' | 'bytes' | 'maintainer' | 'license' | 'description' | 'homepage' | 'source'> = {
  id: DEFAULT_RECOMMENDED_MEME_PACK_ID,
  name: '鲸鱼娘表情包',
  count: 91,
  bytes: 3_582_345,
  maintainer: 'Luocheng114',
  license: 'noncommercial-fan',
  description: '',
  homepage: 'https://fisharchive.pages.dev/',
}

function isSafeHttpUrl(url?: string): url is string {
  if (!url) return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

function renderPackLinks(homepage: string | undefined, sourceUrl: string | undefined, t: Translate): ReactElement | null {
  const safeHomepage = isSafeHttpUrl(homepage) ? homepage : undefined
  const safeSource = isSafeHttpUrl(sourceUrl) && sourceUrl !== safeHomepage ? sourceUrl : undefined
  if (!safeHomepage && !safeSource) return null
  return <>
    {safeHomepage ? <> · <a className="xmimo-qq-meme-link" href={safeHomepage} target="_blank" rel="noopener noreferrer">{t('whale.memeHomepage')} ↗</a></> : null}
    {safeSource ? <> · <a className="xmimo-qq-meme-link" href={safeSource} target="_blank" rel="noopener noreferrer">{t('whale.memeSource')} ↗</a></> : null}
  </>
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${bytes} B`
}

function formatError(code: string, t: Translate): string {
  const map: Record<string, LocaleKey> = {
    'pack-offline': 'whale.memeErrOffline',
    'pack-integrity-mismatch': 'whale.memeErrIntegrity',
    'pack-too-large': 'whale.memeErrTooLarge',
    'pack-invalid': 'whale.memeErrInvalid',
    'pack-busy': 'whale.memeErrBusy',
    'pack-not-found': 'whale.memeErrNotFound',
    'pack-external-managed': 'whale.memeErrExternal',
  }
  return t(map[code] ?? 'whale.memeErrUnknown')
}

function fill(template: string, values: Record<string, string | number>): string {
  let out = template
  for (const [key, value] of Object.entries(values)) out = out.replaceAll(`{${key}}`, String(value))
  return out
}

export function WhaleMemePanel({ t, enabled }: { t: Translate; enabled: boolean }): ReactElement {
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [snapshot, setSnapshot] = useState<MemePacksSnapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)
  const [checkNotice, setCheckNotice] = useState<'none' | 'upToDate'>('none')
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const refresh = async (signal?: AbortSignal): Promise<void> => {
    try {
      const next = await loadMemePacks(signal)
      if (!mounted.current || signal?.aborted) return
      setSnapshot(next)
      setStatus('ready')
    } catch {
      if (!mounted.current || signal?.aborted) return
      setStatus(current => current === 'ready' ? 'ready' : 'unavailable')
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => { controller.abort() }
  }, [])

  const installing = snapshot?.job.status === 'installing'
  useEffect(() => {
    if (!installing) return
    const controller = new AbortController()
    const timer = setInterval(() => { void refresh(controller.signal) }, 400)
    return () => { controller.abort(); clearInterval(timer) }
  }, [installing])

  const runAction = async (
    body: { action: 'check' | 'install' | 'cancel' | 'remove'; packId?: string },
    options: { notifyUpToDate?: boolean } = {},
  ): Promise<boolean> => {
    if (busy && body.action !== 'cancel') return false
    setBusy(true)
    setActionError(null)
    setCheckNotice('none')
    try {
      const next = await runMemePackAction(body)
      if (!mounted.current) return false
      setSnapshot(next)
      setStatus('ready')
      if (options.notifyUpToDate && next.installed && !next.availableUpdate) setCheckNotice('upToDate')
      return true
    } catch (error) {
      if (!mounted.current) return false
      if (error instanceof MemePackRequestError) {
        if (error.snapshot) setSnapshot(error.snapshot)
        setActionError(error.code)
      } else {
        setActionError('pack-offline')
      }
      return false
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  const openPicker = async (): Promise<void> => {
    setPickerOpen(true)
    if (!snapshot?.catalog) await runAction({ action: 'check' })
  }

  const recommended = useMemo(() => {
    const targetId = snapshot?.recommendedId ?? DEFAULT_RECOMMENDED_MEME_PACK_ID
    const fromCatalog = snapshot?.catalog?.find(item => item.id === targetId)
    return fromCatalog ?? RECOMMENDED_FALLBACK
  }, [snapshot])

  const filteredCatalog = useMemo(() => {
    const list = snapshot?.catalog ?? []
    const recommendedId = snapshot?.recommendedId ?? DEFAULT_RECOMMENDED_MEME_PACK_ID
    const needle = query.trim().toLowerCase()
    const matched = needle
      ? list.filter(item => [item.id, item.name, item.description, item.maintainer, ...(item.keywords ?? [])]
        .some(field => field.toLowerCase().includes(needle)))
      : list
    return [...matched].sort((a, b) => {
      if (a.id === recommendedId && b.id !== recommendedId) return -1
      if (b.id === recommendedId && a.id !== recommendedId) return 1
      return 0
    })
  }, [snapshot, query])

  if (status === 'loading') {
    return <div className="xmimo-qq-meme-panel"><p role="status">{t('whale.memeLoading')}</p></div>
  }
  if (status === 'unavailable' || !snapshot) {
    return <div className="xmimo-qq-meme-panel"><p role="status">{t('whale.memeUnavailable')}</p></div>
  }

  if (snapshot.managedByExternal) {
    return <div className="xmimo-qq-meme-panel" data-mode="external">
      <div className="xmimo-qq-meme-row">
        <div className="xmimo-qq-meme-info">
          <strong>{t('whale.memeExternalTitle')}</strong>
          <p role="status">{snapshot.externalPackCount > 0
            ? fill(t('whale.memeExternalActive'), { count: snapshot.externalPackCount })
            : t('whale.memeExternalEmpty')}</p>
        </div>
        <div className="xmimo-qq-meme-actions">
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { void refresh() }}>{t('qq.statusRecheck')}</Button>
        </div>
      </div>
    </div>
  }

  const job = snapshot.job
  const activeError = actionError ?? (job.status === 'failed' ? job.error : null) ?? snapshot.catalogError
  const installingName = job.status === 'installing'
    ? (snapshot.catalog?.find(item => item.id === job.packId)?.name
      ?? (job.packId === recommended.id ? recommended.name : job.packId))
    : ''
  const percent = job.status === 'installing' && job.total > 0
    ? Math.min(100, Math.round((job.received / job.total) * 100))
    : null

  return <div className="xmimo-qq-meme-panel" data-mode={snapshot.installed ? 'installed' : 'empty'}>
    {job.status === 'installing' ? <div className="xmimo-qq-meme-row">
      <div className="xmimo-qq-meme-info">
        <strong>{fill(t('whale.memeDownloading'), { name: installingName })}</strong>
        <div className="xmimo-qq-meme-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}>
          <div className="xmimo-qq-meme-progress-fill" style={percent !== null ? { width: `${percent}%` } : undefined} data-indeterminate={percent === null ? 'true' : 'false'} />
        </div>
        <small>{percent !== null
          ? `${percent}% · ${formatBytes(job.received)} / ${formatBytes(job.total)}`
          : job.received > 0 ? formatBytes(job.received) : t('whale.memeConnecting')}</small>
      </div>
      <div className="xmimo-qq-meme-actions">
        <Button type="button" variant="outline" size="sm" onClick={() => { void runAction({ action: 'cancel' }) }}>{t('whale.memeCancel')}</Button>
      </div>
    </div> : snapshot.installed ? <div className="xmimo-qq-meme-row">
      <div className="xmimo-qq-meme-info">
        <strong>{snapshot.installed.name} <span className="xmimo-qq-meme-meta">v{snapshot.installed.version} · {fill(t('whale.memeCount'), { count: snapshot.installed.count })}</span></strong>
        <small>
          {[snapshot.installed.maintainer, snapshot.installed.license].filter(Boolean).join(' · ') || snapshot.installed.id}
          {renderPackLinks(snapshot.installed.homepage, snapshot.installed.sourceUrl, t)}
        </small>
        {snapshot.availableUpdate ? <p className="xmimo-qq-meme-update" role="status">
          {fill(t('whale.memeUpdateReady'), { version: snapshot.availableUpdate.version, count: snapshot.availableUpdate.count })}
        </p> : checkNotice === 'upToDate' ? <p className="xmimo-qq-meme-meta" role="status">{t('whale.memeUpToDate')}</p> : null}
      </div>
      <div className="xmimo-qq-meme-actions">
        {snapshot.availableUpdate
          ? <Button type="button" variant="primary" size="sm" disabled={busy} onClick={() => { void runAction({ action: 'install', packId: snapshot.availableUpdate!.packId }) }}>{t('whale.memeUpdate')}</Button>
          : <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { void runAction({ action: 'check' }, { notifyUpToDate: true }) }}>{t('whale.memeCheckUpdate')}</Button>}
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { void (pickerOpen ? setPickerOpen(false) : openPicker()) }}>{t('whale.memeSwitch')}</Button>
        <Button type="button" variant="outline" size="sm" className="xmimo-danger-action" disabled={busy} onClick={() => { void runAction({ action: 'remove' }) }}>{t('whale.memeRemove')}</Button>
      </div>
    </div> : <div className="xmimo-qq-meme-row">
      <div className="xmimo-qq-meme-info">
        <strong>{t('whale.memeNotInstalled')}</strong>
        <small>
          {fill(t('whale.memeRecommended'), {
            name: recommended.name,
            count: recommended.count,
            meta: [recommended.maintainer, recommended.license].filter(Boolean).join(' · '),
          })}
          {renderPackLinks(recommended.homepage, recommended.source, t)}
        </small>
        {snapshot.sharedPacks.length > 0 ? <small>{fill(t('whale.memeSharedNotice'), { count: snapshot.sharedPacks.length })}</small>
          : enabled ? <small>{t('whale.memeDownloadHint')}</small> : null}
      </div>
      <div className="xmimo-qq-meme-actions">
        <Button type="button" variant="primary" size="sm" disabled={busy} onClick={() => { void runAction({ action: 'install', packId: recommended.id }) }}>{t('whale.memeDownload')}</Button>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { void (pickerOpen ? setPickerOpen(false) : openPicker()) }}>{t('whale.memeSwitch')}</Button>
      </div>
    </div>}

    {activeError ? <div className="xmimo-qq-meme-error" role="alert">
      <span>{formatError(activeError, t)}</span>
      <Button type="button" variant="outline" size="sm" disabled={busy || installing} onClick={() => {
        if (job.status === 'failed') void runAction({ action: 'install', packId: job.packId })
        else void runAction({ action: 'check' })
      }}>{t('whale.memeRetry')}</Button>
    </div> : null}

    {pickerOpen ? <div className="xmimo-qq-meme-picker">
      <div className="xmimo-qq-meme-picker-bar">
        <input type="search" value={query} placeholder={t('whale.memeSearchPlaceholder')} onChange={event => setQuery(event.currentTarget.value)} />
        <Button type="button" variant="outline" size="sm" disabled={busy || installing} onClick={() => { void runAction({ action: 'check' }) }}>{t('whale.memeRefreshCatalog')}</Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setPickerOpen(false)}>{t('whale.memeClosePicker')}</Button>
      </div>
      {snapshot.catalog === null ? <p role="status">{busy ? t('whale.memeCatalogLoading') : t('whale.memeCatalogEmpty')}</p>
        : filteredCatalog.length === 0 ? <p role="status">{t('whale.memeCatalogNoMatch')}</p>
        : <ul className="xmimo-qq-meme-list">
          {filteredCatalog.map(pack => {
            const isCurrent = snapshot.installed?.id === pack.id && snapshot.installed.version === pack.version
            const isRecommended = pack.id === snapshot.recommendedId
            const isOversized = typeof pack.bytes === 'number' && snapshot.maxZipBytes > 0 && pack.bytes > snapshot.maxZipBytes
            return <li key={pack.id} className="xmimo-qq-meme-item" data-oversized={isOversized ? 'true' : undefined}>
              <div className="xmimo-qq-meme-item-body">
                <strong>{pack.name}{isRecommended ? ` · ${t('whale.memeRecommendedBadge')}` : ''}</strong>
                <small>
                  v{pack.version} · {fill(t('whale.memeCount'), { count: pack.count })}
                  {typeof pack.bytes === 'number' && pack.bytes > 0 ? ` · ${formatBytes(pack.bytes)}` : ''}
                  {pack.maintainer ? ` · ${pack.maintainer}` : ''}
                  {pack.license ? ` · ${pack.license}` : ''}
                  {renderPackLinks(pack.homepage, pack.source, t)}
                </small>
                {pack.description ? <p>{pack.description}</p> : null}
                {isOversized ? <small className="xmimo-qq-meme-oversized-hint">
                  {fill(t('whale.memeOversizedHint'), { limit: formatBytes(snapshot.maxZipBytes) })}
                  <a className="xmimo-qq-meme-link" href={DSH_MEME_REPO_URL} target="_blank" rel="noopener noreferrer">dsh-meme ↗</a>
                  {t('whale.memeOversizedHintSuffix')}
                </small> : null}
              </div>
              <Button type="button" variant={isCurrent || isOversized ? 'outline' : 'primary'} size="sm" disabled={busy || installing || isCurrent || isOversized}
                onClick={() => { setPickerOpen(false); void runAction({ action: 'install', packId: pack.id }) }}>
                {isCurrent ? t('whale.memeInstalledBadge') : isOversized ? t('whale.memeOversizedBadge') : t('whale.memeUsePack')}
              </Button>
            </li>
          })}
        </ul>}
    </div> : null}

    <small className="xmimo-qq-meme-attribution">
      {t('whale.memeAttributionPrefix')}
      <a className="xmimo-qq-meme-link" href={DSH_MEME_PACKS_REPO_URL} target="_blank" rel="noopener noreferrer">dsh-meme-packs ↗</a>
      {t('whale.memeAttributionSuffix')}
      {' · '}
      <a className="xmimo-qq-meme-link" href={DSH_MEME_PACKS_LICENSES_URL} target="_blank" rel="noopener noreferrer">{t('whale.memeLicenses')} ↗</a>
    </small>
  </div>
}
