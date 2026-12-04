interface MusicPanelAudioFocus {
  begin(reason: string): void
  end(reason: string): void
}

interface MusicFocusLease {
  focus: MusicPanelAudioFocus
  reason: string
  renew: ReturnType<typeof setInterval> | null
  beginning: boolean
  ended: boolean
}

// The music panel expires abandoned requests after 60 seconds by default.
const RENEW_MS = 30_000
let focusSequence = 0n

function musicPanelAudioFocus(): MusicPanelAudioFocus | undefined {
  if (typeof window === 'undefined') return undefined
  const focus = (window as Window & { __dshMusicAudioFocus?: MusicPanelAudioFocus }).__dshMusicAudioFocus
  if (typeof focus?.begin === 'function' && typeof focus.end === 'function') return focus
}

/** One optional ducking request per active speech playback. */
export class MusicAudioFocus {
  private lease: MusicFocusLease | null = null

  acquire(): void {
    if (this.lease !== null) return
    let lease: MusicFocusLease | null = null
    try {
      const focus = musicPanelAudioFocus()
      if (focus === undefined) return
      const id = crypto.getRandomValues(new Uint32Array(4)).join('-')
      const reason = `dsh-xiaomi-tts:${id}:${++focusSequence}`
      const current: MusicFocusLease = { focus, reason, renew: null, beginning: false, ended: false }
      lease = current
      this.lease = current
      this.begin(current)
      if (this.lease !== current) return
      const renew = setInterval(() => {
        try {
          if (this.lease === current && !current.beginning && musicPanelAudioFocus() === focus) this.begin(current)
        } catch { /* Music ducking is optional. */ }
      }, RENEW_MS)
      if (this.lease === current) current.renew = renew
      else clearInterval(renew)
    } catch {
      if (lease !== null) {
        if (this.lease === lease) this.lease = null
        this.end(lease)
      }
    }
  }

  release(): void {
    const lease = this.lease
    if (lease === null) return
    this.lease = null
    if (lease.renew !== null) clearInterval(lease.renew)
    if (!lease.beginning) this.end(lease)
  }

  private begin(lease: MusicFocusLease): void {
    lease.beginning = true
    try { lease.focus.begin(lease.reason) } finally {
      lease.beginning = false
      if (this.lease !== lease) this.end(lease)
    }
  }

  private end(lease: MusicFocusLease): void {
    if (lease.ended) return
    lease.ended = true
    try { lease.focus.end(lease.reason) } catch { /* The music panel also expires requests. */ }
  }
}
