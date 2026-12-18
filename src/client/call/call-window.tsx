import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FocusEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../shared.js'
import { LuArrowLeft, LuPencil, LuCornerUpLeft, LuFocus, LuMessageSquareOff, LuMessageSquareText, LuMic, LuMicOff, LuMinimize2, LuMoon, LuPhone, LuSmile, LuX } from 'react-icons/lu'
import { LuAudioLines, LuSettings } from '../icons.js'
import { observeSettingsSlice, resolvedSettingsSnapshot, useSettingsSlice } from '../settings/scope.js'
import { getCallSettingsWrites } from '../settings/call-settings-writes.js'
import { CallOptionsPanel } from './call-options.js'
import { renderVoiceQuestionPrompt } from './voice-question-answers.js'
import { Button, IconStopFillRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AudioResponseStyle } from '../../types/settings.js'
import type { CallAvatarMode, CallSettings } from '../../types/voice-call.js'
import { CaptionVisual } from '../conversation/caption-visual.js'
import type { OrbState } from '../conversation/voiceorbs/lib/orb-state.js'
import { observeActivity } from '../conversation/voiceorbs/lib/use-in-view.js'
import { prefersReducedMotion, subscribeReducedMotion } from '../conversation/voiceorbs/lib/use-reduced-motion.js'
import type { Translate } from '../localization.js'
import type { SoundEffectsController } from '../sound-effects/types.js'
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
import { clampCallWindowPosition, exceedsCallDragThreshold, findCallComposer, isDraggableCallTarget, observeCallFrameChrome, readCallViewport, resolveCallWindowPosition, type WindowPoint } from './call-window-position.js'
import style from './call.css?raw'
export const CallLive2dStage = lazy(() => import('./call-live2d-stage.js').then(module => ({ default: module.CallLive2dStage })))
export type { CallServices } from './call-session.js'

function selectCallWindowSettings(snapshot: ConfigFormSnapshot<TtsSettings>) {
  const ready = snapshot.status === 'ready'
  const resolved = resolvedSettingsSnapshot(snapshot)
  return {
    writable: ready && snapshot.writable,
    voiceCallPause: resolved.voiceCallPause,
    voiceCallSensitivity: resolved.voiceCallSensitivity,
    voiceCallAvatar: resolved.voiceCallAvatar,
    voiceCallModel: resolved.voiceCallModel,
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
  scope: ConfigForm<TtsSettings>
  soundEffects: Pick<SoundEffectsController, 'playRingtone'>
  canCancel: boolean
  canPromptAccess?: boolean | undefined
  keepOnSwitch?: boolean | undefined
  detached?: boolean | undefined
  sessionTitle?: string | undefined
  waiting?: 'approval' | 'plan' | 'question' | undefined
  onOpenCallSettings?: (() => void) | undefined
  onReturn?: (() => void) | undefined
  variant: AudioResponseStyle
  running: boolean
  captions: ReadingCaptions
  playback: CallOptions['playback'] & { subscribe: (listener: () => void) => () => void }
  t: Translate
  onBack: () => void
}

export function useFloatingWindow(sessionId?: string, onDragChange?: (dragging: boolean) => void) {
  const panel = useRef<HTMLElement>(null)
  const grab = useRef<{ pointerId: number; x: number; y: number; startX: number; startY: number; moved: boolean } | null>(null)
  const manualPoint = useRef<WindowPoint | null>(null)
  const onDragChangeRef = useRef(onDragChange)
  const stopTrackingRef = useRef<() => void>(() => {})
  const suppressClickRef = useRef<() => void>(() => {})
  onDragChangeRef.current = onDragChange
  function place(point: WindowPoint | null, dragged = false) {
    const el = panel.current
    if (!el) return
    const size = { width: el.offsetWidth, height: el.offsetHeight }
    const viewport = readCallViewport()
    const composer = point ? undefined : findCallComposer(el.ownerDocument, viewport, sessionId)
    const next = point ? clampCallWindowPosition(point, size, viewport) : resolveCallWindowPosition(size, viewport, composer?.rect)
    if (dragged) manualPoint.current = next
    el.style.left = next.left + 'px'
    el.style.top = next.top + 'px'
    return composer?.element
  }
  useLayoutEffect(() => {
    const el = panel.current
    if (!el) return
    let composer: HTMLElement | undefined
    let conversation: Element | null = null
    let scrollFrame = 0
    const sync = () => {
      const next = place(manualPoint.current)
      if (next === composer) return
      if (composer) observer.unobserve(composer)
      if (conversation) observer.unobserve(conversation)
      composer = next
      conversation = composer?.closest('[data-conversation-variant="main"]') ?? null
      if (composer) observer.observe(composer)
      if (conversation) observer.observe(conversation)
    }
    const observer = new ResizeObserver(sync)
    const onScroll = () => {
      if (scrollFrame || manualPoint.current) return
      scrollFrame = window.requestAnimationFrame(() => { scrollFrame = 0; sync() })
    }
    observer.observe(el)
    window.addEventListener('resize', sync)
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    const stopChromeWatch = observeCallFrameChrome(sync)
    sync()
    return () => {
      observer.disconnect()
      window.cancelAnimationFrame(scrollFrame)
      window.removeEventListener('resize', sync)
      window.removeEventListener('scroll', onScroll, true)
      stopChromeWatch()
    }
  }, [sessionId])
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
        place({ left: moveEvent.clientX - current.x, top: moveEvent.clientY - current.y }, true)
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

function CallStatusWave({ state, visible, readLevel }: { state: OrbState; visible: boolean; readLevel: () => number }) {
  const waveRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const wave = waveRef.current
    if (!wave || state !== 'listening' || !visible) return
    let active = document.visibilityState === 'visible'
    let timer: number | undefined
    let previousLevel = -1

    const sample = () => {
      const level = Math.round(Math.max(0, Math.min(1, readLevel())) * 20)
      if (level === previousLevel) return
      previousLevel = level
      wave.style.transform = `scaleY(${(.4 + level * .03).toFixed(2)})`
    }
    const sync = () => {
      window.clearInterval(timer)
      if (active && !prefersReducedMotion()) {
        sample()
        timer = window.setInterval(sample, 50)
      } else {
        previousLevel = -1
        wave.style.removeProperty('transform')
      }
    }
    const unobserve = observeActivity(wave, next => {
      active = next
      sync()
    })
    const unsubReduced = subscribeReducedMotion(sync)
    sync()
    return () => {
      window.clearInterval(timer)
      wave.style.removeProperty('transform')
      unobserve()
      unsubReduced()
    }
  }, [state, visible, readLevel])

  return <span ref={waveRef} className="xmimo-call-status-wave" data-state={state} aria-hidden="true">
    <span /><span /><span />
  </span>
}

export function CallWindow(props: CallWindowProps) {
  useClientStyle('call', style)
  const {
    t, onBack, sessionId, incoming, ready, launch, mode = 'call', canStartCall = true, onModeChange, scope, soundEffects, canCancel, canPromptAccess = true,
    keepOnSwitch = false, detached = false, sessionTitle, waiting, onReturn, onOpenCallSettings,
    observedTurns, variant, captions, playback, running, sessions, audioFocus, automaticReading, stopAllPlayback, onSteer, connectPresence, appendDraft, checkSubmission, questionSource, speakQuestion,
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
    voiceCallShowHoldButton: writeState.patch.voiceCallShowHoldButton ?? savedCall.voiceCallShowHoldButton,
    voiceCallImmersive: writeState.patch.voiceCallImmersive ?? savedCall.voiceCallImmersive,
    voiceCallSmartPause: writeState.patch.voiceCallSmartPause ?? savedCall.voiceCallSmartPause,
    voiceCallBargeIn: writeState.patch.voiceCallBargeIn ?? savedCall.voiceCallBargeIn,
    voiceCallWaitForReply: writeState.patch.voiceCallWaitForReply ?? savedCall.voiceCallWaitForReply,
  }), [savedCall, writeState.patch])
  const writable = savedCall.writable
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
  const [editingDraft, setEditingDraft] = useState(false)
  const draftTextId = useId()
  const draftButtonRef = useRef<HTMLButtonElement>(null)
  const restoreDraftFocus = useRef(false)
  useLayoutEffect(() => {
    if (!editingDraft && restoreDraftFocus.current) {
      restoreDraftFocus.current = false
      draftButtonRef.current?.focus()
    }
  }, [editingDraft])
  const [retry, restart] = useState(0)
  const [view, setView] = useState<CallView>(INITIAL)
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
      ...(connectPresence ? { connectPresence } : {}),
      ...(appendDraft ? { appendDraft } : {}), ...(checkSubmission ? { checkSubmission } : {}),
      ...(questionSource ? { questionSource } : {}), ...(speakQuestion ? { speakQuestion } : {}),
    }, setView)
    call.current = session
    session.configure(preferencesRef.current)
    const unsubscribe = observeSettingsSlice(scope, snapshot => snapshot.status === 'ready' && resolvedSettingsSnapshot(snapshot).voiceCallEnabled, enabled => {
      if (!enabled) session.close()
    })
    const snapshot = scope.getSnapshot()
    if (snapshot.status === 'ready' && resolvedSettingsSnapshot(snapshot).voiceCallEnabled) void session.start()
    return () => { unsubscribe(); session.close(); call.current = null }
  }, [companion, scope, sessions, sessionId, ready, audioFocus, automaticReading, playback, captions, observedTurns, stopAllPlayback, onSteer, connectPresence, appendDraft, checkSubmission, questionSource, speakQuestion, incoming, retry])
  useEffect(() => { call.current?.configure(preferences) }, [preferences])
  useEffect(() => () => { void writes.flush() }, [writes])
  useEffect(() => { if (writable) void writes.flush() }, [writable, writes])
  useEffect(() => { call.current?.syncRunning(running) }, [running])
  useEffect(() => { call.current?.setKeepOnSwitch(keepOnSwitch) }, [keepOnSwitch])
  useEffect(() => { call.current?.syncCanPrompt(canPromptAccess) }, [canPromptAccess])
  useEffect(() => { call.current?.setDetached(detached) }, [detached, companion, retry])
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
    : (view.error ? 'error' : view.resting ? 'disabled' : view.phase === 'connecting' || view.phase === 'listening' ? view.phase
      : view.phase === 'waiting' ? 'listening' : view.phase === 'recognizing' || view.phase === 'sending' ? 'thinking' : status === 'playing' ? 'speaking' : status === 'error' ? 'error'
      : !view.muted && view.holding ? 'listening' : running || status === 'loading' ? 'thinking' : 'idle')
  const label = companion
    ? (state === 'error' ? t('call.playError') : state === 'speaking' ? t('call.speaking') : state === 'thinking' ? t('call.thinking') : t('call.companionIdle'))
    : (view.error ? t(`call.${view.error}`) : state === 'error' ? t('call.playError') : state === 'disabled' ? t('call.resting') : view.muted ? t('call.muted')
      : view.phase === 'recognizing' || view.phase === 'sending' || view.phase === 'waiting' || view.phase === 'queued' ? t(`call.${view.phase}`)
      : view.holding && view.phase === 'idle' ? t('call.holding') : t(`call.${state}`))
  const caption = companion
    ? (state === 'speaking' && speaking ? words.text : '')
    : ((view.holding || view.phase === 'queued') && view.transcript ? view.transcript : state === 'speaking' ? speaking ? words.text : '' : view.note ? t(`call.${view.note}`) : view.transcript)
  const canSend = view.phase === 'idle' || view.phase === 'waiting' || view.phase === 'queued'
  const split = !companion && !!view.transcript.trim() && (view.holding || view.phase === 'waiting' || view.phase === 'queued')
  const canTransferDraft = !companion && !!view.transcript.trim() && view.phase !== 'sending'
  const micActionLabel = t(view.resting ? 'call.wake' : view.muted ? 'call.rest' : 'call.mute')
  const captionActionLabel = t(canTransferDraft ? 'call.toDraft' : showCaption ? 'call.hideCaptions' : 'call.showCaptions')
  const configuring = options && !hasCallError
  const compact = collapsed === launch && !hasCallError
  useEffect(() => {
    if (editingDraft && (compact || configuring || companion || hasCallError || !view.since)) {
      call.current?.endDraftEdit()
      setEditingDraft(false)
    }
  }, [editingDraft, compact, configuring, companion, hasCallError, view.since])
  const readyControls = companion || Boolean(view.since)
  const { panel, handle } = useFloatingWindow(sessionId, setDragging)
  const hasError = hasCallError || state === 'error'
  const connecting = !companion && state === 'connecting'
  const immersiveState = { immersive, compact, configuring, hasError, connecting, split, hovered, keyboardFocused, dragging }
  const immersiveSurface = isImmersiveSurface(immersiveState)
  const immersivePinned = isImmersiveChromePinned(immersiveState)
  const immersiveIdle = resolveImmersiveIdle(immersiveState, chromeVisible)
  const immersiveActionLabel = t(immersive ? 'call.exitImmersive' : 'call.enterImmersive')
  const hasActiveCaption = Boolean(caption)
  const isDraft = !companion && (view.holding || view.phase === 'queued') && (!!view.transcript.trim() || editingDraft)
  const displayCaption = caption || (!companion && view.holding ? t('call.holdHint') : '')
  const showingCaption = editingDraft || (isDraft ? Boolean(displayCaption.trim()) : Boolean(showCaption && normalizeSingleLineCaption(displayCaption)))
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
  function editDraft() {
    if (!call.current?.beginDraftEdit()) return
    setEditingDraft(true)
  }
  function finishDraftEdit() {
    call.current?.endDraftEdit()
    setEditingDraft(false)
  }
  function transferDraft() {
    if (!call.current?.transferDraft()) {
      warn(t('call.toDraftFailed'))
      return
    }
    setEditingDraft(false)
    if (detached) onReturn?.()
  }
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
  function changeMode(next: CallMode) {
    setOptions(false)
    onModeChange?.(next)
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
  const waitingLabel = waiting ? t(`call.${waiting}`) : null
  const optionsTitle = t(companion ? 'call.companionOptions' : 'call.options')
  const optionsToggleLabel = configuring ? t(companion ? 'call.backCompanion' : 'call.back') : optionsTitle
  const companionToggleHint = t(companion ? 'call.switchToVoiceCall' : 'call.switchToCompanion')
  const showStopSpeech = !hasCallError && (status === 'playing' || status === 'loading')
  const showCompanionToggle = !configuring && Boolean(onModeChange)
  const stopSpeechLabel = t('call.stopSpeech')
  return <>{toast}{createPortal(<aside className="xmimo-call" ref={panel} aria-label={t(companion ? 'call.companionMode' : 'call.title')} data-mode={mode} data-mini={compact} data-detached={detached} data-state={state} data-configuring={configuring}
    data-immersive={immersiveSurface} data-immersive-idle={immersiveIdle}
    {...handle} onPointerEnter={onPanelPointerEnter} onPointerMove={onPanelPointerMove} onPointerLeave={onPanelPointerLeave}
    onPointerDownCapture={onPanelPointerDownCapture} onFocusCapture={onPanelFocusCapture} onBlurCapture={onPanelBlurCapture}
    onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { if (configuring) setOptions(false); else minimize() } }}>
    {compact ? <>
      {!companion && <header className="xmimo-call-mini-header">
        <Duration since={view.since} />
      </header>}
       <div className="xmimo-call-mini-orb">{orb}</div>
       {waitingLabel ? <small className="xmimo-call-mini-label" role="status">{waitingLabel}</small> : null}
      {!companion ? <Tooltip label={micActionLabel} side="top" portal>
        <Button type="button" size="sm" variant="ghost" className="xmimo-call-mini-muted" aria-label={micActionLabel}
          data-resting={view.resting} aria-pressed={view.muted} disabled={detached || !view.since || hasCallError} onClick={() => call.current?.cycleMicrophone()}>
          {view.resting ? <LuMoon size={12} aria-hidden="true" /> : view.muted ? <LuMicOff size={12} aria-hidden="true" /> : <LuMic size={12} aria-hidden="true" />}
        </Button>
      </Tooltip> : <small className="xmimo-call-mini-label">{label}</small>}
      {!companion && onReturn && <Tooltip label={t(detached ? 'call.returnChat' : 'call.expand')} side="top" portal>
        <Button type="button" variant="ghost" size="sm" className="xmimo-call-mini-return" aria-label={t(detached ? 'call.returnChat' : 'call.expand')}
          data-xmimo-call-cue="open" onClick={detached ? onReturn : () => setCollapsed(null)}>
          <LuCornerUpLeft size={13} aria-hidden="true" />
          <span className="xmimo-call-return-title">{returnTitle}</span>
        </Button>
      </Tooltip>}
    </> : <>
      <header className="xmimo-call-header">
        <div className="xmimo-call-header-slot xmimo-call-header-left">
          <div className="xmimo-call-header-group">
            <Tooltip side="top" label={t('call.collapse')} portal>
              <Button size="sm" className="xmimo-call-top-btn" data-xmimo-call-cue="close" aria-label={t('call.collapse')} disabled={hasCallError} onClick={minimize}>
                <LuMinimize2 size={13} aria-hidden="true" />
              </Button>
            </Tooltip>
            {!hasCallError && !configuring && <Tooltip side="top" label={immersiveActionLabel} portal>
              <Button size="sm" className="xmimo-call-top-btn xmimo-call-toggle-btn" disabled={!writable}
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
                  <CallStatusWave state={state} visible={!immersiveIdle} readLevel={readCallLevel} />
                  <span key={label} className="xmimo-call-status-text" role="status">{label}</span>
                </span>}
        </div>
        <div className="xmimo-call-header-slot xmimo-call-header-right">
          {(showCompanionToggle || !hasCallError) && <div className="xmimo-call-header-group">
            {(showStopSpeech || showCompanionToggle) && <Tooltip side="top" label={showStopSpeech ? stopSpeechLabel : companionToggleHint} portal>
              <Button type="button" size="sm" className={`xmimo-call-top-btn ${showStopSpeech ? 'xmimo-call-stop-btn' : 'xmimo-call-toggle-btn'}`}
                disabled={!showStopSpeech && companion && !canStartCall}
                aria-label={showStopSpeech ? stopSpeechLabel : t('call.companionMode')}
                aria-pressed={showStopSpeech ? undefined : companion} data-active={showStopSpeech ? undefined : companion}
                data-xmimo-call-cue={showStopSpeech ? 'stop' : companion ? 'toggle-off' : 'toggle-on'}
                onClick={showStopSpeech ? stopSpeech : () => changeMode(companion ? 'call' : 'companion')}>
                {showStopSpeech ? <IconStopFillRegular /> : <LuSmile size={13} aria-hidden="true" />}
              </Button>
            </Tooltip>}
            {!hasCallError && <Tooltip side="top" label={optionsToggleLabel} portal>
              <Button size="sm" className="xmimo-call-top-btn" disabled={!readyControls} aria-label={optionsToggleLabel} aria-expanded={configuring} data-xmimo-call-cue={configuring ? 'close' : 'open'}
                onClick={() => setOptions(!configuring)}>
                {configuring ? <LuArrowLeft size={13} aria-hidden="true" /> : <LuSettings size={13} aria-hidden="true" />}
              </Button>
            </Tooltip>}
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
      {configuring ? <CallOptionsPanel call={call} scope={scope} view={view} t={t} companion={companion} audioFocus={audioFocus} soundEffects={soundEffects} canCancel={!companion && running && canCancel} onOpenCallSettings={onOpenCallSettings ? () => {
        call.current?.mute(true); setOptions(false); setCollapsed(launch); onOpenCallSettings()
      } : undefined} /> : <>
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
                ? editingDraft ? <textarea autoFocus className="xmimo-call-caption xmimo-call-draft-editor" data-active="true" data-draft="true"
                    aria-label={t('call.editDraft')} rows={3} value={view.transcript}
                    onChange={event => call.current?.updateDraft(event.target.value)} onBlur={finishDraftEdit}
                    onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); restoreDraftFocus.current = true; event.currentTarget.blur() } }} />
                  : <Tooltip side="top" label={t('call.editDraftHint')} portal>
                    <button ref={draftButtonRef} type="button" className="xmimo-call-caption xmimo-call-draft-edit" data-active={hasActiveCaption} data-draft="true"
                      aria-label={t('call.editDraft')} aria-describedby={draftTextId} onClick={editDraft}><span id={draftTextId}>{displayCaption}</span></button>
                  </Tooltip>
                : <CallCaption text={displayCaption} active={hasActiveCaption} immersive={immersiveSurface} />
                : companion ? null
                : <div className="xmimo-call-timer"><Duration since={view.since} /></div>}
            </div>}
        </div>
      </>}
      <footer className="xmimo-call-footer">
        <div className="xmimo-call-actions">
          {companion ? <Tooltip side="top" label={t('call.start')} portal>
            <Button className="xmimo-call-circle xmimo-call-connect" disabled={!canStartCall || !onModeChange} aria-label={t('call.start')}
            data-xmimo-call-cue="open" onClick={() => changeMode('call')}>
              <LuPhone size={16} aria-hidden="true" />
            </Button>
          </Tooltip> : <Tooltip side="top" label={micActionLabel} portal>
            <Button className="xmimo-call-circle xmimo-call-mic" disabled={!view.since || hasCallError} aria-label={micActionLabel}
              data-xmimo-call-cue={view.resting ? 'toggle-on' : 'toggle-off'} aria-pressed={view.muted} data-active={!view.muted} data-resting={view.resting}
              onClick={() => call.current?.cycleMicrophone()}>
              {view.resting ? <LuMoon size={17} aria-hidden="true" /> : view.muted ? <LuMicOff size={17} aria-hidden="true" /> : <LuMic size={17} aria-hidden="true" />}
            </Button>
          </Tooltip>}
          <Tooltip side="top" label={t(companion ? 'call.closeCompanion' : 'call.end')} portal>
            <Button className={`xmimo-call-circle ${companion ? 'xmimo-call-close' : 'xmimo-call-hangup'}`} aria-label={t(companion ? 'call.closeCompanion' : 'call.end')} data-xmimo-call-cue="close" onClick={end}>
              {companion ? <LuX size={18} aria-hidden="true" /> : <LuPhone size={17} fill="currentColor" aria-hidden="true" />}
            </Button>
          </Tooltip>
          <Tooltip side="top" label={captionActionLabel} portal>
            <Button className="xmimo-call-circle xmimo-call-captions-toggle" disabled={hasCallError} aria-label={captionActionLabel}
              data-xmimo-call-cue={canTransferDraft ? 'open' : showCaption ? 'toggle-off' : 'toggle-on'} aria-pressed={canTransferDraft ? undefined : showCaption} data-active={canTransferDraft || showCaption}
              onClick={canTransferDraft ? transferDraft : () => setShowCaption(value => !value)}>
              {canTransferDraft ? <LuPencil size={16} aria-hidden="true" />
                : showCaption ? <LuMessageSquareText size={16} aria-hidden="true" /> : <LuMessageSquareOff size={16} aria-hidden="true" />}
            </Button>
          </Tooltip>
        </div>
        {!configuring && !companion && waitingLabel ? <div className="xmimo-call-bottom">
          <span role="status">{waitingLabel}</span>
          {onReturn ? <Button type="button" size="sm" variant="outline" onClick={onReturn}>{t('call.callback')}</Button> : null}
        </div> : null}
        {!configuring && !companion && waitingLabel && view.question && !view.muted ? <div className="xmimo-call-bottom">
          <span role="status">{renderVoiceQuestionPrompt(view.question, t('call.start') === '语音通话')}</span>
        </div> : null}
        {!configuring && !companion && (hasCallError || split || (preferences.voiceCallShowHoldButton && !view.holding)) && <div className="xmimo-call-bottom" data-split={split && !hasCallError}>
          {hasCallError ?
            <Button variant="primary" size="sm" className="xmimo-call-retry-btn" data-xmimo-call-cue="open" onClick={() => { setOptions(false); restart(value => value + 1) }}>{t('action.retry')}</Button>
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
