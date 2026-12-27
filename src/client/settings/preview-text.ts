const STORAGE_KEY = 'dsh-xiaomi-mimo-tts:preview-text'
export const PREVIEW_TEXT_LIMIT = 100

export function readPreviewText(): string | null {
  try {
    const text = window.localStorage.getItem(STORAGE_KEY)
    return text?.trim() && text.length <= PREVIEW_TEXT_LIMIT ? text : null
  } catch { return null }
}

export function writePreviewText(text: string): void {
  try {
    if (text.trim()) window.localStorage.setItem(STORAGE_KEY, text)
    else window.localStorage.removeItem(STORAGE_KEY)
  } catch { /* Keep the editor usable when storage is unavailable. */ }
}
