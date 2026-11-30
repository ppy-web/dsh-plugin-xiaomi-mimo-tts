import type { ReactElement } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { availableTtsProviders, TTS_PROVIDER_LOGO_ASSET_ROUTES } from '../shared.js'
import type { TtsProvider } from '../shared.js'
import type { Translate } from '../localization.js'
import { hostRoute } from '../host-route.js'
import { useEngineState } from '../use-engine-state.js'
import { externalEngine } from '../engine-state.js'
import { useHoloHover } from './use-holo-hover.js'

const PROVIDER_NAMES: Record<TtsProvider, string> = {
  xiaomi: 'Xiaomi-MiMo',
  doubao: 'Doubao-Seed',
  fish: 'Fish Audio',
  breeze: 'Breeze Blue',
}

const SHORT_PROVIDER_NAMES: Record<TtsProvider, string> = {
  xiaomi: 'Xiaomi',
  doubao: 'Doubao',
  fish: 'Fish',
  breeze: 'Breeze',
}

function revealProvider(viewport: HTMLElement | null, input: HTMLInputElement, behavior: ScrollBehavior): void {
  const option = input.closest('label')
  if (!viewport || !option) return
  const viewportRect = viewport.getBoundingClientRect()
  const optionRect = option.getBoundingClientRect()
  const offset = (optionRect.left + optionRect.right - viewportRect.left - viewportRect.right) / 2
  const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  viewport.scrollBy({ left: offset, behavior: reducedMotion ? 'instant' : behavior })
}

interface VoiceReadingProviderProps {
  value: TtsProvider
  doubaoEnabled: boolean
  fishEnabled?: boolean
  breezeEnabled: boolean
  disabled: boolean
  t: Translate
  onChange: (provider: TtsProvider) => void
}

export function VoiceReadingProvider({ value, doubaoEnabled, fishEnabled = true, breezeEnabled, disabled, t, onChange }: VoiceReadingProviderProps): ReactElement | null {
  const engineView = useEngineState()
  const external = externalEngine()
  const name = useId()
  const noticeId = useId()
  const providers = availableTtsProviders(doubaoEnabled, fishEnabled, breezeEnabled)
  const hoverRef = useHoloHover(external !== null && providers.length > 1, { selector: '.xmimo-voice-reading-provider-surface', allowDisabled: true, mouseOnly: true, tilt: 3 })
  const scrollRef = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState({ left: false, right: false })
  useEffect(() => {
    const input = scrollRef.current?.querySelector<HTMLInputElement>('input:checked')
    if (input) revealProvider(scrollRef.current, input, 'instant')
  }, [value, doubaoEnabled, fishEnabled, breezeEnabled])
  useEffect(() => {
    const viewport = scrollRef.current
    if (!viewport) return
    const updateOverflow = (): void => {
      const bounds = viewport.getBoundingClientRect()
      const left = bounds.left + viewport.clientLeft
      const right = left + viewport.clientWidth
      const options = Array.from(viewport.children, option => option.getBoundingClientRect())
      const next = {
        left: options.some(option => option.left < left - 1),
        right: options.some(option => option.right > right + 1),
      }
      setOverflow(current => current.left === next.left && current.right === next.right ? current : next)
    }
    updateOverflow()
    viewport.addEventListener('scroll', updateOverflow, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateOverflow)
    observer?.observe(viewport)
    window.addEventListener('resize', updateOverflow)
    return () => {
      viewport.removeEventListener('scroll', updateOverflow)
      observer?.disconnect()
      window.removeEventListener('resize', updateOverflow)
    }
  }, [doubaoEnabled, fishEnabled, breezeEnabled])

  if (providers.length === 1) {
    const externalState = engineView.status !== 'ready' ? 'settings.externalDisconnected'
      : external?.ready ? 'settings.externalManaged' : 'settings.externalNotReady'
    const tone = external ? engineView.status !== 'ready' ? 'danger' : external.ready ? 'success' : 'pending' : 'neutral'
    return <div className="xmimo-voice-reading-provider-status">
      <small className="xmimo-tts-status-badge" data-tone={tone} role="status">
        <span className="xmimo-tts-status-dot" aria-hidden="true" />
        <span>{external ? `${external.name} · ${t(externalState)}` : t('settings.providerXiaomi')}</span>
      </small>
    </div>
  }

  return <fieldset className="xmimo-voice-reading-provider" data-external={external ? '' : undefined}
    aria-describedby={external ? noticeId : undefined} disabled={disabled || external !== null}>
    <legend className="xmimo-voice-reading-row-title">{external?.name ?? t('settings.provider')}</legend>
    <div ref={hoverRef} className="xmimo-voice-reading-provider-wrap">
      <div className="xmimo-voice-reading-provider-surface">
        <div ref={scrollRef} className={providers.length >= 3 ? 'xmimo-voice-reading-provider-options xmimo-voice-reading-provider-options-many' : 'xmimo-voice-reading-provider-options'}
          data-overflow-left={overflow.left ? 'true' : undefined} data-overflow-right={overflow.right ? 'true' : undefined}>
          {providers.map(provider => <label key={provider} className="xmimo-voice-reading-provider-option">
            <input type="radio" name={name} value={provider} checked={value === provider}
              onFocus={event => revealProvider(scrollRef.current, event.currentTarget, 'smooth')}
              onChange={event => { revealProvider(scrollRef.current, event.currentTarget, 'smooth'); onChange(provider) }} />
            <span className="xmimo-voice-reading-provider-face">
              <img src={hostRoute(TTS_PROVIDER_LOGO_ASSET_ROUTES[provider])} width={32} height={32} alt="" />
              <span>{providers.length >= 3 ? SHORT_PROVIDER_NAMES[provider] : PROVIDER_NAMES[provider]}</span>
            </span>
          </label>)}
        </div>
        {external ? <div id={noticeId} className="xmimo-voice-reading-takeover-notice"><span>{t('settings.externalTakeover')}</span></div> : null}
      </div>
    </div>
  </fieldset>
}
