import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FocusEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../shared.js'
import { LuCornerUpLeft, LuMic, LuMicOff, LuMoon } from 'react-icons/lu'
import { observeSettingsSlice, resolvedSettingsSnapshot } from '../settings/scope.js'
import { CallOptionsPanel } from './call-options.js'
import { renderVoiceQuestionPrompt } from './voice-question-answers.js'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AudioResponseStyle } from '../../types/settings.js'
import type { CallAvatarMode } from '../../types/voice-call.js'
import { CaptionVisual } from '../conversation/caption-visual.js'
import type { OrbState } from '../conversation/voiceorbs/lib/orb-state.js'
import { prefersReducedMotion } from '../conversation/voiceorbs/lib/use-reduced-motion.js'
import type { Translate } from '../localization.js'
import type { SoundEffectsController } from '../sound-effects/types.js'
import type { ReadingCaptions } from '../playback/reading-captions.js'
import { useClientStyle } from '../style/inject.js'
import { useWarningToast } from '../use-warning-toast.js'
import { isImmersiveChromePinned, isImmersiveSurface, resolveImmersiveHideDelay, resolveImmersiveIdle } from './call-immersive.js'
import type { CallMode } from './call-manager.js'
import { CallSession, INITIAL, type CallOptions, type CallView } from './call-session.js'
import { CallHoldButton, CallWindowActions, CallWindowHeader, CallWindowStage, CompanionClose } from './call-window-surface.js'
import style from './call-styles.js'
import { useFloatingWindow } from './use-floating-window.js'
import { useCallWindowSettings } from './use-call-window-settings.js'
import { CallWindowCaption, Duration, useCallDraft } from './call-window-caption.js'

export { useFloatingWindow, type FloatingWindowOptions } from './use-floating-window.js'
export { CallLive2dStage } from './call-window-surface.js'
export type { CallServices } from './call-session.js'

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

export function CallWindow(props: CallWindowProps) {
  useClientStyle('call', style)
  const {
    t, onBack, sessionId, incoming, ready, launch, mode = 'call', onEnterCompanion, canEnterCall = false, onEnterCall, scope, soundEffects, canPromptAccess = true,
    keepOnSwitch = false, detached = false, sessionTitle, waiting, onReturn, onOpenCallSettings,
    observedTurns, variant, captions, playback, running, sessions, audioFocus, automaticReading, stopAllPlayback, onSteer, connectPresence, appendDraft, checkSubmission, questionSource, speakQuestion,
  } = props
  const companion = mode === 'companion'
  const [warn, toast] = useWarningToast()
  const { writes, writeState, writable, preferences, preferencesRef } = useCallWindowSettings(scope)
  const immersive = preferences.voiceCallImmersive
  const avatarMode = preferences.voiceCallAvatar
  const modelName = preferences.voiceCallModel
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
    return () => {
      unsubscribe()
      session.close()
      call.current = null
    }
  }, [companion, scope, sessions, sessionId, ready, audioFocus, automaticReading, playback, captions, observedTurns, stopAllPlayback, onSteer, connectPresence, appendDraft, checkSubmission, questionSource, speakQuestion, incoming, retry])
  useEffect(() => { call.current?.configure(preferences) }, [preferences])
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
  const draft = useCallDraft(call, compact || configuring || companion || hasCallError || !view.since)
  const dockBlocked = configuring || hasCallError || draft.editingDraft || split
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
    return () => {
      window.clearTimeout(timer)
      setSwitchingAvatar(false)
    }
  }, [avatarMode, configuring, compact, state])
  const wasWriteFailedRef = useRef(writeState.failed)
  useEffect(() => {
    const failedNow = writeState.failed
    const previous = wasWriteFailedRef.current
    wasWriteFailedRef.current = failedNow
    if (failedNow && !previous && !configuring) warn(t('settings.failed'))
  }, [writeState.failed, configuring, warn, t])
  function minimize() {
    autoCollapsedRef.current = false
    setOptions(false)
    setCollapsed(launch)
  }
  function transferDraft() {
    if (!draft.transferDraft()) {
      warn(t('call.toDraftFailed'))
      return
    }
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
          control={{ label: t(companion ? 'call.expandCompanion' : 'call.expand'), onClick: () => {
            autoCollapsedRef.current = false
            setCollapsed(null)
          } }} />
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
        call.current?.mute(true)
        setOptions(false)
        setCollapsed(launch)
        onOpenCallSettings()
      } : undefined} /> : <>
        <CallWindowStage t={t} state={state} avatarMode={avatarMode} modelName={modelName} captions={captions}
          randomExpressions={preferences.voiceCallRandomExpressions} readLevel={readCallLevel} switchingAvatar={switchingAvatar} />
        <CallWindowCaption t={t} call={call} view={view} draft={draft} caption={caption} label={label} companion={companion}
          showCaption={showCaption} hasCallError={hasCallError} immersiveSurface={immersiveSurface} />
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
            <Button variant="primary" size="sm" className="xmimo-call-retry-btn" data-xmimo-call-cue="open" onClick={() => {
              setOptions(false)
              restart(value => value + 1)
            }}>{t('action.retry')}</Button>
            : split ? <>
              <Button size="sm" className="xmimo-call-discard-btn" data-xmimo-call-cue="delete" onClick={() => {
                setOptions(false)
                call.current?.discard()
              }}>{t('call.discard')}</Button>
              <Button variant="primary" size="sm" className="xmimo-call-send-btn" data-xmimo-call-cue="send" disabled={!canSend || !view.transcript} onClick={() => {
                setOptions(false)
                call.current?.send(view.phase === 'queued')
              }}>{t(view.phase === 'queued' ? 'call.sendNow' : 'call.send')}</Button>
            </> : <CallHoldButton t={t} disabled={!view.since || view.muted || view.phase === 'sending'}
              onHold={() => {
                setOptions(false)
                call.current?.hold()
              }} />}
        </div>}
      </footer>}
      {!compact && docked && <Button type="button" variant="ghost" className="xmimo-call-dock-hit"
        aria-label={undockLabel} data-xmimo-call-cue="open" onClick={undock} />}
    </>}
  </aside>, document.body)}</>
}
