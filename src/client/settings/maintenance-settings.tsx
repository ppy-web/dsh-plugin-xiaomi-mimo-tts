import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { TTS_ARCHIVE_ALL_ROUTE, TTS_ARCHIVE_STATS_ROUTE, TTS_DESKTOP_WRITE_HEADER, TTS_MAINTENANCE_ROUTE } from '../../constants.js'
import type { ArchiveStats } from '../../types/archive.js'
import type { AudioHistory } from '../history/audio-history.js'
import { historyFileSize } from '../history/history-list.js'
import { hostRoute } from '../host-route.js'
import { RiArrowDownSLine, RiDeleteBin6Line, RiEqualizerLine, RiFileList2Line, RiRefreshLine } from '../icons.js'
import type { LocaleKey, Translate } from '../localization.js'
import { OpenApiSettings, type OpenApiSettingsProps } from './open-api-settings.js'
import { useSettingsSearch } from './settings-search-context.js'
import { useNestedDisclosure } from './use-nested-disclosure.js'
import { SettingFieldHeading } from './field-heading.js'

type Action = 'compact' | 'reset' | 'clear-data' | 'clear-archive'
export interface MaintenanceControlsProps { disabled: boolean; onReset: () => void; history?: AudioHistory | undefined }

export function MaintenanceSettings({ t, parentOpen, openApi, controls }: {
  t: Translate; parentOpen: boolean; openApi: OpenApiSettingsProps; controls?: MaintenanceControlsProps | undefined
}) {
  const { result, hide } = useSettingsSearch()
  const showInSearch = result?.groups.has('maintenance') ?? false
  const disclosure = useNestedDisclosure(parentOpen, showInSearch)
  return <details {...disclosure} className="xmimo-tts-more-settings" hidden={result !== null && !showInSearch}>
    <summary hidden={showInSearch}>
      <RiEqualizerLine className="xmimo-tts-more-settings-icon" size={20} aria-hidden="true" />
      <span className="xmimo-tts-more-settings-copy">
        <span>{t('maintenance.title')}</span>
        {controls ? <span className="xmimo-tts-more-settings-hint">{t('maintenance.summary')}</span> : null}
      </span>
      <RiArrowDownSLine className="xmimo-tts-voice-picker-chevron" size={16} aria-hidden="true" />
    </summary>
    <div className="xmimo-tts-more-settings-body">
      <OpenApiSettings {...openApi} />
      {controls ? <MaintenanceControls {...controls} t={t} hidden={hide('maintenance')} /> : null}
    </div>
  </details>
}

function MaintenanceControls({ t, disabled, onReset, history, hidden }: MaintenanceControlsProps & { t: Translate; hidden: boolean }) {
  const id = useId()
  const [confirm, setConfirm] = useState<'reset' | 'clear-data' | 'clear-archive' | null>(null)
  const [working, setWorking] = useState(false)
  const [cleanup, setCleanup] = useState<'idle' | 'pending' | 'failed'>('idle')
  const [archiveStats, setArchiveStats] = useState<ArchiveStats | null>(null)
  const [archiveStatsLoaded, setArchiveStatsLoaded] = useState(false)
  const [notice, setNotice] = useState<LocaleKey | null>(null)
  const busy = useRef(false)

  const refreshArchiveStats = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(hostRoute(TTS_ARCHIVE_STATS_ROUTE), signal ? { signal } : undefined)
      if (!response.ok) { setArchiveStats(null); return }
      const data = await response.json() as ArchiveStats
      if (typeof data.count === 'number' && typeof data.bytes === 'number' && typeof data.directory === 'string') {
        setArchiveStats(data)
      }
    } catch {
      if (!signal?.aborted) setArchiveStats(null)
    } finally {
      if (!signal?.aborted) setArchiveStatsLoaded(true)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void fetch(hostRoute(TTS_MAINTENANCE_ROUTE), { signal: controller.signal }).then(async response => {
      if (!response.ok) return
      const status = await response.json()
      if (status.pending === true) setCleanup(status.failed === true ? 'failed' : 'pending')
    }).catch(() => {})
    void refreshArchiveStats(controller.signal)
    return () => controller.abort()
  }, [refreshArchiveStats])

  useEffect(() => {
    if (!history) return
    return history.subscribe(() => { void refreshArchiveStats() })
  }, [history, refreshArchiveStats])

  const run = async (action: Action) => {
    if (disabled || busy.current) return
    busy.current = true
    setConfirm(null)
    setWorking(true)
    setNotice(null)
    try {
      if (action === 'clear-archive') {
        if (history) {
          await history.clear()
        } else {
          const response = await fetch(hostRoute(TTS_ARCHIVE_ALL_ROUTE), {
            method: 'DELETE',
            headers: { [TTS_DESKTOP_WRITE_HEADER]: '1' },
          })
          if (!response.ok) throw new Error('archive-clear-failed')
        }
        await refreshArchiveStats()
        setNotice('maintenance.archiveCleared')
        return
      }
      const response = await fetch(hostRoute(TTS_MAINTENANCE_ROUTE), {
        method: 'POST', headers: { 'content-type': 'application/json', [TTS_DESKTOP_WRITE_HEADER]: '1' }, body: JSON.stringify({ action }),
      })
      if (!response.ok) throw new Error('maintenance-failed')
      const result = await response.json()
      if (action === 'clear-data' && result.pending === true) setCleanup('pending')
      else if (typeof result.changed === 'number' && typeof result.failed === 'number') {
        if (action === 'reset' && (result.changed > 0 || result.failed === 0)) onReset()
        setNotice(result.failed > 0 ? (result.changed > 0 ? 'maintenance.partial' : 'maintenance.failed')
          : action === 'reset' ? 'maintenance.resetDone' : result.changed > 0 ? 'maintenance.compactDone' : 'maintenance.alreadyCompact')
      } else throw new Error('maintenance-failed')
    } catch {
      setNotice('maintenance.failed')
    } finally {
      busy.current = false
      setWorking(false)
    }
  }

  const unavailable = disabled || working
  const archiveStatsSummary = archiveStats
    ? t('maintenance.archiveStats')
      .replace('{count}', String(archiveStats.count))
      .replace('{maxEntries}', String(archiveStats.maxEntries))
      .replace('{used}', historyFileSize(archiveStats.bytes))
      .replace('{max}', historyFileSize(archiveStats.maxBytes))
    : null

  return <div className="xmimo-tts-maintenance-controls" hidden={hidden}>
    <section className="xmimo-tts-maintenance-row" aria-labelledby={`${id}-settings`}>
      <div className="xmimo-tts-format">
        <SettingFieldHeading label={<span id={`${id}-settings`}>{t('maintenance.settingsTitle')}</span>} resettable={false} disabled={unavailable} />
        <p className="xmimo-tts-maintenance-note">{t('maintenance.settingsHint')}</p>
      </div>
      <div className="xmimo-tts-maintenance-actions">
        <Button type="button" size="sm" variant="outline" disabled={unavailable} onClick={() => { void run('compact') }}>
          <RiFileList2Line size={14} aria-hidden="true" /><span>{t('maintenance.compact')}</span>
        </Button>
        <Button type="button" size="sm" variant="ghost" aria-haspopup="dialog" disabled={unavailable} onClick={() => setConfirm('reset')}>
          <RiRefreshLine size={14} aria-hidden="true" /><span>{t('maintenance.reset')}</span>
        </Button>
      </div>
    </section>
    <section className="xmimo-tts-maintenance-row" aria-labelledby={`${id}-archive`}>
      <div className="xmimo-tts-format">
        <SettingFieldHeading label={<span id={`${id}-archive`}>{t('maintenance.archiveTitle')}</span>} resettable={false} disabled={unavailable} />
        <p className="xmimo-tts-maintenance-note">{t('maintenance.archiveHint')}</p>
        {archiveStats ? <>
          <p className="xmimo-tts-maintenance-note">{archiveStatsSummary}</p>
          <p className="xmimo-tts-maintenance-note xmimo-tts-archive-path">{t('maintenance.archivePath').replace('{path}', archiveStats.directory)}</p>
        </> : archiveStatsLoaded ? <p className="xmimo-tts-maintenance-note">{t('maintenance.archiveUnavailable')}</p> : null}
      </div>
      <div className="xmimo-tts-maintenance-actions">
        <Button type="button" size="sm" variant="outline" className="xmimo-danger-action" aria-haspopup="dialog" disabled={unavailable || (archiveStats !== null && archiveStats.count === 0)} onClick={() => setConfirm('clear-archive')}>
          <RiDeleteBin6Line size={14} aria-hidden="true" /><span>{t('maintenance.clearArchive')}</span>
        </Button>
      </div>
    </section>
    <section className="xmimo-tts-maintenance-row" aria-labelledby={`${id}-data`}>
      <div className="xmimo-tts-format">
        <SettingFieldHeading label={<span id={`${id}-data`}>{t('maintenance.dataTitle')}</span>} resettable={false} disabled={unavailable} />
        <p className="xmimo-tts-maintenance-note">{t('maintenance.dataHint')}</p>
      </div>
      <div className="xmimo-tts-maintenance-actions">
        <Button type="button" size="sm" variant="outline" className="xmimo-danger-action" aria-haspopup="dialog" disabled={unavailable || cleanup !== 'idle'} onClick={() => setConfirm('clear-data')}>
          <RiDeleteBin6Line size={14} aria-hidden="true" /><span>{t('maintenance.clearData')}</span>
        </Button>
      </div>
    </section>
    <div className="xmimo-tts-maintenance-feedback xmimo-tts-maintenance-note" role="status">
      {cleanup === 'pending' ? <p>{t('maintenance.pending')}</p> : null}
      {cleanup === 'failed' ? <p className="xmimo-tts-failed">{t('maintenance.dataFailed')}</p> : null}
      {working ? <p>{t('maintenance.working')}</p> : notice ? <p className={notice === 'maintenance.failed' || notice === 'maintenance.partial' ? 'xmimo-tts-failed' : undefined}>{t(notice)}</p> : null}
    </div>
    {confirm ? <Modal
      open tone="warning"
      title={t(confirm === 'reset' ? 'maintenance.reset' : confirm === 'clear-archive' ? 'maintenance.clearArchive' : 'maintenance.clearData')}
      description={t(confirm === 'reset' ? 'maintenance.confirmReset' : confirm === 'clear-archive' ? 'maintenance.confirmArchive' : 'maintenance.confirmData')}
      closeLabel={t('studio.action.cancel')} onClose={() => setConfirm(null)}
      footer={<>
        <Button type="button" variant="outline" data-modal-autofocus onClick={() => setConfirm(null)}>{t('studio.action.cancel')}</Button>
        <Button type="button" variant="outline" className="xmimo-danger-action" disabled={unavailable} onClick={() => { void run(confirm) }}>
          {t(confirm === 'reset' ? 'maintenance.confirmResetButton' : confirm === 'clear-archive' ? 'maintenance.confirmArchiveButton' : 'maintenance.confirmDataButton')}
        </Button>
      </>}
    /> : null}
  </div>
}
