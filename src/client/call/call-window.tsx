import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FocusEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../shared.js'
import { LuArrowLeft, LuCornerUpLeft, LuFocus, LuMessageSquareOff, LuMessageSquareText, LuMic, LuMicOff, LuMinimize2, LuPhone, LuSmile, LuX } from 'react-icons/lu'
import { LuAudioLines, LuSettings } from '../icons.js'
import { observeSettingsSlice, resolvedSettingsSnapshot, useSettingsSlice } from '../settings/scope.js'
import { getCallSettingsWrites } from '../settings/call-settings-writes.js'
import { CallOptionsPanel } from './call-options.js'
import { Button, IconStopFillRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AudioResponseStyle } from '../../types/settings.js'
import type { CallAvatarMode, CallSettings, CallWindowPosition } from '../../types/voice-call.js'
import { CaptionVisual } from '../conversation/caption-visual.js'
import type { OrbState } from '../conversation/voiceorbs/lib/orb-state.js'
import { observeActivity } from '../conversation/voiceorbs/lib/use-in-view.js'
import { prefersReducedMotion, subscribeReducedMotion } from '../conversation/voiceorbs/lib/use-reduced-motion.js'
import type { Translate } from '../localization.js'
import type { ReadingCaptions } from '../playback/reading-captions.js'
import { useClientStyle } from '../style/inject.js'
import { useWarningToast } from '../use-warning-toast.js'
import { CallCaption } from './call-caption.js'
import { normalizeSingleLineCaption } from './call-caption-marquee.js'
import { isImmersiveChromePinned, isImmersiveSurface, resolveImmersiveHideDelay, resolveImmersiveIdle } from './call-immersive.js'
import { CallLoadingStage } from './call-loading-stage.js'
import type { CallMode } from './call-manager.js'
import { CallSession, INITIAL, type CallOptions, type CallView } from './call-session.js'
import { CallStage } from './call-stage.js'
import { clampCallWindowPosition, exceedsCallDragThreshold, isDraggableCallTarget, observeCallFrameChrome, readCallViewport, resolveCallWindowPosition, type WindowPoint } from './call-window-position.js'
import style from './call.css?raw'
export const CallLive2dStage = lazy(() => import('./call-live2d-stage.js').then(module => ({ default: module.CallLive2dStage })))
export type { CallServices } from './call-session.js'

const WAVE_REST_HEIGHTS = [.32, .62, .92, .56, .34] as const

function selectCallWindowSettings(snapshot: ConfigFormSnapshot<TtsSettings>) {
  const ready = snapshot.status === 'ready'
  const resolved = resolvedSettingsSnapshot(snapshot)
  return {
    writable: ready && snapshot.writable,
    voiceCallPause: resolved.voiceCallPause,
    voiceCallSensitivity: resolved.voiceCallSensitivity,
    voiceCallAvatar: resolved.voiceCallAvatar,
    voiceCallModel: resolved.voiceCallModel,
    voiceCallPosition: resolved.voiceCallPosition,
    voiceCallShowHoldButton: resolved.voiceCallShowHoldButton,
    voiceCallImmersive: resolved.voiceCallImmersive,
    voiceCallSmartPause: resolved.voiceCallSmartPause,
    voiceCallBargeIn: resolved.voiceCallBargeIn,
    voiceCallWaitForReply: resolved.voiceCallWaitForReply,
  }
}

export interface CallWindowProps extends CallOptions {
  launch: object
  mode?: CallMode | undefined
  canStartCall?: boolean | undefined
  onModeChange?: ((mode: CallMode) => void) | undefined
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

export function useFloatingWindow(position: CallWindowPosition, anchor?: HTMLElement | null, layoutKey?: string, onDragChange?: (dragging: boolean) => void) {
  const panel = useRef<HTMLElement>(null)
  const grab = useRef<{ pointerId: number; x: number; y: number; startX: number; startY: number; moved: boolean } | null>(null)
  const manualPoint = useRef<WindowPoint | null>(null)
  const positionRef = useRef(position)
  const anchorRef = useRef(anchor)
  const onDragChangeRef = useRef(onDragChange)
  const stopTrackingRef = useRef<() => void>(() => {})
  const suppressClickRef = useRef<() => void>(() => {})
  anchorRef.current = anchor
  onDragChangeRef.current = onDragChange
  function move(x: number, y: number, persistManual = false) {
    const el = panel.current
    if (!el) return
    const clamped = clampCallWindowPosition({ left: x, top: y }, { width: el.offsetWidth, height: el.offsetHeight }, readCallViewport())
    if (persistManual) manualPoint.current = clamped
    el.style.left = clamped.left + 'px'
    el.style.top = clamped.top + 'px'
  }
  function align() {
    const el = panel.current
    if (!el) return
    if (manualPoint.current) {
      move(manualPoint.current.left, manualPoint.current.top)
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
    if (changed) manualPoint.current = null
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
  function suppressNextClick() {
    suppressClickRef.current()
    const cancel = (event: MouseEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      cleanup()
    }
    const timer = window.setTimeout(() => cleanup(), 120)
    const cleanup = () => {
      window.clearTimeout(timer)
      window.removeEventListener('click', cancel, true)
      if (suppressClickRef.current === cleanup) suppressClickRef.current = () => {}
    }
    suppressClickRef.current = cleanup
    window.addEventListener('click', cancel, true)
  }
  function finishGrab(cancelled: boolean) {
    const active = grab.current
    grab.current = null
    stopTrackingRef.current()
    stopTrackingRef.current = () => {}
    if (panel.current) delete panel.current.dataset.dragging
    if (active?.moved) {
      onDragChangeRef.current?.(false)
      if (!cancelled) suppressNextClick()
    }
  }
  useEffect(() => () => {
    stopTrackingRef.current()
    suppressClickRef.current()
    if (grab.current?.moved) onDragChangeRef.current?.(false)
    grab.current = null
  }, [])
  const handle = {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      suppressClickRef.current()
      if (event.button || !panel.current) return
      if (!isDraggableCallTarget(event.target)) return
      finishGrab(true)
      grab.current = {
        pointerId: event.pointerId,
        x: event.clientX - panel.current.offsetLeft,
        y: event.clientY - panel.current.offsetTop,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
      }
      const onMove = (moveEvent: globalThis.PointerEvent) => {
        const current = grab.current
        if (!current || moveEvent.pointerId !== current.pointerId) return
        if (!current.moved) {
          if (!exceedsCallDragThreshold(current.startX, current.startY, moveEvent.clientX, moveEvent.clientY)) return
          current.moved = true
          if (panel.current) panel.current.dataset.dragging = 'true'
          onDragChangeRef.current?.(true)
        }
        move(moveEvent.clientX - current.x, moveEvent.clientY - current.y, true)
      }
      const onUp = (upEvent: globalThis.PointerEvent) => {
        if (grab.current?.pointerId === upEvent.pointerId) finishGrab(false)
      }
      const onCancel = (cancelEvent: globalThis.PointerEvent) => {
        if (grab.current?.pointerId === cancelEvent.pointerId) finishGrab(true)
      }
      const onBlur = () => finishGrab(true)
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onCancel)
      window.addEventListener('blur', onBlur)
      stopTrackingRef.current = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onCancel)
        window.removeEventListener('blur', onBlur)
      }
    },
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
    t, onBack, sessionId, incoming, ready, launch, mode = 'call', canStartCall = true, onModeChange, anchor, scope, canCancel, canPromptAccess = true,
    keepOnSwitch = false, detached = false, sessionTitle, onReturn,
    observedTurns, variant, captions, playback, running, sessions, audioFocus, automaticReading, stopAllPlayback, onSteer,
  } = props
  const companion = mode === 'companion'
  const [warn, toast] = useWarningToast()
  const writes = useMemo(() => getCallSettingsWrites(scope), [scope])
  const writeState = useSyncExternalStore(writes.subscribe, writes.getSnapshot, writes.getSnapshot)
  const savedCall = useSettingsSlice(scope, selectCallWindowSettings)
  const preferences: CallSettings = useMemo(() => ({
    voiceCallPause: writeState.patch.voiceCallPause ?? savedCall.voiceCallPause,
    voiceCallSensitivity: writeState.patch.voiceCallSensitivity ?? savedCall.voiceCallSensitivity,
    voiceCallAvatar: writeState.patch.voiceCallAvatar ?? savedCall.voiceCallAvatar,
    voiceCallModel: writeState.patch.voiceCallModel ?? savedCall.voiceCallModel,
    voiceCallPosition: writeState.patch.voiceCallPosition ?? savedCall.voiceCallPosition,
    voiceCallShowHoldButton: writeState.patch.voiceCallShowHoldButton ?? savedCall.voiceCallShowHoldButton,
    voiceCallImmersive: writeState.patch.voiceCallImmersive ?? savedCall.voiceCallImmersive,
    voiceCallSmartPause: writeState.patch.voiceCallSmartPause ?? savedCall.voiceCallSmartPause,
    voiceCallBargeIn: writeState.patch.voiceCallBargeIn ?? savedCall.voiceCallBargeIn,
    voiceCallWaitForReply: writeState.patch.voiceCallWaitForReply ?? savedCall.voiceCallWaitForReply,
  }), [savedCall, writeState.patch])
  const writable = savedCall.writable
  const windowPosition = preferences.voiceCallPosition
  const immersive = preferences.voiceCallImmersive
  const avatarMode = preferences.voiceCallAvatar
  const modelName = preferences.voiceCallModel
  const preferencesRef = useRef(preferences)
  preferencesRef.current = preferences
  const [hovered, setHovered] = useState(false)
  const [keyboardFocused, setKeyboardFocused] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [chromeVisible, setChromeVisible] = useState(true)
  const [touchActivity, setTouchActivity] = useState(0)
  const touchRevealedRef = useRef(false)
  const initialRevealRef = useRef(true)
  const draggingRef = useRef(false)
  draggingRef.current = dragging
  const [collapsed, setCollapsed] = useState<object | null>(() => detached ? launch : null)
  const [options, setOptions] = useState(false)
  const [showCaption, setShowCaption] = useState(true)
  const [retry, restart] = useState(0)
  const [view, setView] = useState<CallView>(INITIAL)
  const [companionSince, setCompanionSince] = useState(Date.now)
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
    if (!companion) return
    setCompanionSince(Date.now())
    restart(0)
    if (autoCollapsedRef.current) {
      setCollapsed(null)
      autoCollapsedRef.current = false
    }
  }, [companion])
  useEffect(() => {
    if (companion) {
      call.current = null
      setView(INITIAL)
      return
    }
    const session = new CallSession({
      sessions, sessionId, incoming: retry ? undefined : incoming, ready,
      keepOnSwitch: keepOnSwitchRef.current, canPrompt: () => canPromptRef.current,
      audioFocus, automaticReading, playback, captions, observedTurns, stopAllPlayback, ...(onSteer ? { onSteer } : {}),
    }, setView)
    call.current = session
    session.configure(preferencesRef.current)
    const unsubscribe = observeSettingsSlice(scope, snapshot => snapshot.status === 'ready' && snapshot.value?.voiceCallEnabled === true, enabled => {
      if (!enabled) session.close()
    })
    const snapshot = scope.getSnapshot()
    if (snapshot.status === 'ready' && snapshot.value?.voiceCallEnabled) void session.start()
    return () => { unsubscribe(); session.close(); call.current = null }
  }, [companion, scope, sessions, sessionId, ready, audioFocus, automaticReading, playback, captions, observedTurns, stopAllPlayback, onSteer, incoming, retry])
  useEffect(() => { call.current?.configure(preferences) }, [preferences])
  useEffect(() => () => { void writes.flush() }, [writes])
  useEffect(() => { if (writable) void writes.flush() }, [writable, writes])
  useEffect(() => { call.current?.syncRunning(running) }, [running])
  useEffect(() => { call.current?.setKeepOnSwitch(keepOnSwitch) }, [keepOnSwitch])
  useEffect(() => { call.current?.syncCanPrompt(canPromptAccess) }, [canPromptAccess])
  useEffect(() => {
    const previous = wasDetachedRef.current
    wasDetachedRef.current = detached
    if (companion) return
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
  const hasCallError = !companion && Boolean(view.error)
  const state: OrbState = companion
    ? (status === 'playing' ? 'speaking' : status === 'error' ? 'error' : running || status === 'loading' ? 'thinking' : 'idle')
    : (view.error ? 'error' : view.phase === 'connecting' || view.phase === 'listening' ? view.phase
      : view.phase === 'waiting' ? 'listening' : view.phase === 'recognizing' || view.phase === 'sending' ? 'thinking' : status === 'playing' ? 'speaking' : status === 'error' ? 'error'
      : view.muted ? 'disabled' : view.holding ? 'listening' : running || status === 'loading' ? 'thinking' : 'idle')
  const label = companion
    ? (state === 'error' ? t('call.playError') : state === 'speaking' ? t('call.speaking') : state === 'thinking' ? t('call.thinking') : t('call.companionIdle'))
    : (view.error ? t(`call.${view.error}`) : state === 'error' ? t('call.playError') : state === 'disabled' ? t('call.muted')
      : view.phase === 'recognizing' || view.phase === 'sending' || view.phase === 'waiting' || view.phase === 'queued' ? t(`call.${view.phase}`)
      : view.holding && view.phase === 'idle' ? t('call.holding') : t(`call.${state}`))
  const caption = companion
    ? (state === 'speaking' && speaking ? words.text : '')
    : (view.phase === 'queued' ? view.transcript : state === 'speaking' ? speaking ? words.text : '' : view.note ? t(`call.${view.note}`) : view.transcript)
  const canSend = view.phase === 'idle' || view.phase === 'waiting' || view.phase === 'queued'
  const split = !companion && (view.holding || ((view.phase === 'waiting' || view.phase === 'queued') && !!view.transcript))
  const micActionLabel = t(view.muted ? 'call.unmute' : 'call.mute')
  const captionActionLabel = t(showCaption ? 'call.hideCaptions' : 'call.showCaptions')
  const configuring = options && !hasCallError
  const compact = collapsed === launch && !hasCallError
  const readyControls = companion || Boolean(view.since)
  const activeSince = companion ? companionSince : view.since
  const { panel, handle } = useFloatingWindow(windowPosition, anchor, `${compact}:${detached}`, setDragging)
  const hasError = hasCallError || state === 'error'
  const connecting = !companion && state === 'connecting'
  const immersiveState = { immersive, compact, configuring, hasError, connecting, split, hovered, keyboardFocused, dragging }
  const immersiveSurface = isImmersiveSurface(immersiveState)
  const immersivePinned = isImmersiveChromePinned(immersiveState)
  const immersiveIdle = resolveImmersiveIdle(immersiveState, chromeVisible)
  const immersiveActionLabel = t(immersive ? 'call.exitImmersive' : 'call.enterImmersive')
  const hasActiveCaption = Boolean(caption)
  const isDraft = !companion && (view.holding || view.phase === 'queued') && hasActiveCaption
  const displayCaption = caption || (!companion && view.holding ? t('call.holdHint') : '')
  const showingCaption = Boolean(showCaption && (isDraft ? displayCaption.trim() : normalizeSingleLineCaption(displayCaption)))
  const islandActive = state !== 'idle' && state !== 'disabled'
  useEffect(() => {
    if (connecting) initialRevealRef.current = true
  }, [connecting])
  useEffect(() => {
    if (!immersiveSurface || immersivePinned) {
      if (hovered || keyboardFocused || dragging) initialRevealRef.current = false
      setChromeVisible(true)
      return
    }
    if (!chromeVisible) return
    const delay = resolveImmersiveHideDelay({
      touchRevealed: touchRevealedRef.current,
      initialReveal: initialRevealRef.current,
    })
    const timer = window.setTimeout(() => {
      touchRevealedRef.current = false
      initialRevealRef.current = false
      setChromeVisible(false)
    }, delay)
    return () => window.clearTimeout(timer)
  }, [immersiveSurface, immersivePinned, chromeVisible, hovered, keyboardFocused, dragging, touchActivity])
  useEffect(() => {
    // 浏览器或桌面窗口失焦时主动释放悬停态，避免控件停留在常显状态。
    const handleWindowBlur = () => {
      if (draggingRef.current) return
      setHovered(false)
      setKeyboardFocused(false)
    }
    window.addEventListener('blur', handleWindowBlur)
    return () => window.removeEventListener('blur', handleWindowBlur)
  }, [])
  useEffect(() => {
    if (!immersiveSurface || immersiveIdle) return
    const handleOutsidePointerDown = (event: globalThis.PointerEvent) => {
      if (event.pointerType !== 'touch' || !touchRevealedRef.current) return
      if (event.target instanceof Node && panel.current?.contains(event.target)) return
      touchRevealedRef.current = false
      initialRevealRef.current = false
      setChromeVisible(false)
    }
    document.addEventListener('pointerdown', handleOutsidePointerDown, true)
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown, true)
  }, [immersiveSurface, immersiveIdle, panel])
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
  const wasWriteFailedRef = useRef(writeState.failed)
  useEffect(() => {
    const failedNow = writeState.failed
    const previous = wasWriteFailedRef.current
    wasWriteFailedRef.current = failedNow
    if (failedNow && !previous && !configuring) warn(t('settings.failed'))
  }, [writeState.failed, configuring, warn, t])
  function minimize() { autoCollapsedRef.current = false; setOptions(false); setCollapsed(launch) }
  function end() {
    if (!companion) call.current?.close()
    onBack()
  }
  function stopSpeech() {
    if (companion) {
      automaticReading.interruptAutomatic()
      stopAllPlayback()
      return
    }
    call.current?.stopSpeech()
  }
  function toggleImmersive() {
    if (!writable) return
    initialRevealRef.current = false
    writes.set('voiceCallImmersive', !immersive)
  }
  function supportsHoverPointer(pointerType: string): boolean {
    if (pointerType === 'touch') return false
    if (pointerType !== 'mouse' && pointerType !== 'pen') return false
    return typeof window === 'undefined' || typeof window.matchMedia !== 'function' || window.matchMedia('(any-hover: hover)').matches
  }
  function onPanelPointerEnter(event: PointerEvent<HTMLElement>) {
    if (!supportsHoverPointer(event.pointerType)) return
    touchRevealedRef.current = false
    setHovered(true)
  }
  function onPanelPointerMove(event: PointerEvent<HTMLElement>) {
    if (hovered || !supportsHoverPointer(event.pointerType)) return
    touchRevealedRef.current = false
    setHovered(true)
  }
  function onPanelPointerLeave(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === 'touch') return
    setHovered(false)
  }
  function onPanelPointerDownCapture(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === 'mouse') {
      // 鼠标点击按钮后不锁定键盘焦点，移开指针即可自然渐隐。
      setKeyboardFocused(false)
      return
    }
    if (event.pointerType === 'touch' && immersiveSurface) {
      touchRevealedRef.current = true
      setChromeVisible(true)
      setTouchActivity(value => value + 1)
    }
  }
  function onPanelFocusCapture(event: FocusEvent<HTMLElement>) {
    let visible = false
    try {
      visible = event.target instanceof Element && event.target.matches(':focus-visible')
    } catch {
      visible = false
    }
    setKeyboardFocused(visible)
  }
  function onPanelBlurCapture(event: FocusEvent<HTMLElement>) {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
      setKeyboardFocused(false)
    }
  }
  const returnTitle = sessionTitle?.trim() || t('call.returnChat')
  const optionsTitle = t(companion ? 'call.companionOptions' : 'call.options')
  const optionsToggleLabel = configuring ? t(companion ? 'call.backCompanion' : 'call.back') : optionsTitle
  return <>{toast}{createPortal(<aside className="xmimo-call" ref={panel} aria-label={t(companion ? 'call.companionMode' : 'call.title')} data-mode={mode} data-mini={compact} data-detached={detached} data-state={state} data-configuring={configuring}
    data-immersive={immersiveSurface} data-immersive-idle={immersiveIdle}
    {...handle} onPointerEnter={onPanelPointerEnter} onPointerMove={onPanelPointerMove} onPointerLeave={onPanelPointerLeave}
    onPointerDownCapture={onPanelPointerDownCapture} onFocusCapture={onPanelFocusCapture} onBlurCapture={onPanelBlurCapture}
    onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { if (configuring) setOptions(false); else minimize() } }}>
    {compact ? <>
      <header className="xmimo-call-mini-header">
        <Duration since={activeSince} />
      </header>
      <div className="xmimo-call-mini-orb">{orb}</div>
      {!companion && view.muted ? <Tooltip label={t('call.muted')} side="top" portal>
        <span className="xmimo-call-mini-muted" role="status" aria-label={t('call.muted')}>
          <LuMicOff size={12} aria-hidden="true" />
        </span>
      </Tooltip> : <small className="xmimo-call-mini-label">{label}</small>}
      {!companion && detached && onReturn && <Tooltip label={t('call.returnChat')} side="top" portal>
        <Button type="button" variant="ghost" size="sm" className="xmimo-call-mini-return" aria-label={t('call.returnChat')}
          data-xmimo-call-cue="open" onClick={onReturn}>
          <LuCornerUpLeft size={13} aria-hidden="true" />
          <span className="xmimo-call-return-title">{returnTitle}</span>
        </Button>
      </Tooltip>}
    </> : <>
      <header className="xmimo-call-header">
        <div className="xmimo-call-header-slot xmimo-call-header-left">
          <div className="xmimo-call-header-group">
            <Tooltip label={t('call.collapse')} portal>
              <Button size="sm" className="xmimo-call-top-btn" data-xmimo-call-cue="close" aria-label={t('call.collapse')} disabled={hasCallError} onClick={minimize}>
                <LuMinimize2 size={13} aria-hidden="true" />
              </Button>
            </Tooltip>
            {!hasCallError && !configuring && <Tooltip label={immersiveActionLabel} portal>
              <Button size="sm" className="xmimo-call-top-btn xmimo-call-immersive-btn" disabled={!writable}
                aria-label={immersiveActionLabel} aria-pressed={immersive} data-active={immersive}
                data-xmimo-call-cue={immersive ? 'toggle-off' : 'toggle-on'}
                onClick={toggleImmersive}>
                <LuFocus size={13} aria-hidden="true" />
              </Button>
            </Tooltip>}
          </div>
        </div>
        <div className="xmimo-call-header-center">
          {configuring ? <strong className="xmimo-call-options-title">{optionsTitle}</strong>
            : hasCallError ? <strong className="xmimo-call-options-title">{t('call.title')}</strong>
              : state === 'disabled' ? <span className="xmimo-call-sr-only" role="status">{label}</span>
                : <span className="xmimo-call-status-pill" data-state={state} data-active={islandActive}>
                  <CallStatusWave state={state} readLevel={readCallLevel} />
                  <span key={label} className="xmimo-call-status-text" role="status">{label}</span>
                </span>}
        </div>
        <div className="xmimo-call-header-slot xmimo-call-header-right">
          {!hasCallError && <div className="xmimo-call-header-group">
            {status === 'playing' || status === 'loading' ? <Tooltip label={t('call.stopSpeech')} portal>
              <Button size="sm" className="xmimo-call-top-btn xmimo-call-stop-btn" aria-label={t('call.stopSpeech')} data-xmimo-call-cue="stop" onClick={stopSpeech}>
                <IconStopFillRegular />
              </Button>
            </Tooltip> : !companion && !configuring && onModeChange ? <Tooltip label={t('call.switchToCompanion')} portal>
              <Button size="sm" className="xmimo-call-top-btn xmimo-call-companion-btn" disabled={!view.since} aria-label={t('call.switchToCompanion')} data-xmimo-call-cue="toggle-on"
                onClick={() => onModeChange('companion')}>
                <LuSmile size={13} aria-hidden="true" />
              </Button>
            </Tooltip> : null}
            <Tooltip label={optionsToggleLabel} portal>
              <Button size="sm" className="xmimo-call-top-btn" disabled={!readyControls} aria-label={optionsToggleLabel} aria-expanded={configuring} data-xmimo-call-cue={configuring ? 'close' : 'open'}
                onClick={() => setOptions(!configuring)}>
                {configuring ? <LuArrowLeft size={13} aria-hidden="true" /> : <LuSettings size={13} aria-hidden="true" />}
              </Button>
            </Tooltip>
          </div>}
        </div>
      </header>
      {!companion && detached && onReturn && <Tooltip label={t('call.returnChat')} side="top" portal>
        <Button type="button" variant="ghost" size="sm" className="xmimo-call-detached-bar" aria-label={t('call.returnChat')}
          data-xmimo-call-cue="open" onClick={onReturn}>
          <LuCornerUpLeft size={13} aria-hidden="true" />
          <span className="xmimo-call-return-title">{returnTitle}</span>
        </Button>
      </Tooltip>}
      {configuring ? <CallOptionsPanel call={call} scope={scope} view={view} t={t} companion={companion} canCancel={!companion && running && canCancel} /> : <>
        {avatarMode === 'whale'
          ? (state === 'connecting' || switchingAvatar
            ? <CallLoadingStage avatarMode="whale" />
            : <CallStage state={state} captions={captions} readLevel={readCallLevel} />)
          : <Suspense fallback={<CallLoadingStage avatarMode={avatarMode} />}>
              <CallLive2dStage key={modelName} t={t} mode={avatarMode} modelName={modelName} state={state} captions={captions} readLevel={readCallLevel}
                switching={state === 'connecting' || switchingAvatar} />
            </Suspense>}
        <div className="xmimo-call-meta">
          {hasCallError ? <div className="xmimo-call-caption xmimo-call-caption-error" role="alert">{label}</div>
            : <div className="xmimo-call-caption-slot" data-draft={isDraft && showingCaption}>
              {showingCaption ? isDraft
                ? <div className="xmimo-call-caption" data-active={hasActiveCaption} data-draft="true" title={displayCaption}>{displayCaption}</div>
                : <CallCaption text={displayCaption} active={hasActiveCaption} immersive={immersiveSurface} />
                : <div className="xmimo-call-timer"><Duration since={activeSince} /></div>}
            </div>}
        </div>
      </>}
      <footer className="xmimo-call-footer">
        <div className="xmimo-call-actions">
          {companion ? <Tooltip label={t('call.start')} portal>
            <Button className="xmimo-call-circle xmimo-call-connect" disabled={!canStartCall || !onModeChange} aria-label={t('call.start')}
              data-xmimo-call-cue="open" onClick={() => { setOptions(false); onModeChange?.('call') }}>
              <LuPhone size={16} aria-hidden="true" />
            </Button>
          </Tooltip> : <Tooltip label={micActionLabel} portal>
            <Button className="xmimo-call-circle xmimo-call-mic" disabled={!view.since || hasCallError} aria-label={micActionLabel}
              data-xmimo-call-cue={view.muted ? 'toggle-on' : 'toggle-off'} aria-pressed={view.muted} data-active={!view.muted}
              onClick={() => call.current?.mute(!view.muted)}>
              {view.muted ? <LuMicOff size={17} aria-hidden="true" /> : <LuMic size={17} aria-hidden="true" />}
            </Button>
          </Tooltip>}
          <Tooltip label={t(companion ? 'call.closeCompanion' : 'call.end')} portal>
            <Button className={`xmimo-call-circle ${companion ? 'xmimo-call-close' : 'xmimo-call-hangup'}`} aria-label={t(companion ? 'call.closeCompanion' : 'call.end')} data-xmimo-call-cue="close" onClick={end}>
              {companion ? <LuX size={18} aria-hidden="true" /> : <LuPhone size={17} fill="currentColor" aria-hidden="true" />}
            </Button>
          </Tooltip>
          <Tooltip label={captionActionLabel} portal>
            <Button className="xmimo-call-circle xmimo-call-captions-toggle" disabled={hasCallError} aria-label={captionActionLabel}
              data-xmimo-call-cue={showCaption ? 'toggle-off' : 'toggle-on'} aria-pressed={showCaption} data-active={showCaption}
              onClick={() => setShowCaption(value => !value)}>
              {showCaption ? <LuMessageSquareText size={16} aria-hidden="true" /> : <LuMessageSquareOff size={16} aria-hidden="true" />}
            </Button>
          </Tooltip>
        </div>
        {!configuring && !companion && (hasCallError || split || preferences.voiceCallShowHoldButton) && <div className="xmimo-call-bottom" data-split={(split && !hasCallError) || (hasCallError && Boolean(onModeChange))}>
          {hasCallError ? <>
            {onModeChange && <Button size="sm" className="xmimo-call-discard-btn" data-xmimo-call-cue="open" onClick={() => { setOptions(false); onModeChange('companion') }}>{t('call.companionMode')}</Button>}
            <Button variant="primary" size="sm" className="xmimo-call-retry-btn" data-xmimo-call-cue="open" onClick={() => { setOptions(false); restart(value => value + 1) }}>{t('action.retry')}</Button>
          </>
            : split ? <>
              <Button size="sm" className="xmimo-call-discard-btn" data-xmimo-call-cue="delete" onClick={() => { setOptions(false); call.current?.discard() }}>{t('call.discard')}</Button>
              <Button variant="primary" size="sm" className="xmimo-call-send-btn" data-xmimo-call-cue="send" disabled={!canSend || !view.transcript} onClick={() => { setOptions(false); call.current?.send(view.phase === 'queued') }}>{t(view.phase === 'queued' ? 'call.sendNow' : 'call.send')}</Button>
            </> : <Button size="sm" className="xmimo-call-hold-btn" data-xmimo-call-cue="open" disabled={!view.since || view.muted || view.phase === 'sending'}
              icon={<LuAudioLines size={13} aria-hidden="true" />}
              onClick={() => { setOptions(false); call.current?.hold() }}>{t('call.hold')}</Button>}
        </div>}
      </footer>
    </>}
  </aside>, document.body)}</>
}
