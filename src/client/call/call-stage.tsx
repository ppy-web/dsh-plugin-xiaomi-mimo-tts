import { useEffect, useRef, type CSSProperties, type PointerEvent } from 'react'
import { CALL_WHALE_ROUTE } from '../../constants.js'
import type { OrbState } from '../conversation/voiceorbs/lib/orb-state.js'
import { observeActivity } from '../conversation/voiceorbs/lib/use-in-view.js'
import { prefersReducedMotion, subscribeReducedMotion } from '../conversation/voiceorbs/lib/use-reduced-motion.js'
import { hostRoute } from '../host-route.js'
import type { ReadingCaptions } from '../playback/reading-captions.js'
import { SpeechLipSync } from './speech-lip-sync.js'
import { exceedsCallDragThreshold } from './call-window-position.js'
import { faceTransitionDuration, pickWhaleFace, WHALE_FACES, type WhaleFace } from './whale-face.js'

const MAX_DT = .05
const ATTACK_RATE = 12
const RELEASE_RATE = 6
const MOUTH_HOLD_SECONDS = .065
const ERROR_SHAKE_SECONDS = .5
const TAP_JOY_SECONDS = .48

function approach(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt))
}

function smoothstep(t: number): number {
  const clamped = Math.max(0, Math.min(1, t))
  return clamped * clamped * (3 - 2 * clamped)
}

interface FaceBlender {
  readonly current: WhaleFace
  snap(face: WhaleFace): void
  transitionTo(face: WhaleFace, duration: number): void
  advance(dt: number): void
}

// Cover-only alpha stack: the outgoing base face stays at opacity 1 underneath while the incoming face
// fades 0 -> 1 on top, keeping combined silhouette opacity locked at 1.0 with zero transparency dip.
function createFaceBlender(figure: HTMLDivElement, initial: WhaleFace): FaceBlender {
  const layers = new Map<WhaleFace, HTMLSpanElement>()
  for (const node of figure.querySelectorAll<HTMLSpanElement>('.xmimo-call-face')) {
    const key = node.dataset.face as WhaleFace | undefined
    if (key) layers.set(key, node)
  }
  let base: WhaleFace = initial
  let mid: WhaleFace | null = null
  let top: WhaleFace | null = null
  let target: WhaleFace = initial
  let progress = 1
  let duration = 0
  let reversing = false

  const setLayer = (face: WhaleFace, opacity: number, zIndex: number) => {
    const node = layers.get(face)
    if (!node) return
    node.style.opacity = opacity === 0 ? '0' : opacity === 1 ? '1' : opacity.toFixed(3)
    node.style.zIndex = String(zIndex)
  }

  const snap = (face: WhaleFace) => {
    for (const key of WHALE_FACES) setLayer(key, key === face ? 1 : 0, key === face ? 1 : 0)
    base = face
    mid = null
    top = null
    target = face
    progress = 1
    duration = 0
    reversing = false
    figure.dataset.face = face
  }

  snap(initial)

  return {
    get current() { return target },
    snap,
    transitionTo(next: WhaleFace, nextDuration: number) {
      if (next === target) return
      target = next
      figure.dataset.face = next
      if (nextDuration <= 0) {
        snap(next)
        return
      }
      if (next === base && top !== null && mid === null) {
        reversing = true
        duration = nextDuration
        return
      }
      if (next === top && reversing) {
        reversing = false
        duration = nextDuration
        return
      }
      if (top !== null) {
        const currentTopAlpha = smoothstep(progress)
        if (mid !== null) setLayer(mid, 0, 0)
        if (currentTopAlpha >= .98) {
          setLayer(base, 0, 0)
          base = top
          setLayer(base, 1, 1)
          mid = null
        } else if (currentTopAlpha > .02) {
          mid = top
          setLayer(mid, currentTopAlpha, 2)
        } else {
          setLayer(top, 0, 0)
          mid = null
        }
      }
      top = next
      reversing = false
      progress = 0
      duration = nextDuration
      setLayer(top, 0, mid ? 3 : 2)
    },
    advance(dt: number) {
      if (top === null || dt <= 0) return
      const step = duration > 0 ? dt / duration : 1
      if (reversing) {
        progress = Math.max(0, progress - step)
        if (progress <= 0) {
          setLayer(top, 0, 0)
          top = null
          reversing = false
          progress = 1
        } else {
          setLayer(top, smoothstep(progress), 2)
        }
        return
      }
      progress = Math.min(1, progress + step)
      if (progress >= 1) {
        setLayer(base, 0, 0)
        if (mid !== null) {
          setLayer(mid, 0, 0)
          mid = null
        }
        base = top
        setLayer(base, 1, 1)
        top = null
      } else {
        setLayer(top, smoothstep(progress), mid ? 3 : 2)
      }
    },
  }
}

export interface CallStageProps {
  state: OrbState
  captions: ReadingCaptions
  readLevel?: (() => number) | undefined
}

export function CallStage({ state, captions, readLevel }: CallStageProps) {
  const stageRef = useRef<HTMLDivElement>(null)
  const figureRef = useRef<HTMLDivElement>(null)
  const auraRef = useRef<HTMLDivElement>(null)
  const barsRef = useRef<HTMLDivElement>(null)
  const stateRef = useRef(state)
  const readLevelRef = useRef(readLevel)
  const captionsRef = useRef(captions)
  const pointerTarget = useRef({ x: 0, y: 0 })
  const tapStartRef = useRef<{ pointerId: number; x: number; y: number } | null>(null)
  const joyUntilRef = useRef(0)
  const errorAtRef = useRef(-10)
  const wakeRef = useRef<() => void>(() => {})

  useEffect(() => {
    const previous = stateRef.current
    stateRef.current = state
    if (state === 'error' && previous !== 'error') errorAtRef.current = performance.now() / 1000
    wakeRef.current()
  }, [state])

  useEffect(() => { readLevelRef.current = readLevel }, [readLevel])
  useEffect(() => { captionsRef.current = captions }, [captions])

  useEffect(() => {
    const stage = stageRef.current
    const figure = figureRef.current
    if (!stage || !figure) return

    let raf = 0
    let active = true
    let reduced = prefersReducedMotion()
    let lastNow: number | null = null
    let elapsed = 0
    let energy = 0
    let pointerX = 0
    let pointerY = 0
    const lipSync = new SpeechLipSync()
    const initialFace = pickWhaleFace(stateRef.current, { mouthDrive: 0, previous: 'smile', blinking: false, joyful: false })
    const blender = createFaceBlender(figure, initialFace)
    let mouthSwitchedAt = -1
    let blinkStart = 2.6 + Math.random() * 2.4
    let blinkEnd = blinkStart + .13
    let doubleBlink = false

    const applyStatic = (currentState: OrbState) => {
      const nextFace = pickWhaleFace(currentState, { mouthDrive: currentState === 'speaking' ? .5 : 0, previous: blender.current, blinking: false, joyful: false })
      blender.snap(nextFace)
      stage.style.setProperty('--energy', currentState === 'speaking' || currentState === 'listening' ? '.35' : '0')
      figure.style.transform = ''
      if (auraRef.current) auraRef.current.style.transform = ''
    }

    const scheduleBlink = (now: number) => {
      if (!doubleBlink && Math.random() < .2) {
        doubleBlink = true
        blinkStart = now + .25
      } else {
        doubleBlink = false
        blinkStart = now + 2.8 + Math.random() * 3.4
      }
      blinkEnd = blinkStart + .13
    }

    const readPassiveEnergy = (currentState: OrbState, time: number): number => {
      if (currentState === 'listening') return Math.max(0, Math.min(1, readLevelRef.current?.() ?? 0))
      if (currentState === 'thinking') return .12 + .07 * (.5 + .5 * Math.sin(time * 2.6))
      if (currentState === 'connecting') return .1 + .05 * (.5 + .5 * Math.sin(time * 2.1))
      return 0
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
      const currentState = stateRef.current
      if (reduced) {
        applyStatic(currentState)
        return
      }
      const dt = lastNow === null ? 0 : Math.min((nowMs - lastNow) / 1000, MAX_DT)
      lastNow = nowMs
      elapsed += dt
      const nowSec = nowMs / 1000

      const lip = lipSync.update({
        speaking: currentState === 'speaking',
        dt,
        time: elapsed,
        analyser: currentState === 'speaking' ? captionsRef.current.getAnalyser() : null,
      })
      if (currentState === 'speaking') {
        energy = lip.bodyEnergy
      } else {
        const rawEnergy = readPassiveEnergy(currentState, elapsed)
        energy = approach(energy, rawEnergy, rawEnergy > energy ? ATTACK_RATE : RELEASE_RATE, dt)
      }
      pointerX = approach(pointerX, pointerTarget.current.x, 6, dt)
      pointerY = approach(pointerY, pointerTarget.current.y, 6, dt)

      if (elapsed >= blinkEnd) scheduleBlink(elapsed)
      const blinking = elapsed >= blinkStart && elapsed < blinkEnd
      const joyRemaining = Math.max(0, joyUntilRef.current - nowSec)
      const joyful = joyRemaining > 0 && currentState !== 'error' && currentState !== 'disabled'

      const mouthDrive = currentState === 'speaking' ? lip.mouth : 0
      const desired = pickWhaleFace(currentState, { mouthDrive, previous: blender.current, blinking, joyful })
      const isMouthSwap = currentState === 'speaking' && ((blender.current === 'talk' && desired === 'smile') || (blender.current === 'smile' && desired === 'talk'))
      if (desired !== blender.current && (!isMouthSwap || elapsed - mouthSwitchedAt >= MOUTH_HOLD_SECONDS)) {
        const fadeSeconds = faceTransitionDuration(blender.current, desired)
        blender.transitionTo(desired, fadeSeconds)
        if (isMouthSwap) mouthSwitchedAt = elapsed
      }
      blender.advance(dt)

      const breathe = Math.sin(elapsed * 1.55) * .7 + Math.sin(elapsed * .78 + .8) * .3
      let tx = pointerX * 2
      let ty = -breathe * .85 + pointerY * 1.2
      let rot = pointerX * 1.1 + Math.sin(elapsed * .75) * .3
      let sx = 1
      let sy = 1 + breathe * .004

      if (currentState === 'speaking') {
        ty -= energy * 1.2
        rot += Math.sin(elapsed * 1.9) * (.3 + energy * .55)
        sy += energy * .007
        sx -= energy * .003
      } else if (currentState === 'listening') {
        rot += -.9 - energy * .5 + Math.sin(elapsed * 1.2) * .25
        ty -= energy * .6
        const zoom = 1.005 + energy * .007
        sx *= zoom
        sy *= zoom
      } else if (currentState === 'thinking') {
        rot += 1 + Math.sin(elapsed * 1.1) * .5
        ty += Math.sin(elapsed * 1.5) * .7
      } else if (currentState === 'connecting') {
        ty += Math.sin(elapsed * 1.7) * .9
      } else if (currentState === 'disabled') {
        ty = -breathe * .45
        rot = 0
      } else if (currentState === 'error') {
        const sinceError = nowSec - errorAtRef.current
        const shake = sinceError >= 0 && sinceError < ERROR_SHAKE_SECONDS
          ? Math.exp(-7 * sinceError) * Math.sin(sinceError * 26) * 2.8 : 0
        rot = shake
        ty = 1
      }

      if (joyful) {
        const p = 1 - joyRemaining / TAP_JOY_SECONDS
        const hop = Math.sin(p * Math.PI)
        ty -= hop * 3.5
        sy += hop * .018
        sx -= hop * .008
      }

      stage.style.setProperty('--energy', energy.toFixed(3))
      figure.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) rotate(${rot.toFixed(2)}deg) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`
      if (auraRef.current) {
        auraRef.current.style.transform = `translate3d(${(-pointerX * 3.5).toFixed(2)}px, ${(-pointerY * 2.5).toFixed(2)}px, 0)`
      }
      if (barsRef.current && (currentState === 'speaking' || currentState === 'listening')) {
        const bars = barsRef.current.children
        for (let i = 0; i < bars.length; i++) {
          const bar = bars[i] as HTMLElement
          const centerWeight = 1 - Math.abs(i - 2) * .22
          const ripple = .55 + .45 * Math.sin(elapsed * (8.5 + i * 2.1) + i * 1.4)
          const level = Math.max(.18, Math.min(1, (.16 + energy * 1.05) * centerWeight * ripple))
          bar.style.transform = `scaleY(${level.toFixed(3)})`
        }
      }

      raf = requestAnimationFrame(tick)
    }

    const wake = () => {
      if (!active) return
      if (reduced) {
        halt()
        applyStatic(stateRef.current)
        return
      }
      if (raf === 0) raf = requestAnimationFrame(tick)
    }

    wakeRef.current = wake
    const unobserve = observeActivity(stage, next => {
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

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const tap = tapStartRef.current
    if (tap && tap.pointerId === event.pointerId && exceedsCallDragThreshold(tap.x, tap.y, event.clientX, event.clientY)) {
      tapStartRef.current = null
    }
    if (event.pointerType !== 'mouse' || !stageRef.current) return
    const rect = stageRef.current.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    pointerTarget.current = {
      x: Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width - .5) * 2)),
      y: Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height - .5) * 2)),
    }
  }

  function onPointerLeave() {
    pointerTarget.current = { x: 0, y: 0 }
    tapStartRef.current = null
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button) return
    if (stateRef.current === 'error' || stateRef.current === 'disabled') return
    tapStartRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const tap = tapStartRef.current
    if (!tap || tap.pointerId !== event.pointerId) return
    tapStartRef.current = null
    if (exceedsCallDragThreshold(tap.x, tap.y, event.clientX, event.clientY)) return
    if (stateRef.current === 'error' || stateRef.current === 'disabled') return
    joyUntilRef.current = performance.now() / 1000 + TAP_JOY_SECONDS
    wakeRef.current()
  }

  function onPointerCancel(event: PointerEvent<HTMLDivElement>) {
    if (tapStartRef.current?.pointerId === event.pointerId) tapStartRef.current = null
  }

  const figureStyle = { '--whale-image': `url("${hostRoute(CALL_WHALE_ROUTE)}")` } as CSSProperties

  return <div ref={stageRef} className="xmimo-call-stage" data-state={state} aria-hidden="true"
    onPointerMove={onPointerMove} onPointerLeave={onPointerLeave} onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}>
    <div ref={auraRef} className="xmimo-call-aura">
      <span className="xmimo-call-glow" />
      <span className="xmimo-call-ring xmimo-call-ring-inner" />
      <span className="xmimo-call-ring xmimo-call-ring-outer" />
    </div>
    <div ref={figureRef} className="xmimo-call-figure" data-face="smile" style={figureStyle}>
      {WHALE_FACES.map(name => <span key={name} className="xmimo-call-face" data-face={name} />)}
    </div>
    <div className="xmimo-call-dots">
      <span /><span /><span />
    </div>
    <div ref={barsRef} className="xmimo-call-bars">
      <span /><span /><span /><span /><span />
    </div>
  </div>
}
