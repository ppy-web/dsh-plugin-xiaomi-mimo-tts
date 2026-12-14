import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../shared.js'
import { LuMicOff, LuPhone } from 'react-icons/lu'
import { LuSettings } from '../icons.js'
import { observeSettingsSlice, resolvedSettingsSnapshot } from '../settings/scope.js'
import { CallOptionsPanel, InputLevel } from './call-options.js'
import { Button, IconChevronDownOutlineRegular, IconMicrophoneOutlineRegular, IconStopFillRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { CALL_WHALE_ROUTE } from '../../constants.js'
import type { AudioResponseStyle } from '../../types/settings.js'
import { CaptionVisual } from '../conversation/caption-visual.js'
import type { OrbState } from '../conversation/voiceorbs/lib/orb-state.js'
import { hostRoute } from '../host-route.js'
import type { Translate } from '../localization.js'
import type { ReadingCaptions } from '../playback/reading-captions.js'
import { useClientStyle } from '../style/inject.js'
import { CallSession, INITIAL, type CallOptions, type CallView } from './call-session.js'
import style from './call.css?raw'
export type { CallServices } from './call-session.js'

export interface CallWindowProps extends CallOptions {
  launch: object
  scope: ConfigForm<TtsSettings>
  canCancel: boolean
  variant: AudioResponseStyle
  running: boolean
  captions: ReadingCaptions
  playback: CallOptions['playback'] & { subscribe: (listener: () => void) => () => void }
  t: Translate
  onBack: () => void
}

function useFloatingWindow() {
  const panel = useRef<HTMLElement>(null)
  const grab = useRef<{ x: number; y: number } | null>(null)
  function move(x: number, y: number) {
    const el = panel.current
    if (!el) return
    el.style.left = Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8)) + 'px'
    el.style.top = Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8)) + 'px'
  }
  useLayoutEffect(() => {
    const el = panel.current!
    const clamp = () => move(el.offsetLeft, el.offsetTop)
    const observer = new ResizeObserver(clamp)
    observer.observe(el)
    window.addEventListener('resize', clamp)
    return () => { observer.disconnect(); window.removeEventListener('resize', clamp) }
  }, [])
  const handle = {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (event.button || !panel.current) return
      event.currentTarget.setPointerCapture(event.pointerId)
      grab.current = { x: event.clientX - panel.current.offsetLeft, y: event.clientY - panel.current.offsetTop }
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      if (grab.current && event.currentTarget.hasPointerCapture(event.pointerId)) move(event.clientX - grab.current.x, event.clientY - grab.current.y)
    },
    onLostPointerCapture() { grab.current = null },
  }
  return { panel, handle }
}

function Duration({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!since) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [since])
  const seconds = since ? Math.max(0, Math.floor((now - since) / 1000)) : 0
  return <time>{[Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, '0')).join(':')}</time>
}

export function CallWindow(props: CallWindowProps) {
  useClientStyle('call', style)
  const { t, onBack, sessionId, launch, scope, canCancel, observedTurns, variant, captions, playback, running, sessions, audioFocus, automaticReading, stopAllPlayback } = props
  const { panel, handle } = useFloatingWindow()
  const [collapsed, setCollapsed] = useState<object | null>(null)
  const [options, setOptions] = useState(false)
  const [retry, restart] = useState(0)
  const [view, setView] = useState<CallView>(INITIAL)
  const call = useRef<CallSession | null>(null)
  const audio = useSyncExternalStore(playback.subscribe, playback.getSnapshot)
  const words = useSyncExternalStore(captions.subscribe, captions.getSnapshot)
  useEffect(() => {
    const session = new CallSession({ sessions, sessionId, audioFocus, automaticReading, playback, captions, observedTurns, stopAllPlayback }, setView)
    call.current = session
    const unsubscribe = observeSettingsSlice(scope, snapshot => {
      if (snapshot.status !== 'ready' || !snapshot.value?.voiceCallEnabled) return null
      const { voiceCallPause, voiceCallSensitivity, voiceCallSmartPause, voiceCallBargeIn } = resolvedSettingsSnapshot(snapshot)
      return { voiceCallPause, voiceCallSensitivity, voiceCallSmartPause, voiceCallBargeIn }
    }, preferences => {
      if (preferences) session.configure(preferences)
      else session.close()
    })
    const snapshot = scope.getSnapshot()
    if (snapshot.status === 'ready' && snapshot.value?.voiceCallEnabled) void session.start()
    return () => { unsubscribe(); session.close(); call.current = null }
  }, [scope, sessions, sessionId, audioFocus, automaticReading, playback, captions, observedTurns, stopAllPlayback, retry])
  // A live reply has captions before it has a durable message id in PlaybackController.
  const speaking = words.sessionId === sessionId && !words.paused && !!words.text
  const status = speaking ? 'playing' : audio.sessionId === sessionId ? audio.status : 'idle'
  const state: OrbState = view.error ? 'error' : view.phase === 'connecting' || view.phase === 'listening' ? view.phase
    : view.phase === 'waiting' ? 'listening' : view.phase === 'recognizing' || view.phase === 'sending' ? 'thinking' : status === 'playing' ? 'speaking' : status === 'error' ? 'error'
    : view.muted ? 'disabled' : view.holding ? 'listening' : running || status === 'loading' ? 'thinking' : 'idle'
  const label = view.error ? t(`call.${view.error}`) : state === 'error' ? t('call.playError') : state === 'disabled' ? t('call.muted')
    : view.phase === 'recognizing' || view.phase === 'sending' || view.phase === 'waiting' ? t(`call.${view.phase}`)
    : view.holding && view.phase === 'idle' ? t('call.holding') : t(`call.${state}`)
  const caption = state === 'speaking' ? speaking ? words.text : '' : view.note ? t(`call.${view.note}`) : view.transcript
  const canSend = view.phase === 'idle' || view.phase === 'waiting'
  const split = view.holding || (view.phase === 'waiting' && !!view.transcript)
  const micLabel = t(view.muted ? 'call.unmute' : 'call.mute')
  const configuring = options && !view.error
  const compact = collapsed === launch && !view.error
  const orb = <CaptionVisual variant={variant} control={compact ? { label: t('call.expand'), onClick: () => setCollapsed(null) } : undefined} captions={captions} state={state} readRecordingLevel={call.current?.level} />
  function minimize() { setOptions(false); setCollapsed(launch) }
  function end() { call.current?.close(); onBack() }
  return createPortal(<aside className="xmimo-call" ref={panel} aria-label={t('call.title')} data-mini={compact} data-state={state}
    onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { if (configuring) setOptions(false); else minimize() } }}>
    <header>
      <div className="xmimo-call-grip" {...handle}>
        {!compact && <strong>{configuring ? label : t('call.title')}</strong>}
        {!view.error && <Duration since={view.since} />}
      </div>
      {!compact && !view.error && (status === 'playing' || status === 'loading') && <Tooltip label={t('call.stopSpeech')} portal>
        <Button size="sm" aria-label={t('call.stopSpeech')} data-xmimo-call-cue="stop" onClick={() => call.current?.stopSpeech()}><IconStopFillRegular /></Button>
      </Tooltip>}
      {!compact && !view.error && <Tooltip label={t('call.options')} portal>
        <Button size="sm" disabled={!view.since} aria-label={t('call.options')} aria-expanded={configuring} data-xmimo-call-cue={configuring ? 'close' : 'open'}
          onClick={() => setOptions(!configuring)}><LuSettings size={16} aria-hidden="true" /></Button>
      </Tooltip>}
      {!compact && <Button size="sm" data-xmimo-call-cue="close" aria-label={t('call.collapse')} disabled={!!view.error} onClick={minimize}><IconChevronDownOutlineRegular /></Button>}
    </header>
    {compact ? <>
      <div className="xmimo-call-mini-orb">{orb}</div>
      <small>{view.muted ? t('call.muted') : label}</small>
    </> : <>
      {configuring ? <CallOptionsPanel call={call} scope={scope} view={view} t={t} canCancel={running && canCancel} /> : <>
      <div className="xmimo-call-stage" aria-hidden="true">
        <div className="xmimo-call-whale" style={{ backgroundImage: `url("${hostRoute(CALL_WHALE_ROUTE)}")` }} />
      </div>
      <div className="xmimo-call-state" role="status">{label}</div>
      {!view.error && <>
        <InputLevel call={call} t={t} />
        <div className="xmimo-call-caption" data-draft={view.holding} title={caption}>{caption || t(view.holding ? 'call.holdHint' : 'call.auto')}</div>
      </>}
      </>}
      <footer>
        <Button variant="outline" className="xmimo-call-mic" disabled={!view.since || !!view.error} aria-label={micLabel} title={micLabel}
          data-xmimo-call-cue={view.muted ? 'toggle-on' : 'toggle-off'} aria-pressed={view.muted}
          icon={view.muted ? <LuMicOff aria-hidden="true" size={16} /> : <IconMicrophoneOutlineRegular />}
          onClick={() => call.current?.mute(!view.muted)}><span className="xmimo-call-side-label">{micLabel}</span></Button>
        <div className="xmimo-call-center" data-split={split && !view.error}>
          {view.error ? <Button variant="primary" data-xmimo-call-cue="open" onClick={() => { setOptions(false); restart(value => value + 1) }}>{t('action.retry')}</Button>
            : split ? <>
              <Button variant="outline" data-xmimo-call-cue="delete" onClick={() => { setOptions(false); call.current?.discard() }}>{t('call.discard')}</Button>
              <Button variant="primary" data-xmimo-call-cue="send" disabled={!canSend || !view.transcript} onClick={() => { setOptions(false); call.current?.send() }}>{t('call.send')}</Button>
            </> : <Button variant="primary" data-xmimo-call-cue="open" disabled={!view.since || view.muted || view.phase === 'sending'}
              onClick={() => { setOptions(false); call.current?.hold() }}>{t('call.hold')}</Button>}
        </div>
        <Button variant="outline" className="xmimo-call-hangup" aria-label={t('call.end')} title={t('call.end')} data-xmimo-call-cue="close"
          icon={<LuPhone aria-hidden="true" size={16} />} onClick={end}><span className="xmimo-call-side-label">{t('call.end')}</span></Button>
      </footer>
    </>}
  </aside>, document.body)
}
