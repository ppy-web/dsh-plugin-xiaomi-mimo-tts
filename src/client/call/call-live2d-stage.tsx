import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { CallLive2dPlayer } from './live2d-player.js'
import { CALL_LIVE2D_MODEL_ROUTE } from '../../constants.js'
import type { CallAvatarMode } from '../../types/voice-call.js'
import type { Translate } from '../localization.js'
import type { OrbState } from '../conversation/voiceorbs/lib/orb-state.js'
import { observeActivity } from '../conversation/voiceorbs/lib/use-in-view.js'
import { prefersReducedMotion, subscribeReducedMotion } from '../conversation/voiceorbs/lib/use-reduced-motion.js'
import { hostRoute } from '../host-route.js'
import type { ReadingCaptions } from '../playback/reading-captions.js'
import { CallLoadingStage } from './call-loading-stage.js'
import { CallStage } from './call-stage.js'
import { SpeechLipSync } from './speech-lip-sync.js'
import { exceedsCallDragThreshold } from './call-window-position.js'
import { createLive2dReactions, type Live2dEmotion } from './live2d-reactions.js'
import { bustFitOffset, bustFitZoom } from './live2d-framing.js'

export type Live2dAvatarMode = Exclude<CallAvatarMode, 'whale'>

export interface CallLive2dStageProps {
  t: Translate
  mode: Live2dAvatarMode
  modelName: string
  randomExpressions: boolean
  state: OrbState
  captions: ReadingCaptions
  readLevel?: (() => number) | undefined
  switching?: boolean | undefined
  emotion?: Live2dEmotion | undefined
}

const ATTACK_RATE = 14
const RELEASE_RATE = 7

function approach(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt))
}

function applyView(player: CallLive2dPlayer, mode: Live2dAvatarMode) {
  if (player.model?.fullBody) {
    player.view.head = false
    player.view.fit = mode === 'live2d-full' ? 'whole' : 'frame'
    player.view.x = 0
    player.view.y = 0
    player.view.zoom = .95
    player.resize()
    return
  }
  player.view.fit = 'frame'
  if (mode === 'live2d-bust') {
    player.view.head = true
    player.view.x = 0
    player.view.y = .05
    player.view.zoom = 1.64
  } else {
    player.view.head = false
    player.view.x = 0
    player.view.y = -.04
    player.view.zoom = .95
  }
  player.resize()
  if (mode === 'live2d-bust') {
    const { clientWidth: width, clientHeight: height } = player.canvas
    if (!width || !height) return
    let top = player.canvasToModel(0, 0)[1]
    let bottom = player.canvasToModel(0, height)[1]
    const zoom = bustFitZoom(top, bottom, player.view.zoom)
    if (zoom < player.view.zoom) {
      player.view.zoom = zoom
      player.resize()
      top = player.canvasToModel(0, 0)[1]
      bottom = player.canvasToModel(0, height)[1]
      player.view.y -= bustFitOffset(top, bottom)
      player.resize()
    }
  }
}

export function CallLive2dStage({ t, mode, modelName, state, randomExpressions, captions, readLevel, switching = false, emotion }: CallLive2dStageProps) {
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const barsRef = useRef<HTMLDivElement>(null)
  const playerRef = useRef<CallLive2dPlayer | null>(null)
  const moodRef = useRef({ state, emotion, switching, randomExpressions })
  const reactionsRef = useRef<ReturnType<typeof createLive2dReactions> | null>(null)
  const modeRef = useRef(mode)
  const captionsRef = useRef(captions)
  const readLevelRef = useRef(readLevel)
  const tapStartRef = useRef<{ pointerId: number; x: number; y: number } | null>(null)
  const [ready, setReady] = useState(false)
  const [fullBody, setFullBody] = useState(false)
  const [fallback, setFallback] = useState(() => !CallLive2dPlayer.isSupported())
  const [loadFailed, setLoadFailed] = useState(false)

  useEffect(() => { captionsRef.current = captions }, [captions])
  useEffect(() => { readLevelRef.current = readLevel }, [readLevel])
  useEffect(() => {
    modeRef.current = mode
    const player = playerRef.current
    if (player && ready) applyView(player, mode)
  }, [mode, ready])

  useEffect(() => {
    moodRef.current = { state, emotion, switching, randomExpressions }
    reactionsRef.current?.update(moodRef.current)
  }, [state, emotion, switching, randomExpressions])

  useEffect(() => {
    if (fallback) return
    const stage = stageRef.current
    const canvas = canvasRef.current
    if (!stage || !canvas || !CallLive2dPlayer.isSupported()) {
      setFallback(true)
      return
    }

    let disposed = false
    let active = document.visibilityState === 'visible'
    let reduced = prefersReducedMotion()
    let energy = 0
    const lipSync = new SpeechLipSync()
    let nodX = 0
    let nodV = 0
    let sinceNod = 10
    let player: CallLive2dPlayer
    try {
      player = new CallLive2dPlayer(canvas, {
        idle: !reduced,
        followPointer: reduced ? false : 'page',
        maxPixelRatio: 1.5,
        autoplay: active && !reduced,
      })
    } catch {
      setFallback(true)
      return
    }

    playerRef.current = player
    const resizeView = new ResizeObserver(() => {
      if (!disposed && player.model) applyView(player, modeRef.current)
    })
    resizeView.observe(canvas)
    player.onContextLost = () => {
      if (!disposed) setFallback(true)
    }

    const syncPlayback = () => {
      if (disposed) return
      player.idle = !reduced
      player.followPointer = reduced ? false : 'page'
      if (reduced || !active) {
        player.pause()
        if (reduced) {
          lipSync.reset()
          nodX = 0
          nodV = 0
          player.params.mouthOpen = 0
          player.params.vowel = 0
        }
      } else {
        player.play()
      }
      reactionsRef.current?.update({ active, reduced })
    }

    const readPassiveEnergy = (currentState: OrbState, time: number): number => {
      if (currentState === 'listening') return Math.max(0, Math.min(1, readLevelRef.current?.() ?? 0))
      if (currentState === 'thinking') return .12 + .07 * (.5 + .5 * Math.sin(time * 2.4))
      if (currentState === 'connecting') return .1 + .05 * (.5 + .5 * Math.sin(time * 2))
      return 0
    }

    const removeDriver = player.use({
      order: 10,
      update(frame) {
        const currentState = moodRef.current.state
        const dt = Math.min(frame.dt, .05)
        const speaking = currentState === 'speaking' && !reduced
        const lip = lipSync.update({
          speaking,
          dt,
          time: frame.time,
          analyser: speaking ? captionsRef.current.getAnalyser() : null,
        })
        if (speaking) {
          energy = lip.bodyEnergy
        } else {
          const raw = reduced ? 0 : readPassiveEnergy(currentState, frame.time)
          energy = approach(energy, raw, raw > energy ? ATTACK_RATE : RELEASE_RATE, dt)
        }
        stage.style.setProperty('--energy', energy.toFixed(3))

        sinceNod += dt
        if (speaking && lip.onset && sinceNod > .42) {
          nodV -= 18 + Math.min(14, lip.mouth * 16)
          sinceNod = 0
        }
        const subSteps = Math.max(1, Math.ceil(dt * 120))
        const subDt = dt / subSteps
        for (let i = 0; i < subSteps; i++) {
          nodV += (-140 * nodX - 16 * nodV) * subDt
          nodX = Math.max(-4, Math.min(4, nodX + nodV * subDt))
        }
        if (speaking) {
          frame.params.mouthOpen = lip.mouth
          frame.params.vowel = lip.vowel
          frame.add({
            angleY: nodX - energy * 1.1,
            angleZ: Math.sin(frame.time * 1.6) * (.5 + energy * 1.1),
            browLY: energy * .16,
            browRY: energy * .16,
          })
        } else {
          frame.params.mouthOpen = 0
          frame.params.vowel = 0
          if (currentState === 'listening' && !reduced) {
            frame.add({
              angleZ: -2 - energy * 1.4,
              angleY: energy * 1.2,
              browLY: .12 + energy * .2,
              browRY: .12 + energy * .2,
            })
          } else if (currentState === 'thinking' && !reduced) {
            frame.add({ angleZ: 2.2 + Math.sin(frame.time * 1.1) * 1.1 })
          }
        }

        reactionsRef.current?.updateFrame(frame)

        if (barsRef.current && (currentState === 'speaking' || currentState === 'listening')) {
          const bars = barsRef.current.children
          for (let i = 0; i < bars.length; i++) {
            const bar = bars[i] as HTMLElement
            const centerWeight = 1 - Math.abs(i - 2) * .22
            const ripple = .55 + .45 * Math.sin(frame.time * (8.5 + i * 2.1) + i * 1.4)
            const level = Math.max(.18, Math.min(1, (.16 + energy * 1.05) * centerWeight * ripple))
            bar.style.transform = `scaleY(${level.toFixed(3)})`
          }
        }
      },
    })

    const unobserve = observeActivity(stage, next => {
      active = next
      syncPlayback()
    })
    const unsubReduced = subscribeReducedMotion(() => {
      reduced = prefersReducedMotion()
      syncPlayback()
    })

    const abort = new AbortController()
    const modelUrl = hostRoute(CALL_LIVE2D_MODEL_ROUTE) + (modelName ? `?${new URLSearchParams({ name: modelName })}` : '')
    void player.load(modelUrl, { signal: abort.signal }).then(model => {
      if (disposed) return
      setFullBody(model.fullBody)
      applyView(player, modeRef.current)
      syncPlayback()
      reactionsRef.current = createLive2dReactions(player, { ...moodRef.current, active, reduced })
      setReady(true)
    }).catch((error: unknown) => {
      if (disposed) return
      if (error instanceof Error && error.name === 'AbortError') return
      setLoadFailed(true)
      setFallback(true)
    })

    return () => {
      disposed = true
      reactionsRef.current?.dispose()
      reactionsRef.current = null
      abort.abort()
      resizeView.disconnect()
      removeDriver()
      unobserve()
      unsubReduced()
      playerRef.current = null
      player.dispose({ release: true })
    }
  }, [fallback, modelName])

  if (fallback) {
    return <>{state === 'connecting' || switching
      ? <CallLoadingStage avatarMode="whale" />
      : <CallStage state={state} captions={captions} readLevel={readLevel} />}
      {loadFailed && <p className="xmimo-call-model-failure" role="status">{t('call.modelLoadFailed')}</p>}</>
  }

  function reactToTap(point?: { x: number; y: number }) {
    const player = playerRef.current
    const canvas = canvasRef.current
    if (!player || !canvas || !canInteract) return
    let direction = 0
    if (point && !prefersReducedMotion()) {
      const rect = canvas.getBoundingClientRect()
      direction = Math.sign(point.x - rect.left - rect.width / 2)
      const [mx, my] = player.canvasToModel(point.x - rect.left, point.y - rect.top)
      player.poke(mx, my, 1.15)
    }
    reactionsRef.current?.tap(direction)
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button) return
    tapStartRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const tap = tapStartRef.current
    if (tap && tap.pointerId === event.pointerId && exceedsCallDragThreshold(tap.x, tap.y, event.clientX, event.clientY)) {
      tapStartRef.current = null
    }
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const tap = tapStartRef.current
    if (!tap || tap.pointerId !== event.pointerId) return
    tapStartRef.current = null
    if (exceedsCallDragThreshold(tap.x, tap.y, event.clientX, event.clientY)) return
    reactToTap({ x: event.clientX, y: event.clientY })
  }

  function onPointerCancel(event: PointerEvent<HTMLDivElement>) {
    if (tapStartRef.current?.pointerId === event.pointerId) tapStartRef.current = null
  }

  function onPointerLeave() {
    tapStartRef.current = null
  }

  const canInteract = ready && !switching && state !== 'connecting' && state !== 'error' && state !== 'disabled'
  return <div ref={stageRef} className="xmimo-call-stage xmimo-call-stage-live2d" data-state={state} data-avatar={mode} data-model-body={fullBody ? 'full' : undefined}
    role="button" /* dsh-ui-allow: Live2D 画布需区分拖拽与轻触，同时响应 Enter 和空格 */
    aria-label={t('call.avatarInteract')} aria-disabled={!canInteract} tabIndex={canInteract ? 0 : -1} data-xmimo-call-cue="press"
    onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} onPointerLeave={onPointerLeave}
    onClick={event => { if (event.detail === 0) reactToTap() }} onKeyDown={event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        if (!event.repeat) reactToTap()
      }
    }}>
    <div className="xmimo-call-aura">
      <span className="xmimo-call-glow" />
      <span className="xmimo-call-ring xmimo-call-ring-inner" />
      <span className="xmimo-call-ring xmimo-call-ring-outer" />
    </div>
    {!ready || switching ? <CallLoadingStage avatarMode={mode} overlay /> : null}
    <canvas ref={canvasRef} className="xmimo-call-live2d-canvas" data-ready={ready && !switching} />
    <div className="xmimo-call-dots">
      <span /><span /><span />
    </div>
    <div ref={barsRef} className="xmimo-call-bars">
      <span /><span /><span /><span /><span />
    </div>
  </div>
}
