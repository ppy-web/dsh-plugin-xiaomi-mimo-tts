import { useId } from 'react'

// A decorative meter, filled from the real playback clock without downloading or decoding idle clips.
const wave = Array.from({ length: 64 }, (_, i) => {
  const height = 2 + Math.round(Math.abs(Math.sin(i * .19) * Math.cos(i * .073) * 9 + Math.sin(i * 1.6) * 3))
  return `M${i * 3 + 1} ${16 - height}v${height * 2}`
}).join('')

export function RecordingWave({ elapsed, duration }: { elapsed: number; duration: number }) {
  const id = useId()
  const position = duration > 0 ? Math.min(1, elapsed / duration) : 0
  return <svg className="xmimo-record-wave" viewBox="0 0 192 32" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id={id}>
      <stop offset={position} stopColor="var(--work-link)" />
      <stop offset={position} stopColor="var(--work-faint)" stopOpacity=".62" />
    </linearGradient></defs>
    <path d={wave} stroke={`url(#${id})`} strokeWidth="1.6" strokeLinecap="round" />
  </svg>
}
