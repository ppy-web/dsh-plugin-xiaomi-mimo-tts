import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../shared.js'
import { LuArrowLeft, LuMicOff, LuPhone } from 'react-icons/lu'
import { LuSettings } from '../icons.js'
import { observeSettingsSlice, resolvedSettingsSnapshot } from '../settings/scope.js'
import { CallOptionsPanel, InputLevel } from './call-options.js'
import { Button, IconChevronDownOutlineRegular, IconMicrophoneOutlineRegular, IconStopFillRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AudioResponseStyle } from '../../types/settings.js'
import type { CallAvatarMode, CallWindowPosition } from '../../types/voice-call.js'
import { CaptionVisual } from '../conversation/caption-visual.js'
import type { OrbState } from '../conversation/voiceorbs/lib/orb-state.js'
import { prefersReducedMotion } from '../conversation/voiceorbs/lib/use-reduced-motion.js'
import type { Translate } from '../localization.js'
import type { ReadingCaptions } from '../playback/reading-captions.js'
import { useClientStyle } from '../style/inject.js'
import { CallLoadingStage } from './call-loading-stage.js'
import { CallSession, INITIAL, type CallOptions, type CallView } from './call-session.js'
import { CallStage } from './call-stage.js'
import { clampCallWindowPosition, resolveCallWindowPosition } from './call-window-position.js'
import style from './call.css?raw'
const CallLive2dStage = lazy(() => import('./call-live2d-stage.js').then(module => ({ default: module.CallLive2dStage })))
export type { CallServices } from './call-session.js'

export interface CallWindowProps extends CallOptions {
  launch: object
  anchor?: HTMLElement | null | undefined
  scope: ConfigForm<TtsSettings>
  canCancel: boolean
  variant: AudioResponseStyle
  running: boolean
  captions: ReadingCaptions
  playback: CallOptions['playback'] & { subscribe: (listener: () => void) => () => void }
  t: Translate
  onBack: () => void
}

function findComposerTargets(preferred?: HTMLElement | null): { card: HTMLElement | null; seat: HTMLElement | null; pane: HTMLElement | null } {
  const visible = (node: HTMLElement | null | undefined): HTMLElement | null => {
    if (!node?.isConnected) return null
    const rect = node.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0 ? node : null
  }
  const seat = visible(preferred?.closest<HTMLElement>('[data-composer-seat]'))
    ?? visible(preferred)
    ?? Array.from(document.querySelectorAll<HTMLElement>('[data-composer-seat]')).find(node => visible(node) !== null)
    ?? null
  const card = visible(seat?.querySelector<HTMLElement>('[data-composer-card]'))
    ?? visible(preferred?.closest<HTMLElement>('[data-composer-card]'))
    ?? seat
  const pane = visible(seat?.closest<HTMLElement>('[data-conversation-scroll]'))
  return { card, seat, pane }
}

function toRectBox(node: HTMLElement | null): { left: number; top: number; width: number; height: number } | null {
  if (!node) return null
  const rect = node.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0 ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null
}

function useFloatingWindow(position: CallWindowPosition, anchor?: HTMLElement | null) {
  const panel = useRef<HTMLElement>(null)
  const grab = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null)
  const dragged = useRef(false)
  const positionRef = useRef(position)
  const anchorRef = useRef(anchor)
  anchorRef.current = anchor
  function move(x: number, y: number) {
    const el = panel.current
    if (!el) return
    const clamped = clampCallWindowPosition({ left: x, top: y }, { width: el.offsetWidth, height: el.offsetHeight }, { width: innerWidth, height: innerHeight })
    el.style.left = clamped.left + 'px'
    el.style.top = clamped.top + 'px'
  }
  function align() {
    const el = panel.current
    if (!el) return
    if (dragged.current) {
      move(el.offsetLeft, el.offsetTop)
      return
    }
    const { card, pane } = findComposerTargets(anchorRef.current)
    const next = resolveCallWindowPosition(
      positionRef.current,
      { width: el.offsetWidth, height: el.offsetHeight },
      { width: innerWidth, height: innerHeight },
      toRectBox(card),
      toRectBox(pane),
    )
    el.style.left = next.left + 'px'
    el.style.top = next.top + 'px'
  }
  useLayoutEffect(() => {
    const changed = positionRef.current !== position
    positionRef.current = position
    if (changed) dragged.current = false
    align()
  }, [position, anchor])
  useLayoutEffect(() => {
    const el = panel.current!
    const sync = () => align()
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    const { card, seat, pane } = findComposerTargets(anchor)
    for (const target of new Set([card, seat, pane, seat?.parentElement].filter((node): node is HTMLElement => node !== null && node !== undefined))) {
      observer.observe(target)
    }
    const phaseRoot = seat?.closest('[data-content-phase]')
    const mutations = phaseRoot ? new MutationObserver(() => { window.requestAnimationFrame(sync) }) : null
    if (phaseRoot && mutations) mutations.observe(phaseRoot, { attributes: true, attributeFilter: ['data-content-phase'] })
    window.addEventListener('resize', sync)
    sync()
    return () => {
      observer.disconnect()
      mutations?.disconnect()
      window.removeEventListener('resize', sync)
    }
  }, [anchor])
  const handle = {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (event.button || !panel.current) return
      event.currentTarget.setPointerCapture(event.pointerId)
      grab.current = { x: event.clientX - panel.current.offsetLeft, y: event.clientY - panel.current.offsetTop, startX: event.clientX, startY: event.clientY }
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      if (!grab.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return
      if (!dragged.current && Math.hypot(event.clientX - grab.current.startX, event.clientY - grab.current.startY) >= 3) dragged.current = true
      if (dragged.current) move(event.clientX - grab.current.x, event.clientY - grab.current.y)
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
  const { t, onBack, sessionId, launch, anchor, scope, canCancel, observedTurns, variant, captions, playback, running, sessions, audioFocus, automaticReading, stopAllPlayback, onSteer } = props
  const [windowPosition, setWindowPosition] = useState<CallWindowPosition>(() => {
    const snap = scope.getSnapshot()
    return snap.status === 'ready' ? resolvedSettingsSnapshot(snap).voiceCallPosition : 'right'
  })
  const { panel, handle } = useFloatingWindow(windowPosition, anchor)
  const [collapsed, setCollapsed] = useState<object | null>(null)
  const [options, setOptions] = useState(false)
  const [retry, restart] = useState(0)
  const [view, setView] = useState<CallView>(INITIAL)
  const [avatarMode, setAvatarMode] = useState<CallAvatarMode>(() => {
    const snap = scope.getSnapshot()
    return snap.status === 'ready' ? resolvedSettingsSnapshot(snap).voiceCallAvatar : 'whale'
  })
  const [switchingAvatar, setSwitchingAvatar] = useState(false)
  const shownAvatarRef = useRef<CallAvatarMode>(avatarMode)
  const call = useRef<CallSession | null>(null)
  const readCallLevel = useCallback(() => call.current?.level() ?? 0, [])
  const audio = useSyncExternalStore(playback.subscribe, playback.getSnapshot)
  const words = useSyncExternalStore(captions.subscribe, captions.getSnapshot)
  useEffect(() => {
    const session = new CallSession({ sessions, sessionId, audioFocus, automaticReading, playback, captions, observedTurns, stopAllPlayback, ...(onSteer ? { onSteer } : {}) }, setView)
    call.current = session
    const unsubscribe = observeSettingsSlice(scope, snapshot => {
      if (snapshot.status !== 'ready' || !snapshot.value?.voiceCallEnabled) return null
      const { voiceCallPause, voiceCallSensitivity, voiceCallAvatar, voiceCallPosition, voiceCallSmartPause, voiceCallBargeIn, voiceCallWaitForReply } = resolvedSettingsSnapshot(snapshot)
      return { voiceCallPause, voiceCallSensitivity, voiceCallAvatar, voiceCallPosition, voiceCallSmartPause, voiceCallBargeIn, voiceCallWaitForReply }
    }, preferences => {
      if (preferences) {
        setAvatarMode(preferences.voiceCallAvatar)
        setWindowPosition(preferences.voiceCallPosition)
        session.configure(preferences)
      } else session.close()
    })
    const snapshot = scope.getSnapshot()
    if (snapshot.status === 'ready' && snapshot.value?.voiceCallEnabled) void session.start()
    return () => { unsubscribe(); session.close(); call.current = null }
  }, [scope, sessions, sessionId, audioFocus, automaticReading, playback, captions, observedTurns, stopAllPlayback, onSteer, retry])
  useEffect(() => { call.current?.syncRunning(running) }, [running])
  // A live reply has captions before it has a durable message id in PlaybackController.
  const speaking = words.sessionId === sessionId && !words.paused && !!words.text
  const status = speaking ? 'playing' : audio.sessionId === sessionId ? audio.status : 'idle'
  const state: OrbState = view.error ? 'error' : view.phase === 'connecting' || view.phase === 'listening' ? view.phase
    : view.phase === 'waiting' ? 'listening' : view.phase === 'recognizing' || view.phase === 'sending' ? 'thinking' : status === 'playing' ? 'speaking' : status === 'error' ? 'error'
    : view.muted ? 'disabled' : view.holding ? 'listening' : running || status === 'loading' ? 'thinking' : 'idle'
  const label = view.error ? t(`call.${view.error}`) : state === 'error' ? t('call.playError') : state === 'disabled' ? t('call.muted')
    : view.phase === 'recognizing' || view.phase === 'sending' || view.phase === 'waiting' || view.phase === 'queued' ? t(`call.${view.phase}`)
    : view.holding && view.phase === 'idle' ? t('call.holding') : t(`call.${state}`)
  const caption = view.phase === 'queued' ? view.transcript : state === 'speaking' ? speaking ? words.text : '' : view.note ? t(`call.${view.note}`) : view.transcript
  const canSend = view.phase === 'idle' || view.phase === 'waiting' || view.phase === 'queued'
  const split = view.holding || ((view.phase === 'waiting' || view.phase === 'queued') && !!view.transcript)
  const micLabel = t(view.muted ? 'call.unmute' : 'call.mute')
  const configuring = options && !view.error
  const compact = collapsed === launch && !view.error
  useEffect(() => {
    if (configuring || compact || state === 'connecting') return
    if (shownAvatarRef.current === avatarMode) return
    shownAvatarRef.current = avatarMode
    if (prefersReducedMotion()) return
    setSwitchingAvatar(true)
    const timer = window.setTimeout(() => setSwitchingAvatar(false), 340)
    return () => { window.clearTimeout(timer); setSwitchingAvatar(false) }
  }, [avatarMode, configuring, compact, state])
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
      {!compact && !view.error && <Tooltip label={t(configuring ? 'call.back' : 'call.options')} portal>
        <Button size="sm" disabled={!view.since} aria-label={t(configuring ? 'call.back' : 'call.options')} aria-expanded={configuring} data-xmimo-call-cue={configuring ? 'close' : 'open'}
          onClick={() => setOptions(!configuring)}>
          {configuring ? <LuArrowLeft size={16} aria-hidden="true" /> : <LuSettings size={16} aria-hidden="true" />}
        </Button>
      </Tooltip>}
      {!compact && <Button size="sm" data-xmimo-call-cue="close" aria-label={t('call.collapse')} disabled={!!view.error} onClick={minimize}><IconChevronDownOutlineRegular /></Button>}
    </header>
    {compact ? <>
      <div className="xmimo-call-mini-orb">{orb}</div>
      <small>{view.muted ? t('call.muted') : label}</small>
    </> : <>
      {configuring ? <CallOptionsPanel call={call} scope={scope} view={view} t={t} canCancel={running && canCancel} /> : <>
      {avatarMode === 'whale'
        ? (state === 'connecting' || switchingAvatar
          ? <CallLoadingStage avatarMode="whale" />
          : <CallStage state={state} captions={captions} readLevel={readCallLevel} />)
        : <Suspense fallback={<CallLoadingStage avatarMode={avatarMode} />}>
            <CallLive2dStage mode={avatarMode} state={state} captions={captions} readLevel={readCallLevel}
              switching={state === 'connecting' || switchingAvatar} />
          </Suspense>}
      <div className="xmimo-call-state" role="status">{label}</div>
      {!view.error && <>
        <InputLevel call={call} t={t} />
        <div className="xmimo-call-caption" data-draft={view.holding || view.phase === 'queued'} title={caption}>{caption || t(view.holding ? 'call.holdHint' : 'call.auto')}</div>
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
              <Button variant="primary" data-xmimo-call-cue="send" disabled={!canSend || !view.transcript} onClick={() => { setOptions(false); call.current?.send(view.phase === 'queued') }}>{t(view.phase === 'queued' ? 'call.sendNow' : 'call.send')}</Button>
            </> : <Button variant="primary" data-xmimo-call-cue="open" disabled={!view.since || view.muted || view.phase === 'sending'}
              onClick={() => { setOptions(false); call.current?.hold() }}>{t('call.hold')}</Button>}
        </div>
        <Button variant="outline" className="xmimo-call-hangup" aria-label={t('call.end')} title={t('call.end')} data-xmimo-call-cue="close"
          icon={<LuPhone aria-hidden="true" size={16} />} onClick={end}><span className="xmimo-call-side-label">{t('call.end')}</span></Button>
      </footer>
    </>}
  </aside>, document.body)
}
