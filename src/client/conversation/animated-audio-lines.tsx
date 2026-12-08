import { useId, type ReactElement, type SVGAttributes } from 'react'
import type { ReadAloudWaveStyle } from '../../types/settings.js'
const BARS = [
  { x: 4, height: 8, delayMs: 0 }, { x: 8, height: 16, delayMs: 50 }, { x: 12, height: 18, delayMs: 200 }, { x: 16, height: 14, delayMs: 330 }, { x: 20, height: 8, delayMs: 440 },
] as const
const STAGGER_DELAYS = [0, 100, 240, 370, 180] as const
const DOTS = [0, 1, 2].flatMap(row => [0, 1, 2].map(column => ({ row, column, tone: row + column })))
const WAVE_PATH = 'M 2 12 C 4 12 4 8 6 8 C 8 8 8 16 10 16 C 12 16 12 8 14 8 C 16 8 16 16 18 16 C 20 16 20 12 22 12'
const FLOW_WAVE_PATH = 'M -6 8 C -4 8 -4 16 -2 16 C 0 16 0 8 2 8 C 4 8 4 16 6 16 C 8 16 8 8 10 8 C 12 8 12 16 14 16 C 16 16 16 8 18 8 C 20 8 20 16 22 16 C 24 16 24 8 26 8 C 28 8 28 16 30 16'
export function AnimatedAudioLines({ size = 16, variant = 'default', rainbow = false, animated = true, ...props }: SVGAttributes<SVGSVGElement> & { size?: number; variant?: ReadAloudWaveStyle; rainbow?: boolean; animated?: boolean }): ReactElement {
  const uid = useId().replaceAll(':', '')
  const gradientId = `xmimo-wave-rainbow-${uid}`
  const clipId = `xmimo-wave-clip-${uid}`
  return <svg {...props} data-wave-style={variant} data-wave-rainbow={rainbow || undefined} data-wave-paused={!animated || undefined} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    {variant === 'dots' ? DOTS.map(({ row, column, tone }) => <circle key={`${row}-${column}`} className="xmimo-tts-audio-dot" data-tone={tone}
      cx={6 + column * 6} cy={6.75 + row * 5.25} r="1.65" style={animated ? { animationDelay: `${-(column * 130 + row * 80)}ms` } : undefined} />)
      : variant === 'wave' ? <>
        {rainbow || animated ? <defs>
          {rainbow ? <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1="2" y1="0" x2="22" y2="0" spreadMethod="reflect">
            {[0, 1, 2, 3, 4].map(tone => <stop key={tone} className={`xmimo-tts-wave-color-${tone}`} offset={`${tone * 25}%`} />)}
          </linearGradient> : null}
          {animated ? <clipPath id={clipId}><rect x="2" y="4" width="20" height="16" /></clipPath> : null}
        </defs> : null}
        {animated
          ? <g clipPath={`url(#${clipId})`}><path className="xmimo-tts-audio-flow" d={FLOW_WAVE_PATH} style={rainbow ? { stroke: `url(#${gradientId})` } : undefined} /></g>
          : <path className="xmimo-tts-audio-flow" d={WAVE_PATH} style={rainbow ? { stroke: `url(#${gradientId})` } : undefined} />}
      </> : BARS.map(({ x, height, delayMs }, index) => <line key={x} className="xmimo-tts-audio-line" x1={x} x2={x} y1={12 - height / 2} y2={12 + height / 2} style={animated ? { animationDelay: `${variant === 'stagger' ? STAGGER_DELAYS[index] : delayMs}ms` } : undefined} />)}
  </svg>
}
