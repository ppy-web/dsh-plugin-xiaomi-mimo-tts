import type { Announcement, AnnouncementCollector } from './types.js'
export interface QuestionTitle { id: string; text: string; visible: boolean }
export class QuestionTitleTracker {
  private readonly seen = new Set<string>(); private baseline = true; private current: { id: string; controller: AbortController } | null = null
  constructor(private readonly emit: (event: Announcement) => void) {}
  cancel(): void { this.current?.controller.abort(); this.current = null }
  reset(): void { this.cancel(); this.baseline = true }
  update(titles: readonly QuestionTitle[]): void {
    const title = titles.find(title => title.visible); if (this.current?.id !== title?.id) this.cancel()
    if (this.baseline) { for (const item of titles) this.seen.add(item.id); this.baseline = false; return } if (!title || this.seen.has(title.id)) return; this.seen.add(title.id)
    this.current = { id: title.id, controller: new AbortController() }; this.emit({ source: 'question-titles', id: title.id, text: title.text, signal: this.current.controller.signal })
  }
}
export function questionTitles(document: Document, session: string): QuestionTitle[] {
  const out: QuestionTitle[] = []
  for (const frame of Array.from(document.querySelectorAll<HTMLElement>('[data-question-key]'))) {
    const key = frame.dataset.questionKey; const owner = frame.closest('[data-session-id]')?.getAttribute('data-session-id'); if (!key || (owner && owner !== session)) continue
    for (const section of Array.from(frame.querySelectorAll<HTMLElement>('section[aria-labelledby]'))) {
      const title = (section.getAttribute('aria-labelledby') ?? '').split(/\s+/).map(id => document.getElementById(id))
        .find(element => element?.tagName === 'H2' && section.contains(element))
      const text = title?.textContent?.trim(); if (!title || !text) continue; const collapsed = section.querySelector<HTMLButtonElement>('header button[aria-expanded="false"]')
      const submitting = section.querySelector<HTMLButtonElement>('header button[aria-expanded]')?.disabled
      const visible = !collapsed && !submitting && !section.closest('[hidden], [inert], [aria-hidden="true"]') && section.getClientRects().length > 0 && document.defaultView?.getComputedStyle(section).visibility !== 'hidden'
      out.push({ id: JSON.stringify([session, key, title.id]), text, visible })
    }
  }
  return out
}
export class QuestionTitleCollector implements AnnouncementCollector {
  readonly id = 'question-titles' as const; private session: string | null = null; private refresh: (() => void) | null = null; private reset: (() => void) | null = null
  constructor(private readonly document: Document = window.document) {}
  activateSession(session: string): () => void {
    this.session = session; this.reset?.(); queueMicrotask(() => this.refresh?.()); return () => { if (this.session !== session) return; this.session = null; this.reset?.() }
  }
  async start({ signal, emit }: { signal: AbortSignal; emit: (event: Announcement) => void }): Promise<void> {
    if (signal.aborted) return; const tracker = new QuestionTitleTracker(emit); const watchedFrames = new Set<HTMLElement>(); const frameObserver = new MutationObserver(() => scheduleScan())
    const syncFrameObservers = (): boolean => {
      const frames = this.document.querySelectorAll<HTMLElement>('[data-question-key]')
      if (frames.length === 0) { if (watchedFrames.size > 0) { frameObserver.disconnect(); watchedFrames.clear() } return false } let changed = frames.length !== watchedFrames.size
      if (!changed) { for (let i = 0; i < frames.length; i += 1) { if (!watchedFrames.has(frames[i]!)) { changed = true; break } } }
      if (changed) {
        frameObserver.disconnect(); watchedFrames.clear()
        for (let i = 0; i < frames.length; i += 1) {
          const frame = frames[i]!; watchedFrames.add(frame)
          frameObserver.observe(frame, {
            subtree: true, childList: true, characterData: true, attributes: true,
            attributeFilter: ['aria-labelledby', 'aria-hidden', 'aria-expanded', 'hidden', 'inert', 'disabled', 'style', 'class'],
          })
        }
      }
      return true
    }
    let scheduled = false
    const scan = () => {
      scheduled = false; if (signal.aborted || this.session === null) { tracker.cancel(); return } if (!syncFrameObservers()) { tracker.update([]); return }
      tracker.update(questionTitles(this.document, this.session))
    }
    const scheduleScan = () => {
      if (scheduled || signal.aborted) return; scheduled = true; if (typeof requestAnimationFrame === 'function') requestAnimationFrame(scan); else queueMicrotask(scan)
    }
    const reset = () => tracker.reset(); this.refresh = scan; this.reset = reset
    const observer = new MutationObserver(records => {
      for (let i = 0; i < records.length; i += 1) {
        const record = records[i]!; if (record.type === 'attributes') { scheduleScan(); return } if (watchedFrames.size > 0 && record.removedNodes.length > 0) { scheduleScan(); return }
        const added = record.addedNodes
        for (let j = 0; j < added.length; j += 1) {
          const node = added[j]!; if (node.nodeType !== 1) continue; const el = node as Element
          if (el.hasAttribute('data-question-key') || (el.childElementCount > 0 && el.querySelector('[data-question-key]') !== null)) { scheduleScan(); return }
        }
      }
    })
    observer.observe(this.document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-question-key', 'data-session-id'] }); scan()
    await new Promise<void>(resolve => {
      const cleanup = () => {
        observer.disconnect(); frameObserver.disconnect(); watchedFrames.clear(); tracker.cancel(); if (this.refresh === scan) { this.refresh = null; this.reset = null }
        signal.removeEventListener('abort', cleanup); resolve()
      }
      signal.addEventListener('abort', cleanup, { once: true }); if (signal.aborted) cleanup()
    })
  }
}
