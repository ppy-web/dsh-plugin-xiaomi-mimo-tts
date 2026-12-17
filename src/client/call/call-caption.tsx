import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { useReducedMotion } from '../conversation/voiceorbs/lib/use-reduced-motion.js'
import { computeCaptionMarquee, normalizeSingleLineCaption, type CaptionMarqueePlan } from './call-caption-marquee.js'

const MARQUEE_EASING = 'cubic-bezier(0.37, 0, 0.63, 1)'

export interface CallCaptionProps {
  text: string
  active: boolean
  immersive: boolean
}

function samePlan(left: CaptionMarqueePlan | null, right: CaptionMarqueePlan | null): boolean {
  if (left === right) return true
  if (!left || !right) return false
  return left.distance === right.distance && left.durationMs === right.durationMs
}

/** 单行通话字幕：放得下时居中静止，超出宽度时左右缓慢往返滚动；减弱动态效果下改用省略号。 */
export function CallCaption({ text, active, immersive }: CallCaptionProps) {
  const singleLine = normalizeSingleLineCaption(text)
  const reducedMotion = useReducedMotion()
  const containerRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLSpanElement>(null)
  const animationRef = useRef<Animation | null>(null)
  const hoveredRef = useRef(false)
  const [plan, setPlan] = useState<CaptionMarqueePlan | null>(null)

  const measure = useCallback(() => {
    const viewport = viewportRef.current
    const track = trackRef.current
    if (!viewport || !track || !singleLine || reducedMotion) {
      setPlan(previous => previous === null ? previous : null)
      return
    }
    const style = window.getComputedStyle(viewport)
    const padLeft = Number.parseFloat(style.paddingLeft) || 0
    const padRight = Number.parseFloat(style.paddingRight) || 0
    const available = viewport.getBoundingClientRect().width - padLeft - padRight
    const content = track.getBoundingClientRect().width
    const next = computeCaptionMarquee(content, available)
    setPlan(previous => samePlan(previous, next) ? previous : next)
  }, [singleLine, reducedMotion])

  useLayoutEffect(() => {
    measure()
  }, [measure, active, immersive])

  useEffect(() => {
    const track = trackRef.current
    const host = containerRef.current?.parentElement ?? containerRef.current
    if (!track || !host || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => measure())
    observer.observe(track)
    if (host !== track) observer.observe(host)
    return () => observer.disconnect()
  }, [measure])

  useEffect(() => {
    const track = trackRef.current
    animationRef.current?.cancel()
    animationRef.current = null
    if (!track || !plan || reducedMotion || typeof track.animate !== 'function') return
    const animation = track.animate(
      [
        { transform: 'translateX(0px)', offset: 0, easing: 'linear' },
        { transform: 'translateX(0px)', offset: plan.startHoldEnd, easing: MARQUEE_EASING },
        { transform: `translateX(${-plan.distance}px)`, offset: plan.forwardEnd, easing: 'linear' },
        { transform: `translateX(${-plan.distance}px)`, offset: plan.endHoldEnd, easing: MARQUEE_EASING },
        { transform: 'translateX(0px)', offset: 1 },
      ],
      { duration: plan.durationMs, iterations: Infinity },
    )
    animationRef.current = animation
    if (hoveredRef.current) animation.pause()
    return () => {
      animation.cancel()
      if (animationRef.current === animation) animationRef.current = null
    }
  }, [plan, singleLine, reducedMotion])

  function onPointerEnter(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
    hoveredRef.current = true
    animationRef.current?.pause()
  }

  function onPointerLeave() {
    hoveredRef.current = false
    animationRef.current?.play()
  }

  if (!singleLine) return null
  return <div ref={containerRef} className="xmimo-call-caption xmimo-call-caption-line" data-active={active} data-draft="false"
    title={singleLine} onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}>
    <div ref={viewportRef} className="xmimo-call-caption-viewport" data-overflow={plan !== null}>
      <span ref={trackRef} className="xmimo-call-caption-track">{singleLine}</span>
    </div>
  </div>
}
