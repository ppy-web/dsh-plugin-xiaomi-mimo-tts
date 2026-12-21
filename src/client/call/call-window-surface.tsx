import { lazy, Suspense, useEffect, useRef } from 'react'
import { Button, IconStopFillRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuArrowLeft, LuPencil, LuFocus, LuMessageSquareOff, LuMessageSquareText, LuMic, LuMicOff, LuMinimize2, LuMoon, LuPhone, LuSmile, LuX } from 'react-icons/lu'
import { LuAudioLines, LuSettings } from '../icons.js'
import type { CallAvatarMode } from '../../types/voice-call.js'
import type { OrbState } from '../conversation/voiceorbs/lib/orb-state.js'
import { observeActivity } from '../conversation/voiceorbs/lib/use-in-view.js'
import { prefersReducedMotion, subscribeReducedMotion } from '../conversation/voiceorbs/lib/use-reduced-motion.js'
import type { Translate } from '../localization.js'
import type { ReadingCaptions } from '../playback/reading-captions.js'
import { CallLoadingStage } from './call-loading-stage.js'
import { CallStage } from './call-stage.js'

export const CallLive2dStage = lazy(() => import('./call-live2d-stage.js').then(module => ({ default: module.CallLive2dStage })))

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

interface HeaderControls {
  companion: boolean
  configuring: boolean
  hasCallError: boolean
  writable: boolean
  ready: boolean
  canStartCall: boolean
  showStopSpeech: boolean
  minimize(): void
  toggleImmersive(): void
  toggleOptions(): void
  toggleCompanion: (() => void) | undefined
  stopSpeech(): void
}

// The settings preview renders the same surface, without session controls or audio input.
export function CallWindowHeader({ t, state, label, immersive, immersiveIdle, readLevel, controls, previewCompanion = false, callsEnabled = true }: {
  t: Translate; state: OrbState; label: string; immersive: boolean; immersiveIdle: boolean
  readLevel: () => number; controls?: HeaderControls; previewCompanion?: boolean; callsEnabled?: boolean
}) {
  const { companion = previewCompanion, configuring = false, hasCallError = false, writable = true, ready = true,
    canStartCall = true, showStopSpeech = false } = controls ?? {}
  const showCompanionToggle = !configuring && callsEnabled && (!controls || !!controls.toggleCompanion)
  const islandActive = state !== 'idle' && state !== 'disabled'
  const immersiveActionLabel = t(immersive ? 'call.exitImmersive' : 'call.enterImmersive')
  const optionsTitle = t(companion ? 'call.companionOptions' : 'call.options')
  const optionsToggleLabel = configuring ? t(companion ? 'call.backCompanion' : 'call.back') : optionsTitle
  const companionToggleHint = t(companion ? 'call.switchToVoiceCall' : 'call.switchToCompanion')
  const stopSpeechLabel = t('call.stopSpeech')
  return <header className="xmimo-call-header">
    <div className="xmimo-call-header-slot xmimo-call-header-left">
      <div className="xmimo-call-header-group">
        <Tooltip side="top" label={t('call.collapse')} portal>
          <Button size="sm" className="xmimo-call-top-btn" data-xmimo-call-cue="close" aria-label={t('call.collapse')} disabled={hasCallError} onClick={controls?.minimize}>
            <LuMinimize2 size={13} aria-hidden="true" />
          </Button>
        </Tooltip>
        {!hasCallError && !configuring && <Tooltip side="top" label={immersiveActionLabel} portal>
          <Button size="sm" className="xmimo-call-top-btn xmimo-call-toggle-btn" disabled={!writable}
            aria-label={immersiveActionLabel} aria-pressed={immersive} data-active={immersive}
            data-xmimo-call-cue={immersive ? 'toggle-off' : 'toggle-on'}
            onClick={controls?.toggleImmersive}>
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
              <CallStatusWave state={state} visible={!immersiveIdle} readLevel={readLevel} />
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
            onClick={showStopSpeech ? controls?.stopSpeech : controls?.toggleCompanion}>
            {showStopSpeech ? <IconStopFillRegular /> : <LuSmile size={13} aria-hidden="true" />}
          </Button>
        </Tooltip>}
        {!hasCallError && <Tooltip side="top" label={optionsToggleLabel} portal>
          <Button size="sm" className="xmimo-call-top-btn" disabled={!ready} aria-label={optionsToggleLabel} aria-expanded={configuring} data-xmimo-call-cue={configuring ? 'close' : 'open'}
            onClick={controls?.toggleOptions}>
            {configuring ? <LuArrowLeft size={13} aria-hidden="true" /> : <LuSettings size={13} aria-hidden="true" />}
          </Button>
        </Tooltip>}
      </div>}
    </div>
  </header>
}

export function CallWindowStage({ t, state, avatarMode, modelName, randomExpressions, captions, readLevel, switchingAvatar = false }: {
  t: Translate; state: OrbState; avatarMode: CallAvatarMode; modelName: string; randomExpressions: boolean; captions: ReadingCaptions
  readLevel?: () => number; switchingAvatar?: boolean
}) {
  return avatarMode === 'whale'
    ? (state === 'connecting' || switchingAvatar
      ? <CallLoadingStage avatarMode="whale" />
      : <CallStage state={state} captions={captions} readLevel={readLevel} />)
    : <Suspense fallback={<CallLoadingStage avatarMode={avatarMode} />}>
        <CallLive2dStage key={modelName} t={t} mode={avatarMode} modelName={modelName} state={state} captions={captions} readLevel={readLevel}
          randomExpressions={randomExpressions} switching={state === 'connecting' || switchingAvatar} />
      </Suspense>
}

interface CallActions {
  companion: boolean
  hasCallError: boolean
  micDisabled: boolean
  micActionLabel: string
  muted: boolean
  resting: boolean
  canTransferDraft: boolean
  showCaption: boolean
  connect: (() => void) | undefined
  cycleMicrophone(): void
  end(): void
  captionAction(): void
}

export function CallWindowActions({ t, controls, previewCompanion = false, callsEnabled = true }: {
  t: Translate; controls?: CallActions; previewCompanion?: boolean; callsEnabled?: boolean
}) {
  const { companion = previewCompanion, hasCallError = false, micDisabled = false, micActionLabel = t('call.mute'),
    muted = false, resting = false, canTransferDraft = false, showCaption = true } = controls ?? {}
  const captionActionLabel = t(canTransferDraft ? 'call.toDraft' : showCaption ? 'call.hideCaptions' : 'call.showCaptions')
  return <div className="xmimo-call-actions">
    {companion ? callsEnabled && <Tooltip side="top" label={t('call.start')} portal>
      <Button className="xmimo-call-circle xmimo-call-connect" disabled={!controls?.connect} aria-label={t('call.start')}
      data-xmimo-call-cue="open" onClick={controls?.connect}>
        <LuPhone size={16} aria-hidden="true" />
      </Button>
    </Tooltip> : <Tooltip side="top" label={micActionLabel} portal>
      <Button className="xmimo-call-circle xmimo-call-mic" disabled={micDisabled || hasCallError} aria-label={micActionLabel}
        data-xmimo-call-cue={resting ? 'toggle-on' : 'toggle-off'} aria-pressed={muted} data-active={!muted} data-resting={resting}
        onClick={controls?.cycleMicrophone}>
        {resting ? <LuMoon size={17} aria-hidden="true" /> : muted ? <LuMicOff size={17} aria-hidden="true" /> : <LuMic size={17} aria-hidden="true" />}
      </Button>
    </Tooltip>}
    <Tooltip side="top" label={t(companion ? 'call.closeCompanion' : 'call.end')} portal>
      <Button className={`xmimo-call-circle ${companion ? 'xmimo-call-close' : 'xmimo-call-hangup'}`} aria-label={t(companion ? 'call.closeCompanion' : 'call.end')} data-xmimo-call-cue="close" onClick={controls?.end}>
        {companion ? <LuX size={18} aria-hidden="true" /> : <LuPhone size={17} fill="currentColor" aria-hidden="true" />}
      </Button>
    </Tooltip>
    <Tooltip side="top" label={captionActionLabel} portal>
      <Button className="xmimo-call-circle xmimo-call-captions-toggle" disabled={hasCallError} aria-label={captionActionLabel}
        data-xmimo-call-cue={canTransferDraft ? 'open' : showCaption ? 'toggle-off' : 'toggle-on'} aria-pressed={canTransferDraft ? undefined : showCaption} data-active={canTransferDraft || showCaption}
        onClick={controls?.captionAction}>
        {canTransferDraft ? <LuPencil size={16} aria-hidden="true" />
          : showCaption ? <LuMessageSquareText size={16} aria-hidden="true" /> : <LuMessageSquareOff size={16} aria-hidden="true" />}
      </Button>
    </Tooltip>
  </div>
}

export function CallHoldButton({ t, disabled, onHold }: { t: Translate; disabled?: boolean; onHold?: () => void }) {
  return <Button size="sm" className="xmimo-call-hold-btn" data-xmimo-call-cue="open" disabled={disabled}
    icon={<LuAudioLines size={13} aria-hidden="true" />} onClick={onHold}>{t('call.hold')}</Button>
}
