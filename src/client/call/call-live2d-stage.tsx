import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Player } from '@livliv-dev/player'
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

export type Live2dAvatarMode = Exclude<CallAvatarMode, 'whale'>

export interface CallLive2dStageProps {
  t: Translate
  mode: Live2dAvatarMode
  modelName: string
  state: OrbState
  captions: ReadingCaptions
  readLevel?: (() => number) | undefined
  switching?: boolean | undefined
}

const ATTACK_RATE = 14
const RELEASE_RATE = 7
const TAP_LAUGH_MS = 1500

function approach(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt))
}

function applyView(player: Player, mode: Live2dAvatarMode) {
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
}

function applyMood(player: Player, state: OrbState, previous?: OrbState) {
  if (state === 'disabled') {
    player.setExpression(null)
    player.lookAt(null)
    player.setAway(true)
    return
  }
  player.setAway(false)
  if (state === 'error') {
    player.setExpression('sad', .9)
    player.lookAt(0, -.12)
    if (previous !== 'error') player.act('shake')
    return
  }
  if (state === 'listening') {
    player.setExpression(null)
    player.lookAt(0, .06)
    return
  }
  if (state === 'thinking') {
    player.setExpression(null)
    player.lookAt(.35, .28)
    return
  }
  if (state === 'speaking') {
    player.setExpression('smile', .24)
    player.lookAt(null)
    return
  }
  player.setExpression('smile', state === 'connecting' ? .2 : .32)
  player.lookAt(null)
}

export function CallLive2dStage({ t, mode, modelName, state, captions, readLevel, switching = false }: CallLive2dStageProps) {
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const barsRef = useRef<HTMLDivElement>(null)
  const playerRef = useRef<Player | null>(null)
  const stateRef = useRef(state)
  const modeRef = useRef(mode)
  const captionsRef = useRef(captions)
  const readLevelRef = useRef(readLevel)
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [ready, setReady] = useState(false)
  const [fallback, setFallback] = useState(() => !Player.isSupported())
  const [loadFailed, setLoadFailed] = useState(false)

  useEffect(() => { captionsRef.current = captions }, [captions])
  useEffect(() => { readLevelRef.current = readLevel }, [readLevel])
  useEffect(() => {
    modeRef.current = mode
    const player = playerRef.current
    if (player && ready) applyView(player, mode)
  }, [mode, ready])

  useEffect(() => {
    const previous = stateRef.current
    stateRef.current = state
    const player = playerRef.current
    if (player && ready) {
      clearTimeout(tapTimerRef.current)
      applyMood(player, state, previous)
    }
  }, [state, ready])

  useEffect(() => {
    if (fallback) return
    const stage = stageRef.current
    const canvas = canvasRef.current
    if (!stage || !canvas || !Player.isSupported()) {
      setFallback(true)
      return
    }

    let disposed = false
    let active = true
    let reduced = prefersReducedMotion()
    let energy = 0
    const lipSync = new SpeechLipSync()
    let nodX = 0
    let nodV = 0
    let sinceNod = 10
    let player: Player
    try {
      player = new Player(canvas, {
        idle: !reduced,
        followPointer: reduced ? false : 'page',
        maxPixelRatio: 1.5,
        autoplay: !reduced,
      })
    } catch {
      setFallback(true)
      return
    }

    playerRef.current = player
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
          player.resize()
        }
      } else {
        player.play()
      }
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
        const currentState = stateRef.current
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
    void player.load(modelUrl, { signal: abort.signal }).then(() => {
      if (disposed) return
      applyView(player, modeRef.current)
      applyMood(player, stateRef.current)
      syncPlayback()
      setReady(true)
    }).catch((error: unknown) => {
      if (disposed) return
      if (error instanceof Error && error.name === 'AbortError') return
      setLoadFailed(true)
      setFallback(true)
    })

    return () => {
      disposed = true
      clearTimeout(tapTimerRef.current)
      abort.abort()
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

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button) return
    const player = playerRef.current
    const canvas = canvasRef.current
    if (!player || !canvas || !ready) return
    if (stateRef.current === 'error' || stateRef.current === 'disabled') return
    const rect = canvas.getBoundingClientRect()
    const [mx, my] = player.canvasToModel(event.clientX - rect.left, event.clientY - rect.top)
    player.poke(mx, my, 1.15)
    player.act('hop')
    player.setExpression('laugh', .85)
    clearTimeout(tapTimerRef.current)
    tapTimerRef.current = setTimeout(() => {
      if (playerRef.current === player) applyMood(player, stateRef.current)
    }, TAP_LAUGH_MS)
  }

  return <div ref={stageRef} className="xmimo-call-stage xmimo-call-stage-live2d" data-state={state} data-avatar={mode} aria-hidden="true"
    onPointerDown={onPointerDown}>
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
