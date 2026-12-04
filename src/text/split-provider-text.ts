/** Preserve input order, omit whitespace-only chunks, and prefer a nearby sentence or word boundary. */
export function splitProviderText(text: string, maximum: number): string[] {
  if (text.length <= maximum) return text.trim() ? [text] : []
  const parts: string[] = []
  let remaining = text
  while (remaining) {
    let length = 0
    let sentence = 0
    let word = 0
    let previous = ''
    for (const char of remaining) {
      if (length + char.length > maximum) break
      const next = remaining[length + char.length] ?? ''
      const boundary = /[。！？!?；;\n]/u.test(char) || (char === '.' && !(/\d/u.test(previous) && /\d/u.test(next)))
      length += char.length
      if (boundary) sentence = length
      else if (/\s/u.test(char)) word = length
      previous = char
    }
    if (!length) throw new Error('text-too-long')
    const end = length === remaining.length ? length : sentence >= length / 2 ? sentence : word >= length / 2 ? word : length
    const part = remaining.slice(0, end)
    if (part.trim()) parts.push(part)
    remaining = remaining.slice(end)
  }
  return parts
}
