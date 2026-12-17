// Chrome encodes each hexadecimal digit as a lowercase letter from a to p.
const EXTENSION_ID = /\b[a-p]{32}\b/gu
const EXTENSION_NOTE = /[（(][ \t]*(?:(?:(?:Chrome[ \t]*)?(?:扩展(?:程序)?|extension)[ \t]*)?ID[ \t]*[:：][ \t]*)?(\\?`?)([a-p]{32})\1[ \t]*[）)]/giu

export function removeExtensionNotes(markdown: string): string {
  return markdown.replace(EXTENSION_NOTE, (note, _quote, id: string) => id === id.toLowerCase() ? ' ' : note)
}

export function removeExtensionIds(text: string): string {
  return text.replace(EXTENSION_ID, ' ')
}
