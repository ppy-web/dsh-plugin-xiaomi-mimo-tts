import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuChevronRight, LuPause, LuPlay } from 'react-icons/lu'
import type { AudioHistory } from '../history/audio-history.js'
import { historyTime, recentRecordings } from '../history/history-list.js'
import { HistoryReplay, isReplayPlaying } from '../history/history-replay.js'
import { isSpeechBusy, type SpeechActivity } from '../announcements/speech-activity.js'
import { studioTasks, useStudioState } from '../studio/studio-task-store.js'
import type { Translate } from '../localization.js'
import { waveformSource } from '../history/recording-waveform.js'
import { RecordingWave } from './recording-wave.js'

const noHistory = () => undefined
const noSubscription = () => noHistory
interface RecentProps {
  t: Translate
  minimal: boolean
  history: AudioHistory | undefined
  volume: number
  voiceRate: number
  speechActivity: SpeechActivity | undefined
  beforePlayback(): boolean
  onOpenHistory(): void
  expanded: boolean
  collapse(): void
  children: ReactNode
}

export function RecentRecordings({ t, minimal, history, volume, voiceRate, speechActivity, beforePlayback, onOpenHistory,
  expanded, collapse, children }: RecentProps) {
  const [bySource, setBySource] = useState(false)
  const grouped = bySource || expanded
  const { tasks, status } = useStudioState()
  const archive = useSyncExternalStore(history?.subscribe ?? noSubscription, history?.getSnapshot ?? noHistory, noHistory)
  const items = useMemo(() => recentRecordings(archive?.entries ?? [], tasks), [archive?.entries, tasks])
  const activeTask = tasks.some(task => task.status !== 'completed' && task.status !== 'canceled')
  const showGroups = grouped || !items.length
  // The merged list owns its IDs and lifetime. Archive-only eviction would stop studio playback.
  const [replay] = useState(() => new HistoryReplay(null, beforePlayback))
  const playback = useSyncExternalStore(replay.subscribe, replay.getSnapshot, replay.getSnapshot)
  useEffect(() => { void history?.ensureLoaded() }, [history])
  useEffect(() => {
    replay.activate()
    const stop = history?.onStopReplay(() => replay.pause())
    return () => {
      stop?.()
      replay.deactivate()
    }
  }, [history, replay])
  useEffect(() => speechActivity?.register(() => isSpeechBusy(replay.getSnapshot().status), () => replay.stop()), [speechActivity, replay])
  useEffect(() => { replay.configure(volume, voiceRate, beforePlayback) }, [replay, volume, voiceRate, beforePlayback])
  useEffect(() => {
    if (playback.entryId && (showGroups || !items.some(item => item.id === playback.entryId))) replay.stop()
  }, [items, playback.entryId, replay, showGroups])
  const locale = typeof document === 'undefined' ? undefined : document.documentElement.lang || undefined
  const date = useMemo(() => new Intl.DateTimeFormat(locale,
    { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }), [locale])
  if (minimal && !items.length && !activeTask && !expanded) return null
  return <section className="xmimo-work-section xmimo-work-recent">
    <div className="xmimo-work-quick-heading">
      <h2>{t('workbench.recent')}</h2>
      <div className="xmimo-work-record-tools">
        {!!items.length && <Button type="button" variant="ghost" size="sm" aria-pressed={grouped}
          onClick={() => {
            if (grouped) collapse()
            setBySource(!grouped)
          }}>
          {t(grouped ? 'workbench.timeline' : activeTask ? 'workbench.tasks' : 'workbench.bySource')}
        </Button>}
        {history && !showGroups && <Button type="button" variant="ghost" size="sm" className="xmimo-work-subtle-link" onClick={onOpenHistory}>
          {t('workbench.viewAll')}<LuChevronRight size={15} aria-hidden="true" />
        </Button>}
      </div>
    </div>
    {showGroups ? children : <ul className="xmimo-work-panel xmimo-work-records">
      {items.map(({ id, time, entry, task }) => {
        const title = (task ? task.title : entry.text.trim()) || t('archive.untitled')
        const source = task ? t('studio.title') : t(`archive.source${entry.source === 'preview' ? 'Preview' : entry.source === 'service' ? 'Service' : 'Conversation'}`)
        const active = playback.entryId === id
        const playing = isReplayPlaying(playback, id)
        const duration = active && playback.duration > 0 ? playback.duration : ((task ?? entry).durationMs ?? 0) / 1000
        const playable = !!task || (entry.bytes > 0 && !!(entry.audioUrl || entry.blob))
        const recording = task ? {
          id, voiceRateApplied: true, durationMs: task.durationMs ?? 0, bytes: task.audioSize ?? 0,
          audioUrl: studioTasks.audioUrl(task.id) + (status === 'demo' ? '' : '&v=' + task.updatedAt),
          format: status === 'demo' ? 'mp3' : 'wav',
        } as const : { ...entry, id }
        return <li key={id} data-playing={playing}>
          <span className="xmimo-record-cover" data-cover={task ? 'coast' : entry.source} aria-hidden="true" />
          <div className="xmimo-work-record-copy">
            <strong>{title}</strong>
            <small>{source} · <time dateTime={new Date(time).toISOString()}>{date.format(time)}</time>
              {entry && entry.status !== 'complete' && ' · ' + t('archive.partialTag')}
            </small>
            {active && playback.status === 'error' && <small className="xmimo-tts-failed" role="alert">{t(task ? 'studio.error.audioPlayback' : 'archive.playbackError')}</small>}
          </div>
          <RecordingWave source={waveformSource(recording)} elapsed={active ? playback.currentTime : 0} duration={duration} disabled={!playable} playing={playing}
            label={t('archive.playAt').replace('{title}', title.slice(0, 60))} onPlayAt={position => void replay.playAt(recording, position)} />
          <span className="xmimo-work-record-time">{duration > 0 ? historyTime(active ? playback.currentTime : duration) : '—'}</span>
          <Button type="button" variant="ghost" disabled={!playable} className="xmimo-work-record-play"
            aria-label={t(playing ? 'archive.quickStop' : 'archive.quickPlay').replace('{title}', title.slice(0, 60))} onClick={() => void replay.toggle(recording)}>
            {playing ? <LuPause size={15} aria-hidden="true" /> : <LuPlay size={15} aria-hidden="true" />}
          </Button>
        </li>
      })}
    </ul>}
  </section>
}
