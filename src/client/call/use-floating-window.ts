import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { prefersReducedMotion } from '../conversation/voiceorbs/lib/use-reduced-motion.js'
import { clampCallWindowPosition, exceedsCallDragThreshold, findCallComposer, findCallSidebar, isDraggableCallTarget, observeCallFrameChrome, readCallViewport, resolveCallDragPosition, resolveCallWindowPosition, resolveDockedWindowPosition, shouldUnlatchDockedDrag, type CallWindowDock, type WindowPoint } from './call-window-position.js'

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
      scrollFrame = window.requestAnimationFrame(() => {
        scrollFrame = 0
        sync()
      })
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
