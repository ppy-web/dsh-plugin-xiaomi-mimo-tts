import type { CallEntry } from '../call/call-entry.js'
import { lazyPanel } from '../lazy-panel.js'
import type { CallServices, CallWindowProps } from '../call/call-window.js'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactElement } from 'react'
import type { SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PlaybackController } from '../playback/playback-controller.js'
import { readComposerRecordingLevel, readComposerVoicePhase } from '../voice-input-activity.js'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../shared.js'
import type { Translate } from '../localization.js'
import { CaptionVisual } from './caption-visual.js'
import type { ReadingCaptions } from '../playback/reading-captions.js'
import { resolvedSettingsSnapshot, useSettingsSlice } from '../settings/scope.js'
import { useIsMainSessionView, type SessionRetainInfoSelector } from './session-retain-info.js'
const CallWindow = lazyPanel<CallWindowProps>(() => import('../call/call-window.js').then(module => module.CallWindow), { silentLoading: true })
interface ReadingCaptionBarProps extends CallServices {
  entry: CallEntry
  useAccess: (action: 'session/prompt' | 'session/cancel') => boolean
  sessionId: string; useSession: <T>(selector: (snapshot: SessionSnapshot) => T) => T; useSessionRetainInfo?: SessionRetainInfoSelector; playback: PlaybackController
  captions: ReadingCaptions; settings: ConfigForm<TtsSettings>; t: Translate
}
function callsEnabled(snapshot: ConfigFormSnapshot<TtsSettings>) { return snapshot.status === 'ready' && snapshot.value?.voiceCallEnabled === true }
function selectCaptionSettings(snapshot: ConfigFormSnapshot<TtsSettings>) {
  const { showReadingCaptions, showAudioResponse, audioResponseStyle } = resolvedSettingsSnapshot(snapshot)
  return { showReadingCaptions, showAudioResponse, audioResponseStyle, enabled: callsEnabled(snapshot) }
}
export function ReadingCaptionLines({ text, previousText, label }: { text: string; previousText: string; label: string }): ReactElement {
  return <section className="xmimo-reading-caption" role="region" aria-label={label} tabIndex={0}>
    {previousText && <div className="xmimo-reading-caption-previous" key={`previous:${previousText}`} aria-hidden="true" title={previousText}>{previousText}</div>}
    <div className="xmimo-reading-caption-current" title={text} key={`current:${text}`}>{text}</div>
  </section>
}
export function ReadingCaptionBar({ sessionId, useSession, useAccess, useSessionRetainInfo, playback, captions, settings, t, entry, ...services }: ReadingCaptionBarProps): ReactElement | null {
  const isMainSession = useIsMainSessionView(useSessionRetainInfo); const { showReadingCaptions, showAudioResponse, audioResponseStyle, enabled } = useSettingsSlice(settings, selectCaptionSettings)
  const subscribe = useCallback((listener: () => void) => showReadingCaptions ? captions.subscribe(listener) : () => {}, [captions, showReadingCaptions])
  const view = useSyncExternalStore(subscribe, captions.getSnapshot, captions.getSnapshot); const running = useSession(snapshot => snapshot.running)
  const [launch, setLaunch] = useState<{ sessionId: string; seat: HTMLElement | null } | null>(null)
  const available = useSession(snapshot => snapshot.openState === 'open' && !snapshot.removed && !snapshot.subagent)
  const blank = useSession(snapshot => snapshot.blank)
  const canCancel = useAccess('session/cancel')
  const canCall = useAccess('session/prompt') && isMainSession && available && enabled
  const anchor = useRef<HTMLDivElement>(null)
  const open = useCallback((seat?: HTMLElement | null) => {
    if (!callsEnabled(settings.getSnapshot())) return
    const fallback = anchor.current?.closest('[data-composer-seat]')
    setLaunch({ sessionId, seat: seat ?? (fallback instanceof HTMLElement ? fallback : null) })
  }, [sessionId, settings])
  const close = useCallback(() => setLaunch(null), [])
  const calling = canCall && launch?.sessionId === sessionId
  useEffect(() => {
    if (canCall) return entry.register(sessionId, open, close, calling)
  }, [entry, canCall, sessionId, open, close])
  useEffect(() => { entry.setCalling(sessionId, calling) }, [entry, sessionId, calling])
  useEffect(() => { if (!canCall || launch?.sessionId !== sessionId) setLaunch(null) }, [canCall, sessionId, launch])
  const readRecordingLevel = useCallback(() => readComposerRecordingLevel(anchor.current?.closest('[data-composer-seat]') ?? null), [])
  const [phase, setPhase] = useState('idle')
  useEffect(() => {
    const seat = anchor.current?.closest('[data-composer-seat]')
    if (blank || !showAudioResponse || !seat) { setPhase('idle'); return }
    const update = () => setPhase(readComposerVoicePhase(seat))
    const observer = new MutationObserver(update)
    observer.observe(seat, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-voice-activity'] })
    update()
    return () => observer.disconnect()
  }, [showAudioResponse, sessionId, calling, blank])
  const playbackView = useSyncExternalStore(playback.subscribe, playback.getSnapshot, playback.getSnapshot)
  const status = phase === 'transcribing' ? 'thinking' : phase === 'requesting' || phase === 'recording' ? 'listening' : playbackView.sessionId === sessionId && playbackView.status === 'playing' ? 'speaking' : playbackView.sessionId === sessionId && playbackView.status === 'loading' ? 'connecting' : playbackView.sessionId === sessionId && playbackView.status === 'error' ? 'error' : running ? 'thinking' : 'idle'
  const control = canCall ? { label: t('call.start'), onClick: () => open() } : undefined
  const showText = showReadingCaptions && view.sessionId === sessionId && !view.paused && !!view.text
  const [retained, setRetained] = useState<{ sessionId: string; text: string; previousText: string } | null>(null)
  useEffect(() => {
    if (showText) { setRetained({ sessionId, text: view.text, previousText: view.previousText }); return } const timer = window.setTimeout(() => setRetained(null), 500)
    return () => window.clearTimeout(timer)
  }, [showText, sessionId, view.text, view.previousText])
  const visibleText = showText ? view : showReadingCaptions && retained?.sessionId === sessionId ? retained : null
  const activeInSession = phase !== 'idle' || (playbackView.sessionId === sessionId && playbackView.status !== 'idle')
  const showVisual = showAudioResponse && (isMainSession || activeInSession)
  if (calling) return <CallWindow {...services} key={sessionId} sessionId={sessionId} running={running}
    launch={launch} anchor={launch.seat} scope={settings} canCancel={canCancel} variant={audioResponseStyle} captions={captions} playback={playback} t={t} onBack={() => setLaunch(null)} />
  if (blank || (!showVisual && visibleText === null)) return null
  return <div ref={anchor} className="xmimo-reading-caption-integrated">
    {showVisual && <CaptionVisual variant={audioResponseStyle} captions={captions} state={status} control={control} hoverable
      readRecordingLevel={phase === 'recording' ? readRecordingLevel : undefined} />}
    {visibleText && <div className={showText ? 'xmimo-caption-text' : 'xmimo-caption-text xmimo-caption-text-exiting'}>
      <ReadingCaptionLines text={visibleText.text} previousText={visibleText.previousText} label={t('settings.readingCaptions')} />
    </div>}
  </div>
}
