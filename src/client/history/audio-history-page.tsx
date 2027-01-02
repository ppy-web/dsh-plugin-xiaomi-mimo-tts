import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { Button, IconRefreshOutlineMedium, Modal, SegmentedControl, Tag, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { WorkbenchInput } from '../settings/controls/workbench-input.js'
import { waveformSource } from './recording-waveform.js'
import { RecordingWave } from '../settings/recording-wave.js'
import { LuChevronDown, LuDownload, LuSearch, LuTrash2 } from 'react-icons/lu'
import type { AudioHistory, AudioHistoryEntry } from './audio-history.js'
import type { Translate } from '../localization.js'
import { filterAudioHistory, HistoryDownloads, historyFileSize, historyTime } from './history-list.js'
import type { HistorySource, HistoryStatus } from './history-list.js'
import { HistoryReplay, isReplayPlaying } from './history-replay.js'
import type { HistoryReplayView } from './history-replay.js'
import { TTS_ARCHIVE_EMPTY_ASSET_ROUTE } from '../shared.js'
import type { SpeechActivity } from '../announcements/speech-activity.js'
import { isSpeechBusy } from '../announcements/speech-activity.js'
import { hostRoute } from '../host-route.js'
import { PlaybackIcon } from '../playback/playback-icon.js'
import { VoiceReadingSelect } from '../settings/voice-reading-select.js'
import { PanelStatusView } from '../lazy-panel.js'
import { extendTranslate } from '../core-localization.js'
import { historyEn, historyZh } from './history-copy.js'
import { HISTORY_CLIENT_STYLES } from '../style/history-styles.js'
import { useClientStyle } from '../style/inject.js'
import { useWarningToast } from '../use-warning-toast.js'

export interface AudioHistoryPageProps {
  history: AudioHistory
  t: Translate
  volume: number
  voiceRate: number
  minimalMode: boolean
  speechActivity?: SpeechActivity | undefined
  beforePlayback: () => boolean | void
  playbackControls: ReactNode
  onMaintenance?: (() => void) | undefined
}

interface HistoryRowProps {
  entry: AudioHistoryEntry
  t: Translate
  activePlayback: HistoryReplayView | null
  expanded: boolean
  pending: boolean
  onTogglePlay(entry: AudioHistoryEntry): void
  onPlayAt(entry: AudioHistoryEntry, position: number): void
  onSeek(time: number): void
  onToggleExpand(id: string): void
  onDownload(entry: AudioHistoryEntry): void
  onDeleteClick(entry: AudioHistoryEntry): void
}

const HistoryRow = memo(function HistoryRow({
  entry, t, activePlayback, expanded, pending, onTogglePlay, onPlayAt, onSeek, onToggleExpand, onDownload, onDeleteClick,
}: HistoryRowProps): ReactElement {
  const detailsId = useId()
  const label = entry.text.trim() || t('history.untitled')
  const shortLabel = label.slice(0, 60)
  const charCount = entry.textLength || Array.from(label).length
  const created = useMemo(() => {
    const date = new Date(entry.createdAt)
    return { iso: date.toISOString(), local: date.toLocaleString() }
  }, [entry.createdAt])
  const playable = entry.bytes > 0 && (entry.audioUrl !== undefined || entry.blob !== undefined)
  const busy = isReplayPlaying(activePlayback, entry.id)
  const playbackLabel = !playable ? t('history.unavailableAudio') : activePlayback
    ? t(busy ? 'history.pause' : activePlayback.status === 'error' ? 'history.retry' : 'history.play') : t('history.listen')
  const duration = activePlayback?.duration || (entry.durationMs ?? 0) / 1000
  const durationLabel = duration > 0 ? historyTime(duration) : '—'
  return <li className="xmimo-archive-row" data-active={!!activePlayback}>
    <div className="xmimo-archive-summary">
      <span className="xmimo-record-cover" data-cover={entry.source} aria-hidden="true" />
      <Tooltip label={playbackLabel} side="top" portal>
        <Button variant={busy ? 'primary' : 'outline'} disabled={!playable} className="xmimo-archive-play"
          aria-label={playbackLabel + ' · ' + shortLabel} onClick={() => onTogglePlay(entry)}>
          {activePlayback?.status === 'error' ? <IconRefreshOutlineMedium size={16} aria-hidden="true" /> : <PlaybackIcon state={busy ? 'pause' : 'play'} />}
        </Button>
      </Tooltip>
      <Button className="xmimo-archive-copy" aria-controls={expanded ? detailsId : undefined} aria-expanded={expanded}
        aria-label={t('history.expand') + ' · ' + shortLabel} onClick={() => onToggleExpand(entry.id)}>
        <span className="xmimo-archive-title">{label}</span>
        <span className="xmimo-archive-meta">{[t(`history.${entry.source}`), entry.configLabel, durationLabel].filter(Boolean).join(' · ')}</span>
        <LuChevronDown size={15} aria-hidden="true" />
      </Button>
      <RecordingWave source={waveformSource(entry)} elapsed={activePlayback?.currentTime ?? 0} duration={duration} disabled={!playable} playing={busy}
        label={t('archive.playAt').replace('{title}', shortLabel)} onPlayAt={position => onPlayAt(entry, position)} />
      <Tag tone={entry.status === 'complete' ? 'success' : entry.status === 'failed' ? 'danger' : 'warning'}>{t(`history.status.${entry.status}`)}</Tag>
      <div className="xmimo-archive-actions">
        <Tooltip label={playable ? t('history.download') : t('history.unavailableAudio')} portal side="top">
          <Button disabled={!playable} aria-label={t('history.download') + ' · ' + shortLabel} onClick={() => onDownload(entry)}>
            <LuDownload size={16} aria-hidden="true" />
          </Button>
        </Tooltip>
        <Tooltip label={t('history.delete')} side="top" portal>
          <Button disabled={pending} className="xmimo-danger-action" aria-haspopup="dialog"
            aria-label={t('history.delete') + ' · ' + shortLabel} onClick={() => onDeleteClick(entry)}>
            <LuTrash2 size={16} aria-hidden="true" />
          </Button>
        </Tooltip>
      </div>
    </div>
    {activePlayback && <div className="xmimo-archive-player" role="group" aria-label={t('history.player')}>
      <input type="range" min={0} max={activePlayback.duration || 1} step={0.1}
        value={Math.min(activePlayback.currentTime, activePlayback.duration || 1)} disabled={activePlayback.duration <= 0 || activePlayback.status === 'error'}
        aria-label={t('history.seek')} aria-valuetext={historyTime(activePlayback.currentTime) + ' / ' + durationLabel}
        onChange={event => onSeek(Number(event.currentTarget.value))} />
      <span>{historyTime(activePlayback.currentTime)} / {durationLabel}</span>
      <span className={activePlayback.status === 'error' ? 'xmimo-tts-failed' : undefined} role="status">
        {t(activePlayback.status === 'error' ? `history.error.${activePlayback.error ?? 'failed'}` : `history.state.${activePlayback.status}`)}
      </span>
    </div>}
    {expanded && <section id={detailsId} className="xmimo-archive-detail">
      <h3>{t('history.details')}</h3>
      <dl>
        <dt>{t('history.created')}</dt><dd><time dateTime={created.iso}>{created.local}</time></dd>
        <dt>{t('history.file')}</dt><dd>{entry.format.toUpperCase()} · {historyFileSize(entry.bytes)}</dd>
        {entry.engine && <><dt>{t('history.engine')}</dt><dd>{entry.engine}</dd></>}
        {entry.configLabel && <><dt>{t('history.voice')}</dt><dd>{entry.configLabel}</dd></>}
        {entry.partCount !== undefined && <><dt>{t('history.parts')}</dt><dd>{entry.partCount}</dd></>}
      </dl>
      <h3>{t('history.content')} · {charCount} {t('history.characters')}</h3>
      <p>{label}</p>
    </section>}
  </li>
})

const HISTORY_DICTS = { zh: historyZh, en: historyEn }
export function AudioHistoryPage({ history, t: rawT, volume, voiceRate, minimalMode, speechActivity, beforePlayback,
  playbackControls, onMaintenance }: AudioHistoryPageProps): ReactElement {
  const t = useMemo(() => extendTranslate(rawT, HISTORY_DICTS), [rawT])
  const view = useSyncExternalStore(history.subscribe, history.getSnapshot)
  const [replay] = useState(() => new HistoryReplay(history, beforePlayback))
  useEffect(() => speechActivity?.register(() => isSpeechBusy(replay.getSnapshot().status), () => replay.stop()), [speechActivity, replay])
  const playback = useSyncExternalStore(replay.subscribe, replay.getSnapshot)
  const [downloads] = useState(() => new HistoryDownloads())
  const [query, setQuery] = useState('')
  const [source, setSource] = useState<HistorySource>('all')
  const [status, setStatus] = useState<HistoryStatus>('all')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'all' | AudioHistoryEntry | null>(null)
  const [pending, setPending] = useState(false)
  const [downloadError, setDownloadError] = useState(false)
  const [showDeleteError, deleteErrorToast] = useWarningToast()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0
  }, [query, source, status])
  const id = useId()
  useClientStyle('history', HISTORY_CLIENT_STYLES)
  useEffect(() => history.watchView(), [history])
  useEffect(() => {
    replay.activate()
    return () => { replay.deactivate(); downloads.dispose() }
  }, [history, replay, downloads])
  useEffect(() => { replay.configure(volume, voiceRate, beforePlayback) }, [replay, volume, voiceRate, beforePlayback])
  const hasEntries = view.entries.length > 0
  const entries = useMemo(() => filterAudioHistory(view.entries, query, source, status), [view.entries, query, source, status])
  const complete = entries.filter(entry => entry.status === 'complete').length
  const capacity = history.getCapacity()
  useEffect(() => {
    if (playback.entryId && !entries.some(entry => entry.id === playback.entryId)) replay.stop()
  }, [entries, playback.entryId, replay])
  const mutate = async (): Promise<void> => {
    if (!confirm || pending) return
    setPending(true)
    setDownloadError(false)
    try {
      if (confirm === 'all') await history.clear()
      else await history.remove(confirm.id)
      if (confirm === 'all' || confirm.id === expanded) setExpanded(null)
      if (!history.getSnapshot().entries.length) { setQuery(''); setSource('all'); setStatus('all') }
      requestAnimationFrame(() => (searchRef.current ?? headingRef.current)?.focus({ preventScroll: true }))
    } catch { showDeleteError(t('history.actionFailed')) }
    finally { setConfirm(null); setPending(false) }
  }
  const download = useCallback((entry: AudioHistoryEntry): void => { setDownloadError(false); try { downloads.download(entry) } catch { setDownloadError(true) } }, [downloads])
  const seek = useCallback((time: number): void => { replay.seek(time) }, [replay])
  const toggleExpand = useCallback((id: string): void => { setExpanded(current => current === id ? null : id) }, [])
  return <div className="xmimo-work-columns xmimo-archive">
    <section className="xmimo-work-panel xmimo-archive-list" aria-label={t('history.title')}>
      <h2 ref={headingRef} tabIndex={-1}>{t('history.readings')}<span className="xmimo-archive-count">{entries.length}</span></h2>
      {hasEntries && <div className="xmimo-archive-stats">
        <span>{t('history.status.complete')} {complete}</span>
        <span>{t('history.status.partial')} {entries.length - complete}</span>
      </div>}
      {hasEntries && <div className="xmimo-archive-toolbar">
        <WorkbenchInput type="search" ref={searchRef} aria-label={t('history.search')} placeholder={t('history.search')} value={query}
          icon={<LuSearch size={16} aria-hidden="true" />} onChange={event => setQuery(event.currentTarget.value)} />
        <VoiceReadingSelect size="md" label={t('history.source')} value={source} disabled={pending} buttonVariant="outline"
          options={(['all', 'conversation', 'preview', 'service'] as const).map(value => ({ id: value, label: t(`history.${value}`) }))}
          onSelect={value => setSource(value as HistorySource)} />
        <SegmentedControl id={id} label={t('history.status')} value={status}
          options={(['all', 'complete', 'incomplete'] as const).map(value => ({ value, label: t(value === 'all' ? 'history.all' : value === 'complete' ? 'history.status.complete' : 'history.status.partial') }))}
          onChange={setStatus} />
        <Button variant="outline" className="xmimo-danger-action" aria-haspopup="dialog"
          disabled={pending || view.status === 'loading'} onClick={() => setConfirm('all')}>
          <LuTrash2 size={14} aria-hidden="true" />{t('history.clear')}
        </Button>
      </div>}
      {view.status === 'memory' && <p className="xmimo-archive-warning" role="status">{t('history.memory')}</p>}
      {view.skipped && <p className="xmimo-archive-warning" role="status">{t('history.skipped')}</p>}
      {downloadError && <p className="xmimo-tts-failed" role="alert">{t('history.actionFailed')}</p>}
      {deleteErrorToast}
      {view.status === 'loading' ? <PanelStatusView message={t('history.loading')} compact />
        : !hasEntries ? <div className="xmimo-archive-empty" role="status">
          {!minimalMode && <img src={hostRoute(TTS_ARCHIVE_EMPTY_ASSET_ROUTE)} width={132} height={132} alt="" />}
          <p>{t('history.empty')}</p>
        </div>
        : !entries.length ? <div className="xmimo-archive-empty">
          <p role="status">{t('history.noResults')}</p>
          <Button variant="outline" onClick={() => { setQuery(''); setSource('all'); setStatus('all') }}>{t('history.resetFilters')}</Button>
        </div>
        : <ul className="xmimo-archive-items" ref={listRef} tabIndex={0} aria-label={t('history.readings')}>
          {entries.map(entry => <HistoryRow key={entry.id} entry={entry} t={t}
            activePlayback={entry.id === playback.entryId ? playback : null} expanded={expanded === entry.id}
            pending={pending} onTogglePlay={replay.toggle} onPlayAt={replay.playAt} onSeek={seek} onToggleExpand={toggleExpand}
            onDownload={download} onDeleteClick={setConfirm} />)}
        </ul>}
    </section>
    <div className="xmimo-work-stack">
      <section className="xmimo-work-panel">
        <h2>{t('workbench.reading')}</h2>
        {playbackControls}
      </section>
      {view.status !== 'loading' && <section className="xmimo-work-panel">
        <h2>{t('history.storage')}</h2>
        <dl className="xmimo-archive-usage">
          <dt>{t('history.location')}</dt>
          <dd>{t(history.storageLocation === 'temporary' ? 'history.temporary' : history.storageLocation === 'browser' ? 'history.savedBrowser' : 'history.savedHost')}</dd>
          <dt>{t('history.recordings')}</dt><dd>{view.entries.length} / {capacity.entries}</dd>
          <dt>{t('history.bytes')}</dt><dd>{historyFileSize(view.totalBytes)} / {historyFileSize(capacity.bytes)}</dd>
        </dl>
        {onMaintenance && <Button variant="outline" onClick={onMaintenance}>{t('workbench.maintenance')}</Button>}
      </section>}
    </div>
    {confirm && <Modal open tone="warning" title={t(confirm === 'all' ? 'history.clear' : 'history.confirmDelete')}
      description={confirm === 'all' ? t('history.clearConfirm') : (confirm.text || t('history.untitled')).slice(0, 140)}
      closeLabel={t('history.cancel')} onClose={() => { if (!pending) setConfirm(null) }}
      footer={<>
        <Button variant="outline" data-modal-autofocus disabled={pending} onClick={() => setConfirm(null)}>{t('history.cancel')}</Button>
        <Button variant="outline" className="xmimo-danger-action" disabled={pending} onClick={() => void mutate()}>
          {t(confirm === 'all' ? 'history.confirmClear' : 'history.confirmDelete')}
        </Button>
      </>} />}
  </div>
}
