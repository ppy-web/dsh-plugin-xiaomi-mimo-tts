import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../shared.js'
import { LuArrowLeft, LuCornerUpLeft, LuMessageSquareOff, LuMessageSquareText, LuMic, LuMicOff, LuMinimize2, LuPhone } from 'react-icons/lu'
import { LuAudioLines, LuSettings } from '../icons.js'
import { observeSettingsSlice, resolvedSettingsSnapshot } from '../settings/scope.js'
import { CallOptionsPanel } from './call-options.js'
import { Button, IconStopFillRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AudioResponseStyle } from '../../types/settings.js'
import type { CallAvatarMode, CallWindowPosition } from '../../types/voice-call.js'
import { CaptionVisual } from '../conversation/caption-visual.js'
import type { OrbState } from '../conversation/voiceorbs/lib/orb-state.js'
import { observeActivity } from '../conversation/voiceorbs/lib/use-in-view.js'
import { prefersReducedMotion, subscribeReducedMotion } from '../conversation/voiceorbs/lib/use-reduced-motion.js'
import type { Translate } from '../localization.js'
import type { ReadingCaptions } from '../playback/reading-captions.js'
import { useClientStyle } from '../style/inject.js'
import { CallLoadingStage } from './call-loading-stage.js'
import { CallSession, INITIAL, type CallOptions, type CallView } from './call-session.js'
import { CallStage } from './call-stage.js'
import { clampCallWindowPosition, observeCallFrameChrome, readCallViewport, resolveCallWindowPosition } from './call-window-position.js'
import style from './call.css?raw'
export const CallLive2dStage = lazy(() => import('./call-live2d-stage.js').then(module => ({ default: module.CallLive2dStage })))
export type { CallServices } from './call-session.js'

const WAVE_REST_HEIGHTS = [.32, .62, .92, .56, .34] as const

export interface CallWindowProps extends CallOptions {
  launch: object
  anchor?: HTMLElement | null | undefined
  scope: ConfigForm<TtsSettings>
  canCancel: boolean
  canPromptAccess?: boolean | undefined
  keepOnSwitch?: boolean | undefined
  detached?: boolean | undefined
  sessionTitle?: string | undefined
  onReturn?: (() => void) | undefined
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

export function useFloatingWindow(position: CallWindowPosition, anchor?: HTMLElement | null, layoutKey?: string) {
  const panel = useRef<HTMLElement>(null)
  const grab = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null)
  const dragged = useRef(false)
  const positionRef = useRef(position)
  const anchorRef = useRef(anchor)
  anchorRef.current = anchor
  function move(x: number, y: number) {
    const el = panel.current
    if (!el) return
    const clamped = clampCallWindowPosition({ left: x, top: y }, { width: el.offsetWidth, height: el.offsetHeight }, readCallViewport())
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
      readCallViewport(),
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
  }, [position, anchor, layoutKey])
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
    const stopChromeWatch = observeCallFrameChrome(sync)
    sync()
    return () => {
      observer.disconnect()
      mutations?.disconnect()
      window.removeEventListener('resize', sync)
      stopChromeWatch()
    }
  }, [anchor])
  const handle = {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (event.button || !panel.current) return
      if (event.target instanceof Element && event.target.closest('button')) return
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

function CallStatusWave({ state, readLevel }: { state: OrbState; readLevel: () => number }) {
  const waveRef = useRef<HTMLSpanElement>(null)
  const stateRef = useRef(state)
  const readLevelRef = useRef(readLevel)
  const wakeRef = useRef<() => void>(() => {})

  useEffect(() => {
    stateRef.current = state
    wakeRef.current()
  }, [state])

  useEffect(() => { readLevelRef.current = readLevel }, [readLevel])

  useEffect(() => {
    const wave = waveRef.current
    if (!wave) return
    let raf = 0
    let active = true
    let reduced = prefersReducedMotion()
    let lastNow: number | null = null
    let elapsed = 0
    let smoothLevel = 0

    const applyStatic = (current: OrbState) => {
      const bars = wave.children
      const scale = current === 'disabled' || current === 'error' ? .55 : current === 'idle' ? .76 : 1
      for (let i = 0; i < bars.length; i++) {
        const bar = bars[i] as HTMLElement
        const base = WAVE_REST_HEIGHTS[i] ?? .5
        bar.style.transform = `scaleY(${Math.max(.22, base * scale).toFixed(3)})`
      }
    }

    const halt = () => {
      if (raf !== 0) {
        cancelAnimationFrame(raf)
        raf = 0
      }
      lastNow = null
    }

    const tick = (nowMs: number) => {
      raf = 0
      if (!active) return
      const current = stateRef.current
      if (reduced || current === 'disabled' || current === 'error') {
        applyStatic(current)
        return
      }
      const dt = lastNow === null ? 0 : Math.min((nowMs - lastNow) / 1000, .05)
      lastNow = nowMs
      elapsed += dt

      const raw = current === 'listening'
        ? Math.max(0, Math.min(1, readLevelRef.current()))
        : current === 'speaking'
          ? .56 + .32 * (.5 + .5 * Math.sin(elapsed * 5.8))
          : current === 'thinking' || current === 'connecting'
            ? .36 + .22 * (.5 + .5 * Math.sin(elapsed * 3.1))
            : Math.max(0, Math.min(.45, readLevelRef.current() * .9))
      const rate = raw > smoothLevel ? 14 : 7
      smoothLevel += (raw - smoothLevel) * (1 - Math.exp(-rate * dt))

      const bars = wave.children
      for (let i = 0; i < bars.length; i++) {
        const bar = bars[i] as HTMLElement
        const base = WAVE_REST_HEIGHTS[i] ?? .5
        const ripple = current === 'idle'
          ? .86 + .14 * Math.sin(elapsed * 2.2 + i * 1.1)
          : .52 + .48 * Math.sin(elapsed * (6.4 + i * 1.7) + i * 1.35)
        const boost = current === 'idle' ? .62 + smoothLevel * .6 : .42 + smoothLevel * .82
        const scale = Math.max(.22, Math.min(1, base * boost * ripple))
        bar.style.transform = `scaleY(${scale.toFixed(3)})`
      }
      raf = requestAnimationFrame(tick)
    }

    const wake = () => {
      if (!active) return
      const current = stateRef.current
      if (reduced || current === 'disabled' || current === 'error') {
        halt()
        applyStatic(current)
        return
      }
      if (raf === 0) raf = requestAnimationFrame(tick)
    }

    wakeRef.current = wake
    const unobserve = observeActivity(wave, next => {
      active = next
      if (next) wake()
      else halt()
    })
    const unsubReduced = subscribeReducedMotion(() => {
      reduced = prefersReducedMotion()
      wake()
    })
    wake()
    return () => {
      halt()
      unobserve()
      unsubReduced()
      wakeRef.current = () => {}
    }
  }, [])

  return <span ref={waveRef} className="xmimo-call-status-wave" data-state={state} aria-hidden="true">
    <span /><span /><span /><span /><span />
  </span>
}

export function CallWindow(props: CallWindowProps) {
  useClientStyle('call', style)
  const {
    t, onBack, sessionId, incoming, ready, launch, anchor, scope, canCancel, canPromptAccess = true,
    keepOnSwitch = false, detached = false, sessionTitle, onReturn,
    observedTurns, variant, captions, playback, running, sessions, audioFocus, automaticReading, stopAllPlayback, onSteer,
  } = props
  const [windowPosition, setWindowPosition] = useState<CallWindowPosition>(() => {
    const snap = scope.getSnapshot()
    return snap.status === 'ready' ? resolvedSettingsSnapshot(snap).voiceCallPosition : 'right'
  })
  const [collapsed, setCollapsed] = useState<object | null>(() => detached ? launch : null)
  const [options, setOptions] = useState(false)
  const [showCaption, setShowCaption] = useState(true)
  const [retry, restart] = useState(0)
  const [view, setView] = useState<CallView>(INITIAL)
  const [avatarMode, setAvatarMode] = useState<CallAvatarMode>(() => {
    const snap = scope.getSnapshot()
    return snap.status === 'ready' ? resolvedSettingsSnapshot(snap).voiceCallAvatar : 'whale'
  })
  const [switchingAvatar, setSwitchingAvatar] = useState(false)
  const shownAvatarRef = useRef<CallAvatarMode>(avatarMode)
  const keepOnSwitchRef = useRef(keepOnSwitch)
  keepOnSwitchRef.current = keepOnSwitch
  const canPromptRef = useRef(canPromptAccess)
  canPromptRef.current = canPromptAccess
  const wasDetachedRef = useRef(detached)
  const autoCollapsedRef = useRef(detached)
  const call = useRef<CallSession | null>(null)
  const readCallLevel = useCallback(() => call.current?.level() ?? 0, [])
  const audio = useSyncExternalStore(playback.subscribe, playback.getSnapshot)
  const words = useSyncExternalStore(captions.subscribe, captions.getSnapshot)
  useEffect(() => {
    const session = new CallSession({
      sessions, sessionId, incoming: retry ? undefined : incoming, ready,
      keepOnSwitch: keepOnSwitchRef.current, canPrompt: () => canPromptRef.current,
      audioFocus, automaticReading, playback, captions, observedTurns, stopAllPlayback, ...(onSteer ? { onSteer } : {}),
    }, setView)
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
  }, [scope, sessions, sessionId, ready, audioFocus, automaticReading, playback, captions, observedTurns, stopAllPlayback, onSteer, incoming, retry])
  useEffect(() => { call.current?.syncRunning(running) }, [running])
  useEffect(() => { call.current?.setKeepOnSwitch(keepOnSwitch) }, [keepOnSwitch])
  useEffect(() => { call.current?.syncCanPrompt(canPromptAccess) }, [canPromptAccess])
  useEffect(() => {
    const previous = wasDetachedRef.current
    wasDetachedRef.current = detached
    if (detached && !previous) {
      if (collapsed !== launch) {
        setOptions(false)
        setCollapsed(launch)
        autoCollapsedRef.current = true
      }
    } else if (!detached && previous && autoCollapsedRef.current) {
      setCollapsed(null)
      autoCollapsedRef.current = false
    }
  }, [detached, collapsed, launch])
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
  const micActionLabel = t(view.muted ? 'call.unmute' : 'call.mute')
  const micCaption = t(view.muted ? 'call.micOff' : 'call.micOn')
  const captionActionLabel = t(showCaption ? 'call.hideCaptions' : 'call.showCaptions')
  const captionBadge = t(showCaption ? 'call.captionsOn' : 'call.captionsOff')
  const configuring = options && !view.error
  const compact = collapsed === launch && !view.error
  const { panel, handle } = useFloatingWindow(windowPosition, anchor, `${compact}:${detached}`)
  const hasActiveCaption = Boolean(caption)
  const displayCaption = caption || t(view.holding ? 'call.holdHint' : 'call.auto')
  useEffect(() => {
    if (configuring || compact || state === 'connecting') return
    if (shownAvatarRef.current === avatarMode) return
    shownAvatarRef.current = avatarMode
    if (prefersReducedMotion()) return
    setSwitchingAvatar(true)
    const timer = window.setTimeout(() => setSwitchingAvatar(false), 340)
    return () => { window.clearTimeout(timer); setSwitchingAvatar(false) }
  }, [avatarMode, configuring, compact, state])
  const orb = <CaptionVisual variant={variant} control={compact ? { label: t('call.expand'), onClick: () => { autoCollapsedRef.current = false; setCollapsed(null) } } : undefined} captions={captions} state={state} readRecordingLevel={call.current?.level} />
  function minimize() { autoCollapsedRef.current = false; setOptions(false); setCollapsed(launch) }
  function end() { call.current?.close(); onBack() }
  const returnTitle = sessionTitle?.trim() || t('call.returnChat')
  return createPortal(<aside className="xmimo-call" ref={panel} aria-label={t('call.title')} data-mini={compact} data-detached={detached} data-state={state} data-configuring={configuring}
    onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { if (configuring) setOptions(false); else minimize() } }}>
    {compact ? <>
      <header className="xmimo-call-mini-header" {...handle}>
        <Duration since={view.since} />
      </header>
      <div className="xmimo-call-mini-orb">{orb}</div>
      <small className="xmimo-call-mini-label">{view.muted ? t('call.muted') : label}</small>
      {detached && onReturn && <Tooltip label={t('call.returnChat')} side="top" portal>
        <Button type="button" variant="ghost" size="sm" className="xmimo-call-mini-return" aria-label={t('call.returnChat')}
          data-xmimo-call-cue="open" onClick={onReturn}>
          <LuCornerUpLeft size={13} aria-hidden="true" />
          <span className="xmimo-call-return-title">{returnTitle}</span>
        </Button>
      </Tooltip>}
    </> : <>
      <header className="xmimo-call-header" {...handle}>
        <div className="xmimo-call-header-slot xmimo-call-header-left">
          <Tooltip label={t('call.collapse')} portal>
            <Button size="sm" className="xmimo-call-top-btn" data-xmimo-call-cue="close" aria-label={t('call.collapse')} disabled={!!view.error} onClick={minimize}>
              <LuMinimize2 size={17} aria-hidden="true" />
            </Button>
          </Tooltip>
        </div>
        <div className="xmimo-call-header-center">
          {configuring ? <strong className="xmimo-call-options-title">{t('call.options')}</strong>
            : view.error ? <strong className="xmimo-call-options-title">{t('call.title')}</strong>
              : <>
                <CallStatusWave state={state} readLevel={readCallLevel} />
                <span className="xmimo-call-status-text" role="status">{label}</span>
              </>}
        </div>
        <div className="xmimo-call-header-slot xmimo-call-header-right">
          {!view.error && (status === 'playing' || status === 'loading') && <Tooltip label={t('call.stopSpeech')} portal>
            <Button size="sm" className="xmimo-call-top-btn xmimo-call-stop-btn" aria-label={t('call.stopSpeech')} data-xmimo-call-cue="stop" onClick={() => call.current?.stopSpeech()}>
              <IconStopFillRegular />
            </Button>
          </Tooltip>}
          {!view.error && <Tooltip label={t(configuring ? 'call.back' : 'call.options')} portal>
            <Button size="sm" className="xmimo-call-top-btn" disabled={!view.since} aria-label={t(configuring ? 'call.back' : 'call.options')} aria-expanded={configuring} data-xmimo-call-cue={configuring ? 'close' : 'open'}
              onClick={() => setOptions(!configuring)}>
              {configuring ? <LuArrowLeft size={17} aria-hidden="true" /> : <LuSettings size={17} aria-hidden="true" />}
            </Button>
          </Tooltip>}
        </div>
      </header>
      {detached && onReturn && <Tooltip label={t('call.returnChat')} side="top" portal>
        <Button type="button" variant="ghost" size="sm" className="xmimo-call-detached-bar" aria-label={t('call.returnChat')}
          data-xmimo-call-cue="open" onClick={onReturn}>
          <LuCornerUpLeft size={13} aria-hidden="true" />
          <span className="xmimo-call-return-title">{returnTitle}</span>
        </Button>
      </Tooltip>}
      {configuring ? <CallOptionsPanel call={call} scope={scope} view={view} t={t} canCancel={running && canCancel} /> : <>
        {avatarMode === 'whale'
          ? (state === 'connecting' || switchingAvatar
            ? <CallLoadingStage avatarMode="whale" />
            : <CallStage state={state} captions={captions} readLevel={readCallLevel} />)
          : <Suspense fallback={<CallLoadingStage avatarMode={avatarMode} />}>
              <CallLive2dStage mode={avatarMode} state={state} captions={captions} readLevel={readCallLevel}
                switching={state === 'connecting' || switchingAvatar} />
            </Suspense>}
        <div className="xmimo-call-meta">
          {view.error ? <div className="xmimo-call-caption xmimo-call-caption-error" role="alert">{label}</div>
            : showCaption ? <div className="xmimo-call-caption" data-active={hasActiveCaption} data-draft={view.holding || view.phase === 'queued'} title={displayCaption}>{displayCaption}</div>
              : null}
          {!view.error && <div className="xmimo-call-timer"><Duration since={view.since} /></div>}
        </div>
      </>}
      <footer className="xmimo-call-footer">
        <div className="xmimo-call-actions">
          <div className="xmimo-call-action">
            <Tooltip label={micActionLabel} portal>
              <Button className="xmimo-call-circle xmimo-call-mic" disabled={!view.since || !!view.error} aria-label={micActionLabel}
                data-xmimo-call-cue={view.muted ? 'toggle-on' : 'toggle-off'} aria-pressed={view.muted} data-active={!view.muted}
                onClick={() => call.current?.mute(!view.muted)}>
                {view.muted ? <LuMicOff size={21} aria-hidden="true" /> : <LuMic size={21} aria-hidden="true" />}
              </Button>
            </Tooltip>
            <span className="xmimo-call-action-label">{micCaption}</span>
          </div>
          <div className="xmimo-call-action">
            <Tooltip label={t('call.end')} portal>
              <Button className="xmimo-call-circle xmimo-call-hangup" aria-label={t('call.end')} data-xmimo-call-cue="close" onClick={end}>
                <LuPhone size={21} fill="currentColor" aria-hidden="true" />
              </Button>
            </Tooltip>
            <span className="xmimo-call-action-label">{t('call.end')}</span>
          </div>
          <div className="xmimo-call-action">
            <Tooltip label={captionActionLabel} portal>
              <Button className="xmimo-call-circle xmimo-call-captions-toggle" disabled={!!view.error} aria-label={captionActionLabel}
                data-xmimo-call-cue={showCaption ? 'toggle-off' : 'toggle-on'} aria-pressed={showCaption} data-active={showCaption}
                onClick={() => setShowCaption(value => !value)}>
                {showCaption ? <LuMessageSquareText size={20} aria-hidden="true" /> : <LuMessageSquareOff size={20} aria-hidden="true" />}
              </Button>
            </Tooltip>
            <span className="xmimo-call-action-label">{captionBadge}</span>
          </div>
        </div>
        {!configuring && <div className="xmimo-call-bottom" data-split={split && !view.error}>
          {view.error ? <Button variant="primary" className="xmimo-call-retry-btn" data-xmimo-call-cue="open" onClick={() => { setOptions(false); restart(value => value + 1) }}>{t('action.retry')}</Button>
            : split ? <>
              <Button className="xmimo-call-discard-btn" data-xmimo-call-cue="delete" onClick={() => { setOptions(false); call.current?.discard() }}>{t('call.discard')}</Button>
              <Button variant="primary" className="xmimo-call-send-btn" data-xmimo-call-cue="send" disabled={!canSend || !view.transcript} onClick={() => { setOptions(false); call.current?.send(view.phase === 'queued') }}>{t(view.phase === 'queued' ? 'call.sendNow' : 'call.send')}</Button>
            </> : <Button className="xmimo-call-hold-btn" data-xmimo-call-cue="open" disabled={!view.since || view.muted || view.phase === 'sending'}
              icon={<LuAudioLines size={16} aria-hidden="true" />}
              onClick={() => { setOptions(false); call.current?.hold() }}>{t('call.hold')}</Button>}
        </div>}
      </footer>
    </>}
  </aside>, document.body)
}
