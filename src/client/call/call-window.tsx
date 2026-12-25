import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FocusEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../shared.js'
import { LuCornerUpLeft, LuMic, LuMicOff, LuMoon } from 'react-icons/lu'
import { observeSettingsSlice, resolvedSettingsSnapshot, useSettingsSlice } from '../settings/scope.js'
import { getCallSettingsWrites } from '../settings/call-settings-writes.js'
import { CallOptionsPanel } from './call-options.js'
import { renderVoiceQuestionPrompt } from './voice-question-answers.js'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AudioResponseStyle } from '../../types/settings.js'
import type { CallAvatarMode, CallSettings } from '../../types/voice-call.js'
import { CaptionVisual } from '../conversation/caption-visual.js'
import type { OrbState } from '../conversation/voiceorbs/lib/orb-state.js'
import { prefersReducedMotion } from '../conversation/voiceorbs/lib/use-reduced-motion.js'
import type { Translate } from '../localization.js'
import type { SoundEffectsController } from '../sound-effects/types.js'
import type { ReadingCaptions } from '../playback/reading-captions.js'
import { useClientStyle } from '../style/inject.js'
import { useWarningToast } from '../use-warning-toast.js'
import { CallCaption } from './call-caption.js'
import { normalizeSingleLineCaption } from './call-caption-marquee.js'
import { isImmersiveChromePinned, isImmersiveSurface, resolveImmersiveHideDelay, resolveImmersiveIdle } from './call-immersive.js'
import type { CallMode } from './call-manager.js'
import { CallSession, INITIAL, type CallOptions, type CallView } from './call-session.js'
import { CallHoldButton, CallWindowActions, CallWindowHeader, CallWindowStage, CompanionClose } from './call-window-surface.js'
import { clampCallWindowPosition, exceedsCallDragThreshold, findCallComposer, findCallSidebar, isDraggableCallTarget, observeCallFrameChrome, readCallViewport, resolveCallDragPosition, resolveCallWindowPosition, resolveDockedWindowPosition, shouldUnlatchDockedDrag, type CallWindowDock, type WindowPoint } from './call-window-position.js'
import style from './call.css?raw'
export { CallLive2dStage } from './call-window-surface.js'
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
    voiceCallRandomExpressions: resolved.voiceCallRandomExpressions,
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
  onEnterCompanion: () => void
  canEnterCall?: boolean | undefined
  onEnterCall?: (() => void) | undefined
  scope: ConfigForm<TtsSettings>
  soundEffects: Pick<SoundEffectsController, 'playRingtone'>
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

function measureVisibleBottomInset(el: HTMLElement): number {
  const stage = el.querySelector<HTMLElement>('.xmimo-call-stage')
  if (!stage) return 0
  return Math.max(0, el.offsetHeight - (stage.offsetTop + stage.offsetHeight))
}

export interface FloatingWindowOptions {
  onDragChange?: (dragging: boolean) => void
  dockable?: boolean
  compact?: boolean
  flushBottom?: boolean
}

export function useFloatingWindow(sessionId?: string, options?: ((dragging: boolean) => void) | FloatingWindowOptions) {
  const normalized = typeof options === 'function' ? { onDragChange: options } : options ?? {}
  const { onDragChange, dockable = false, compact = false, flushBottom = false } = normalized
  const panel = useRef<HTMLElement>(null)
  const grab = useRef<{
    pointerId: number
    x: number
    y: number
    startX: number
    startY: number
    moved: boolean
    startedDocked: CallWindowDock
    unlatched: boolean
  } | null>(null)
  const manualPoint = useRef<WindowPoint | null>(null)
  const [dock, setDock] = useState<CallWindowDock>(null)
  const [dockPreview, setDockPreview] = useState<CallWindowDock>(null)
  const dockRef = useRef<CallWindowDock>(null)
  const dockPreviewRef = useRef<CallWindowDock>(null)
  const dockableRef = useRef(dockable)
  const compactRef = useRef(compact)
  const flushBottomRef = useRef(flushBottom)
  const settleTimerRef = useRef<number | null>(null)
  const onDragChangeRef = useRef(onDragChange)
  const stopTrackingRef = useRef<() => void>(() => {})
  const suppressClickRef = useRef<() => void>(() => {})
  onDragChangeRef.current = onDragChange
  dockableRef.current = dockable
  compactRef.current = compact
  flushBottomRef.current = flushBottom
  const clearSettling = useCallback(() => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current)
      settleTimerRef.current = null
    }
    if (panel.current) delete panel.current.dataset.settling
  }, [])
  const startSettling = useCallback((mode: 'true' | 'undock' = 'true') => {
    clearSettling()
    const el = panel.current
    if (!el || prefersReducedMotion()) return
    el.dataset.settling = mode
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null
      if (panel.current) delete panel.current.dataset.settling
    }, 360)
  }, [clearSettling])
  const updateDockPreview = useCallback((next: CallWindowDock) => {
    if (dockPreviewRef.current === next) return
    dockPreviewRef.current = next
    setDockPreview(next)
  }, [])
  const place = useCallback((point: WindowPoint | null, dragged = false) => {
    const el = panel.current
    if (!el) return
    const size = { width: el.offsetWidth, height: el.offsetHeight }
    const viewport = readCallViewport()
    if (dockRef.current === 'right') {
      const bottomInset = compactRef.current ? 0 : measureVisibleBottomInset(el)
      const next = resolveDockedWindowPosition(
        point?.top ?? el.offsetTop,
        size,
        viewport,
        compactRef.current,
        compactRef.current ? undefined : { bottomInset, flushBottom: true },
      )
      manualPoint.current = next
      el.style.left = next.left + 'px'
      el.style.top = next.top + 'px'
      return undefined
    }
    const bottomInset = flushBottomRef.current ? measureVisibleBottomInset(el) : 0
    const clampOptions = flushBottomRef.current ? { bottomInset, flushBottom: true } : undefined
    const composer = point ? undefined : findCallComposer(el.ownerDocument, viewport, sessionId)
    const next = point
      ? clampCallWindowPosition(point, size, viewport, clampOptions)
      : resolveCallWindowPosition(size, viewport, composer?.rect)
    if (dragged) manualPoint.current = next
    el.style.left = next.left + 'px'
    el.style.top = next.top + 'px'
    return composer?.element
  }, [sessionId])
  const undock = useCallback(() => {
    if (dockRef.current === null) return
    dockRef.current = null
    updateDockPreview(null)
    const el = panel.current
    const viewport = readCallViewport()
    if (el) {
      manualPoint.current = {
        left: viewport.width,
        top: manualPoint.current?.top ?? el.offsetTop,
      }
    }
    startSettling('undock')
    setDock(null)
  }, [startSettling, updateDockPreview])
  useLayoutEffect(() => {
    const el = panel.current
    if (!el) return
    let composer: HTMLElement | undefined
    let conversation: Element | null = null
    let sidebar: HTMLElement | null = null
    let scrollFrame = 0
    const sync = () => {
      if (grab.current?.moved) return
      const next = place(manualPoint.current)
      const nextSidebar = findCallSidebar(el.ownerDocument)
      if (nextSidebar !== sidebar) {
        if (sidebar) observer.unobserve(sidebar)
        sidebar = nextSidebar
        if (sidebar) observer.observe(sidebar)
      }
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
      if (scrollFrame || manualPoint.current || dockRef.current !== null) return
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
  }, [place])
  useLayoutEffect(() => {
    place(manualPoint.current)
  }, [dock, compact, flushBottom, place])
  useEffect(() => {
    if (!dockable && dockRef.current !== null) undock()
  }, [dockable, undock])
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
    const shouldDock = Boolean(
      !cancelled
      && active?.moved
      && dockableRef.current
      && (dockPreviewRef.current === 'right' || (active.startedDocked === 'right' && !active.unlatched)),
    )
    const stayedDocked = Boolean(active?.startedDocked === 'right' && !active.unlatched)
    updateDockPreview(null)
    if (panel.current) delete panel.current.dataset.dragging
    if (active?.moved) {
      if (shouldDock) {
        dockRef.current = 'right'
        if (!stayedDocked) {
          startSettling()
          setDock('right')
        }
        place(manualPoint.current)
      } else if (panel.current) {
        const el = panel.current
        const viewport = readCallViewport()
        const size = { width: el.offsetWidth, height: el.offsetHeight }
        const clampOptions = flushBottomRef.current
          ? { bottomInset: measureVisibleBottomInset(el), flushBottom: true }
          : undefined
        const currentPoint = manualPoint.current ?? { left: el.offsetLeft, top: el.offsetTop }
        const clamped = clampCallWindowPosition(
          currentPoint,
          size,
          viewport,
          clampOptions,
        )
        if (clamped.left !== currentPoint.left || clamped.top !== currentPoint.top) {
          startSettling()
        }
        manualPoint.current = clamped
        el.style.left = clamped.left + 'px'
        el.style.top = clamped.top + 'px'
      }
      onDragChangeRef.current?.(false)
      if (!cancelled) suppressNextClick()
    }
  }
  useEffect(() => () => {
    clearSettling()
    stopTrackingRef.current()
    suppressClickRef.current()
    if (grab.current?.moved) onDragChangeRef.current?.(false)
    grab.current = null
  }, [clearSettling])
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
        startedDocked: dockRef.current,
        unlatched: false,
      }
      const onMove = (moveEvent: globalThis.PointerEvent) => {
        const current = grab.current
        const el = panel.current
        if (!current || !el || moveEvent.pointerId !== current.pointerId) return
        if (!current.moved) {
          if (!exceedsCallDragThreshold(current.startX, current.startY, moveEvent.clientX, moveEvent.clientY)) return
          current.moved = true
          clearSettling()
          el.dataset.dragging = 'true'
          onDragChangeRef.current?.(true)
        }
        const viewport = readCallViewport()
        if (current.startedDocked === 'right' && !current.unlatched) {
          const bottomInset = compactRef.current ? 0 : measureVisibleBottomInset(el)
          const dockOptions = compactRef.current ? undefined : { bottomInset, flushBottom: true }
          if (!shouldUnlatchDockedDrag(current.startX, moveEvent.clientX, 'right')) {
            const next = resolveDockedWindowPosition(
              moveEvent.clientY - current.y,
              { width: el.offsetWidth, height: el.offsetHeight },
              viewport,
              compactRef.current,
              dockOptions,
            )
            manualPoint.current = next
            el.style.left = next.left + 'px'
            el.style.top = next.top + 'px'
            return
          }
          current.unlatched = true
          dockRef.current = null
          updateDockPreview(null)
          if (compactRef.current) {
            current.x = 44
            current.y = 40
            const next = clampCallWindowPosition(
              { left: moveEvent.clientX - current.x, top: moveEvent.clientY - current.y },
              { width: 88, height: 80 },
              viewport,
            )
            manualPoint.current = next
            startSettling('undock')
          } else {
            const restored = resolveDockedWindowPosition(
              moveEvent.clientY - current.y,
              { width: el.offsetWidth, height: el.offsetHeight },
              viewport,
              false,
              flushBottomRef.current ? dockOptions : undefined,
            )
            current.x = moveEvent.clientX - restored.left
            manualPoint.current = restored
            el.style.left = restored.left + 'px'
            el.style.top = restored.top + 'px'
          }
          setDock(null)
          return
        }
        const visibleBottomInset = compactRef.current ? 0 : measureVisibleBottomInset(el)
        const result = resolveCallDragPosition(
          { left: moveEvent.clientX - current.x, top: moveEvent.clientY - current.y },
          { width: el.offsetWidth, height: el.offsetHeight },
          viewport,
          {
            dockable: dockableRef.current,
            pointerX: moveEvent.clientX,
            wasPreview: dockPreviewRef.current === 'right',
            ...(flushBottomRef.current ? { bottomInset: visibleBottomInset, flushBottom: true } : {}),
            ...(compactRef.current ? {} : { dockBottomInset: visibleBottomInset }),
          },
        )
        updateDockPreview(result.dockPreview)
        manualPoint.current = result.point
        el.style.left = result.point.left + 'px'
        el.style.top = result.point.top + 'px'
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
  return { panel, handle, dock, dockPreview, undock }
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
  const {
    t, onBack, sessionId, incoming, ready, launch, mode = 'call', onEnterCompanion, canEnterCall = false, onEnterCall, scope, soundEffects, canPromptAccess = true,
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
    voiceCallRandomExpressions: writeState.patch.voiceCallRandomExpressions ?? savedCall.voiceCallRandomExpressions,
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
  const configuring = !companion && options && !hasCallError
  const compact = collapsed === launch && !hasCallError
  useEffect(() => {
    if (editingDraft && (compact || configuring || companion || hasCallError || !view.since)) {
      call.current?.endDraftEdit()
      setEditingDraft(false)
    }
  }, [editingDraft, compact, configuring, companion, hasCallError, view.since])
  const dockBlocked = configuring || hasCallError || editingDraft || split
  const { panel, handle, dock, dockPreview, undock } = useFloatingWindow(sessionId, {
    onDragChange: setDragging,
    dockable: !dockBlocked,
    compact,
    flushBottom: companion && !compact,
  })
  const docked = dock === 'right'
  const undockLabel = t(companion ? 'call.undockCompanion' : compact ? 'call.undockOrb' : 'call.undock')
  const dockBarLabel = `${label} · ${undockLabel}`
  const hasError = hasCallError || state === 'error'
  const connecting = !companion && state === 'connecting'
  const immersiveState = { immersive, compact, configuring, hasError, connecting, split, hovered, keyboardFocused, dragging }
  const immersiveSurface = isImmersiveSurface(immersiveState)
  const immersivePinned = isImmersiveChromePinned(immersiveState)
  const companionCloseVisible = hovered || keyboardFocused || touchActivity > 0
  const immersiveIdle = companion ? immersiveSurface && !companionCloseVisible : resolveImmersiveIdle(immersiveState, chromeVisible)
  const hasActiveCaption = Boolean(caption)
  const isDraft = !companion && (view.holding || view.phase === 'queued') && (!!view.transcript.trim() || editingDraft)
  const displayCaption = caption || (!companion && view.holding ? t('call.holdHint') : '')
  const showingCaption = editingDraft || (isDraft ? Boolean(displayCaption.trim()) : Boolean(showCaption && normalizeSingleLineCaption(displayCaption)))
  useEffect(() => {
    if (connecting) initialRevealRef.current = true
  }, [connecting])
  useEffect(() => {
    // Companion controls have no initial reveal or mouse-leave delay. Only taps need a timer.
    if (companion && !touchActivity) return
    if (!companion && (!immersiveSurface || immersivePinned)) {
      if (hovered || keyboardFocused || dragging) initialRevealRef.current = false
      setChromeVisible(true)
      return
    }
    if (!chromeVisible) return
    const delay = resolveImmersiveHideDelay({
      touchRevealed: touchActivity > 0,
      initialReveal: initialRevealRef.current,
    })
    const timer = window.setTimeout(() => {
      setTouchActivity(0)
      initialRevealRef.current = false
      setChromeVisible(false)
    }, delay)
    return () => window.clearTimeout(timer)
  }, [companion, immersiveSurface, immersivePinned, chromeVisible, hovered, keyboardFocused, dragging, touchActivity])
  useEffect(() => {
    // 浏览器或桌面窗口失焦时主动释放悬停态，避免控件停留在常显状态。
    const handleWindowBlur = () => {
      if (draggingRef.current) return
      setHovered(false)
      setKeyboardFocused(false)
      setTouchActivity(0)
    }
    window.addEventListener('blur', handleWindowBlur)
    return () => window.removeEventListener('blur', handleWindowBlur)
  }, [])
  useEffect(() => {
    if (!touchActivity || (!companion && !immersiveSurface)) return
    const handleOutsidePointerDown = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && panel.current?.contains(event.target)) return
      setTouchActivity(0)
      initialRevealRef.current = false
      setChromeVisible(false)
    }
    document.addEventListener('pointerdown', handleOutsidePointerDown, true)
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown, true)
  }, [companion, immersiveSurface, touchActivity, panel])
  useEffect(() => {
    if (configuring || compact || state === 'connecting') return
    if (shownAvatarRef.current === avatarMode) return
    shownAvatarRef.current = avatarMode
    if (prefersReducedMotion()) return
    setSwitchingAvatar(true)
    const timer = window.setTimeout(() => setSwitchingAvatar(false), 340)
    return () => { window.clearTimeout(timer); setSwitchingAvatar(false) }
  }, [avatarMode, configuring, compact, state])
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
    call.current?.close()
    onBack()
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
    setTouchActivity(0)
    setHovered(true)
  }
  function onPanelPointerMove(event: PointerEvent<HTMLElement>) {
    if (hovered || !supportsHoverPointer(event.pointerType)) return
    setTouchActivity(0)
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
    if (event.pointerType === 'touch' && (companion || immersiveSurface)) {
      setHovered(false)
      setKeyboardFocused(false)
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
  const showStopSpeech = !hasCallError && (status === 'playing' || status === 'loading')
  return <>{toast}{createPortal(<aside className="xmimo-call" ref={panel} aria-label={t(companion ? 'call.companionMode' : 'call.title')} data-mode={mode} data-mini={compact} data-detached={detached} data-state={state} data-configuring={configuring}
    data-avatar={avatarMode} data-docked={dock ?? undefined} data-dock-preview={dockPreview ?? undefined}
    data-keyboard-focused={keyboardFocused || undefined}
    data-immersive={immersiveSurface} data-immersive-idle={immersiveIdle}
    {...handle} onPointerEnter={onPanelPointerEnter} onPointerMove={onPanelPointerMove} onPointerLeave={onPanelPointerLeave}
    onPointerDownCapture={onPanelPointerDownCapture} onFocusCapture={onPanelFocusCapture} onBlurCapture={onPanelBlurCapture}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (configuring) setOptions(false)
      else if (!docked) minimize()
    }}>
    {companion && <CompanionClose t={t} visible={companionCloseVisible && !docked} autoFocus={keyboardFocused}
      canEnterCall={canEnterCall} onEnterCall={onEnterCall} onClose={onBack} />}
    {compact ? docked ? <>
      <span className="xmimo-call-sr-only" role="status">{label}</span>
      <Tooltip side="left" label={dockBarLabel} portal>
        <Button type="button" variant="ghost" className="xmimo-call-dock-bar"
          aria-label={dockBarLabel} data-xmimo-call-cue="open" onClick={undock}>
          <span className="xmimo-call-dock-indicator" aria-hidden="true" />
        </Button>
      </Tooltip>
    </> : <>
      {!companion && <header className="xmimo-call-mini-header">
        <Duration since={view.since} />
      </header>}
      <div className="xmimo-call-mini-orb">
        <CaptionVisual variant={variant} captions={captions} state={state} readRecordingLevel={call.current?.level}
          control={{ label: t(companion ? 'call.expandCompanion' : 'call.expand'), onClick: () => { autoCollapsedRef.current = false; setCollapsed(null) } }} />
      </div>
      {waitingLabel ? <small className="xmimo-call-mini-label" role="status">{waitingLabel}</small> : null}
      {companion ? <small className="xmimo-call-mini-label" role="status">{label}</small> : <Tooltip label={micActionLabel} side="top" portal>
        <Button type="button" size="sm" variant="ghost" className="xmimo-call-mini-muted" aria-label={micActionLabel}
          data-resting={view.resting} aria-pressed={view.muted} disabled={detached || !view.since || hasCallError} onClick={() => call.current?.cycleMicrophone()}>
          {view.resting ? <LuMoon size={12} aria-hidden="true" /> : view.muted ? <LuMicOff size={12} aria-hidden="true" /> : <LuMic size={12} aria-hidden="true" />}
        </Button>
      </Tooltip>}
      {!companion && onReturn && <Tooltip label={t(detached ? 'call.returnChat' : 'call.expand')} side="top" portal>
        <Button type="button" variant="ghost" size="sm" className="xmimo-call-mini-return" aria-label={t(detached ? 'call.returnChat' : 'call.expand')}
          data-xmimo-call-cue="open" onClick={detached ? onReturn : () => setCollapsed(null)}>
          <LuCornerUpLeft size={13} aria-hidden="true" />
          <span className="xmimo-call-return-title">{returnTitle}</span>
        </Button>
      </Tooltip>}
    </> : <>
      {companion ? <span className="xmimo-call-sr-only" role="status">{label}</span>
        : <CallWindowHeader t={t} state={state} label={label} immersive={immersive} immersiveIdle={immersiveIdle} readLevel={readCallLevel}
          controls={{ configuring, hasCallError, writable, ready: !!view.since, showStopSpeech,
            minimize, toggleImmersive, stopSpeech: () => call.current?.stopSpeech(), toggleOptions: () => setOptions(!configuring),
            enterCompanion: onEnterCompanion }} />}
      {!companion && detached && onReturn && <Tooltip label={t('call.returnChat')} side="top" portal>
        <Button type="button" variant="ghost" size="sm" className="xmimo-call-detached-bar" aria-label={t('call.returnChat')}
          data-xmimo-call-cue="open" onClick={onReturn}>
          <LuCornerUpLeft size={13} aria-hidden="true" />
          <span className="xmimo-call-return-title">{returnTitle}</span>
        </Button>
      </Tooltip>}
      {configuring ? <CallOptionsPanel call={call} scope={scope} view={view} t={t} audioFocus={audioFocus} soundEffects={soundEffects} onOpenCallSettings={onOpenCallSettings ? () => {
        call.current?.mute(true); setOptions(false); setCollapsed(launch); onOpenCallSettings()
      } : undefined} /> : <>
        <CallWindowStage t={t} state={state} avatarMode={avatarMode} modelName={modelName} captions={captions}
          randomExpressions={preferences.voiceCallRandomExpressions} readLevel={readCallLevel} switchingAvatar={switchingAvatar} />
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
      {!companion && <footer className="xmimo-call-footer">
        <CallWindowActions t={t} controls={{ hasCallError, micDisabled: !view.since, micActionLabel,
          muted: view.muted, resting: view.resting, canTransferDraft, showCaption, end,
          cycleMicrophone: () => call.current?.cycleMicrophone(),
          captionAction: canTransferDraft ? transferDraft : () => setShowCaption(value => !value) }} />
        {!configuring && waitingLabel ? <div className="xmimo-call-bottom">
          <span role="status">{waitingLabel}</span>
          {onReturn ? <Button type="button" size="sm" variant="outline" onClick={onReturn}>{t('call.callback')}</Button> : null}
        </div> : null}
        {!configuring && waitingLabel && view.question && !view.muted ? <div className="xmimo-call-bottom">
          <span role="status">{renderVoiceQuestionPrompt(view.question, t('call.start') === '语音通话')}</span>
        </div> : null}
        {!configuring && (hasCallError || split || (preferences.voiceCallShowHoldButton && !view.holding)) && <div className="xmimo-call-bottom" data-split={split && !hasCallError}>
          {hasCallError ?
            <Button variant="primary" size="sm" className="xmimo-call-retry-btn" data-xmimo-call-cue="open" onClick={() => { setOptions(false); restart(value => value + 1) }}>{t('action.retry')}</Button>
            : split ? <>
              <Button size="sm" className="xmimo-call-discard-btn" data-xmimo-call-cue="delete" onClick={() => { setOptions(false); call.current?.discard() }}>{t('call.discard')}</Button>
              <Button variant="primary" size="sm" className="xmimo-call-send-btn" data-xmimo-call-cue="send" disabled={!canSend || !view.transcript} onClick={() => { setOptions(false); call.current?.send(view.phase === 'queued') }}>{t(view.phase === 'queued' ? 'call.sendNow' : 'call.send')}</Button>
            </> : <CallHoldButton t={t} disabled={!view.since || view.muted || view.phase === 'sending'}
              onHold={() => { setOptions(false); call.current?.hold() }} />}
        </div>}
      </footer>}
      {!compact && docked && <Button type="button" variant="ghost" className="xmimo-call-dock-hit"
        aria-label={undockLabel} data-xmimo-call-cue="open" onClick={undock} />}
    </>}
  </aside>, document.body)}</>
}
