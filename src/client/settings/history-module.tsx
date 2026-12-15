import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactElement, type RefObject } from 'react'
import { Button, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { GoHistory, RiExternalLinkLine, RiPauseMiniFill, RiPlayMiniFill } from '../icons.js'
import { TTS_HISTORY_EMPTY_ASSET_ROUTE } from '../shared.js'
import { hostRoute } from '../host-route.js'
import type { AudioHistory, AudioHistoryEntry } from '../history/audio-history.js'
import { historyFileSize } from '../history/history-list.js'
import { HistoryReplay } from '../history/history-replay.js'
import { isSpeechBusy, type SpeechActivity } from '../announcements/speech-activity.js'
import type { LocaleKey, Translate } from '../localization.js'
import { CollapsibleModule } from './collapsible-module.js'
import { TactileButton } from './controls/tactile-button.js'

const RECENT_HISTORY_COUNT = 6
const SOURCE_ORDER = ['conversation', 'preview', 'service'] as const
const SOURCE_KEYS: Record<AudioHistoryEntry['source'], LocaleKey> = {
  conversation: 'archive.sourceConversation',
  preview: 'archive.sourcePreview',
  service: 'archive.sourceService',
}

export interface HistoryModuleProps {
  history: AudioHistory
  t: Translate
  open: boolean
  minimal: boolean
  volume: number
  voiceRate: number
  speechActivity?: SpeechActivity | undefined
  enterButtonRef?: RefObject<HTMLButtonElement | null> | undefined
  onToggleOpen: () => void
  onOpenHistory: () => void
  onPreloadHistory?: (() => void) | undefined
  beforePlayback: () => boolean
}

export function HistoryModule({
  history, t, open, minimal, volume, voiceRate, speechActivity, enterButtonRef,
  onToggleOpen, onOpenHistory, onPreloadHistory, beforePlayback,
}: HistoryModuleProps): ReactElement {
  const view = useSyncExternalStore(history.subscribe, history.getSnapshot, history.getSnapshot)
  const [replay] = useState(() => new HistoryReplay(history, beforePlayback))
  const playback = useSyncExternalStore(replay.subscribe, replay.getSnapshot, replay.getSnapshot)

  useEffect(() => { void history.ensureLoaded() }, [history])
  useEffect(() => {
    replay.activate()
    return () => { replay.deactivate() }
  }, [replay])
  useEffect(() => { replay.configure(volume, voiceRate, beforePlayback) }, [replay, volume, voiceRate, beforePlayback])
  useEffect(() => speechActivity?.register(() => isSpeechBusy(replay.getSnapshot().status), () => replay.stop()), [speechActivity, replay])
  useEffect(() => { if (!open) replay.stop() }, [open, replay])

  const { recentEntries, totalBytes, sourceCounts } = useMemo(() => {
    const counts: Record<AudioHistoryEntry['source'], number> = { conversation: 0, preview: 0, service: 0 }
    let bytes = 0
    for (const entry of view.entries) {
      bytes += entry.bytes
      counts[entry.source] += 1
    }
    const sorted = [...view.entries].sort((a, b) => b.createdAt - a.createdAt)
    return { recentEntries: sorted.slice(0, RECENT_HISTORY_COUNT), totalBytes: bytes, sourceCounts: counts }
  }, [view.entries])

  const locale = typeof document === 'undefined' ? undefined : document.documentElement?.lang || undefined
  const archiveDateFormat = useMemo(() => new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }), [locale])

  const toggleQuickPlay = useCallback((entry: AudioHistoryEntry): void => {
    const current = replay.getSnapshot()
    const busy = current.status === 'loading' || current.status === 'playing'
    if (entry.id === current.entryId && busy) replay.pause()
    else void replay.play(entry)
  }, [replay])

  const openArchive = useCallback((): void => {
    replay.stop()
    onOpenHistory()
  }, [replay, onOpenHistory])

  return <CollapsibleModule
    className="xmimo-tts-settings-module xmimo-tts-history-module"
    ariaLabel={t('archive.title')}
    searchGroups={['history']}
    open={open}
    onToggle={onToggleOpen}
    interactiveSummary
    title={<span className="xmimo-ui-module-title">
      <GoHistory size={14} aria-hidden="true" focusable="false" />
      <span>{t('archive.title')}</span>
      <span className="xmimo-ui-module-subtitle">{t('archive.subtitle')}</span>
    </span>}
    summary={<span className="xmimo-ui-summary">
      <TactileButton
        ref={enterButtonRef}
        className="xmimo-tts-studio-enter-tag xmimo-tts-history-enter-tag"
        title={t('archive.enter')}
        aria-label={t('archive.enter')}
        onPointerEnter={onPreloadHistory}
        onFocus={onPreloadHistory}
        onClick={event => { event.stopPropagation(); openArchive() }}
      >
        <RiExternalLinkLine size={12} aria-hidden="true" />
        <span>{t('archive.enter')}</span>
      </TactileButton>
      {view.status === 'loading'
        ? <span>{t('archive.loading')}</span>
        : view.entries.length === 0
          ? <span>{t('archive.summaryEmpty')}</span>
          : <>
            <span>{view.entries.length} {t('archive.summaryCount')}</span>
            <span>{historyFileSize(totalBytes)}</span>
            {SOURCE_ORDER.filter(source => sourceCounts[source] > 0).map(source => (
              <span key={source}>{t(SOURCE_KEYS[source])} {sourceCounts[source]}</span>
            ))}
            {view.status === 'memory' ? <span>{t('archive.temporary')}</span> : null}
          </>}
    </span>}
  >
    <div className="xmimo-tts-studio-card-body xmimo-tts-history-card-body">
      {playback.status === 'error' ? <p className="xmimo-tts-failed" role="alert">{t('archive.playbackError')}</p> : null}
      {view.status === 'loading'
        ? <div className="xmimo-tts-studio-empty xmimo-tts-history-card-empty" role="status"><p>{t('archive.loading')}</p></div>
        : recentEntries.length === 0
          ? <div className="xmimo-tts-studio-empty xmimo-tts-history-card-empty" role="status">
            {!minimal ? <img className="xmimo-tts-studio-empty-whale" src={hostRoute(TTS_HISTORY_EMPTY_ASSET_ROUTE)} width={96} height={96} alt="" aria-hidden="true" /> : null}
            <strong>{t('archive.emptyTitle')}</strong>
            <p>{t('archive.emptyHint')}</p>
          </div>
          : <>
            <section className="xmimo-tts-studio-archive-strip" aria-label={t('archive.recentLabel')}>
              <ul className="xmimo-tts-studio-archive-list">
                {recentEntries.map((entry, index) => {
                  const label = entry.text.trim() || t('archive.untitled')
                  const playable = entry.bytes > 0 && (entry.audioUrl !== undefined || entry.blob !== undefined)
                  const playing = playback.entryId === entry.id && (playback.status === 'loading' || playback.status === 'playing')
                  const playLabel = t(playing ? 'archive.quickStop' : 'archive.quickPlay').replace('{title}', label.slice(0, 60))
                  return <li key={entry.id} className="xmimo-tts-studio-archive-card" data-playing={playing ? 'true' : undefined}>
                    <div className="xmimo-tts-studio-archive-card-head">
                      <div className="xmimo-tts-studio-archive-title-row">
                        <strong title={label}>{label}</strong>
                        {index === 0 ? <span className="xmimo-tts-studio-new-tag">NEW</span> : null}
                        {entry.status !== 'complete' ? <Tag tone="warning">{t('archive.partialTag')}</Tag> : null}
                      </div>
                      <Button
                        type="button" variant="ghost" size="sm" disabled={!playable} className="xmimo-tts-studio-archive-play"
                        data-playing={playing ? 'true' : undefined} aria-label={playLabel} title={playLabel}
                        onClick={() => toggleQuickPlay(entry)}
                      >
                        {playing ? <RiPauseMiniFill size={16} aria-hidden="true" /> : <RiPlayMiniFill size={16} aria-hidden="true" />}
                      </Button>
                    </div>
                    <div className="xmimo-tts-studio-archive-meta">
                      <span className="xmimo-tts-history-card-source">{t(SOURCE_KEYS[entry.source])}</span>
                      {entry.configLabel ? <span>{entry.configLabel}</span> : null}
                      <span>{entry.format.toUpperCase()} · {historyFileSize(entry.bytes)}</span>
                      <time dateTime={new Date(entry.createdAt).toISOString()}>{archiveDateFormat.format(new Date(entry.createdAt))}</time>
                    </div>
                  </li>
                })}
              </ul>
            </section>
            <div className="xmimo-tts-history-card-foot">
              <span className="xmimo-tts-history-card-storage">{view.entries.length} {t('archive.summaryCount')} · {historyFileSize(totalBytes)} · {t('archive.limitHint')}</span>
              <Button
                type="button" variant="outline" size="sm" className="xmimo-tts-history-card-more"
                onPointerEnter={onPreloadHistory} onFocus={onPreloadHistory} onClick={openArchive}
              >
                <span>{view.entries.length > RECENT_HISTORY_COUNT ? `${t('archive.viewAll')} (${view.entries.length})` : t('archive.enter')}</span>
                <RiExternalLinkLine size={13} aria-hidden="true" />
              </Button>
            </div>
          </>}
    </div>
  </CollapsibleModule>
}
