const STORAGE_KEY = 'dsh-xiaomi-mimo-tts:preview-text'
export const PREVIEW_TEXT_LIMIT = 100
const SAVE_DELAY_MS = 600

export function readPreviewText(): string | null {
  try {
    const text = window.localStorage.getItem(STORAGE_KEY)
    return text?.trim() && text.length <= PREVIEW_TEXT_LIMIT ? text : null
  } catch { return null }
}

export function writePreviewText(text: string): boolean {
  try {
    if (text.trim()) window.localStorage.setItem(STORAGE_KEY, text)
    else window.localStorage.removeItem(STORAGE_KEY)
    return true
  } catch { return false }
}

// Keep a live draft per workbench. Only the editor needs every character.
export function createPreviewTextDraft() {
  const listeners = new Set<() => void>()
  let saved = readPreviewText()
  let text = saved
  let committed = saved
  let composing = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const notify = () => { for (const listener of listeners) listener() }
  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    const value = committed?.trim() ? committed : null
    if (value !== saved && writePreviewText(value ?? '')) saved = value
  }
  const schedule = () => {
    clearTimeout(timer)
    if (composing) return
    committed = text
    timer = setTimeout(flush, SAVE_DELAY_MS)
  }
  return {
    getSnapshot: () => text,
    // null selects the translated greeting, whereas an empty edit disables playback.
    hasText: () => text === null || !!text.trim(),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    change(next: string) {
      if (next === text) return
      text = next
      schedule()
      notify()
    },
    setComposing(active: boolean) {
      if (composing === active) return
      composing = active
      schedule()
    },
    flush,
    endEditing() {
      // Unmounting may interrupt an IME without a final compositionend event.
      if (composing) {
        composing = false
        text = committed
        notify()
      }
      flush()
    },
  }
}
export type PreviewTextDraft = ReturnType<typeof createPreviewTextDraft>
