import { useEffect, useId, useRef, useState } from 'react'
import { historyTime } from '../history/history-list.js'
import { cachedWavePath, emptyWavePath, loadWavePath, type WaveformSource } from '../history/recording-waveform.js'

const visibility = new WeakMap<Element, (visible: boolean) => void>()
let observer: IntersectionObserver | undefined

function useWavePath(source: WaveformSource | undefined) {
  const ref = useRef<HTMLSpanElement>(null)
  const [loaded, setLoaded] = useState<{ source: WaveformSource; path: string }>()
  const path = source && (loaded?.source === source ? loaded.path : cachedWavePath(source))
  useEffect(() => {
    const element = ref.current
    if (!element || !source || path) return
    observer ??= new IntersectionObserver(entries => {
      for (const entry of entries) visibility.get(entry.target)?.(entry.isIntersecting && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0)
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    let controller: AbortController | undefined
    const cancel = () => {
      clearTimeout(timer)
      controller?.abort()
    }
    visibility.set(element, visible => {
      cancel()
      if (!visible) return
      // Skip rows that only pass through the viewport during a fast scroll.
      timer = setTimeout(() => {
        controller = new AbortController()
        const { signal } = controller
        void loadWavePath(source, signal).then(next => {
          if (!signal.aborted) setLoaded({ source, path: next })
        }).catch(() => { /* Keep the seek control usable if audio cannot be analysed. */ })
      }, 80)
    })
    observer.observe(element)
    return () => {
      cancel()
      visibility.delete(element)
      observer?.unobserve(element)
    }
  }, [source, path])
  return { ref, path: path || emptyWavePath }
}

interface RecordingWaveProps {
  source: WaveformSource | undefined
  elapsed: number
  duration: number
  label: string
  disabled: boolean
  playing: boolean
  onPlayAt(position: number): void
}

export function RecordingWave({ source, elapsed, duration, label, disabled, playing, onPlayAt }: RecordingWaveProps) {
  const id = useId()
  const { ref, path } = useWavePath(disabled ? undefined : source)
  const position = duration > 0 ? Math.min(1, elapsed / duration) : 0
  return <span ref={ref} className="xmimo-record-wave">
    <svg viewBox="0 0 192 32" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id={id}>
        <stop offset={position} stopColor="var(--work-link)" />
        <stop offset={position} stopColor="var(--work-faint)" stopOpacity=".62" />
      </linearGradient></defs>
      <path d={path} stroke={`url(#${id})`} strokeWidth="1.6" strokeLinecap="round" />
    </svg>
    <input type="range" min={0} max={100} step="any" value={position * 100} disabled={disabled}
      aria-label={label} aria-valuetext={duration > 0 ? historyTime(elapsed) + ' / ' + historyTime(duration) : undefined}
      onChange={event => onPlayAt(event.currentTarget.valueAsNumber / 100)}
      // Clicking the current position (including the start) does not fire a change.
      onClick={() => { if (!playing) onPlayAt(position) }} />
  </span>
}
