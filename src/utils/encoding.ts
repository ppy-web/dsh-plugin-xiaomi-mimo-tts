/** Return the exact decoded size of canonical padded Base64, or null when invalid. */
export function strictBase64DecodedLength(value: string): number | null {
  if (value.length === 0 || value.length % 4 !== 0) return null
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/][AQgw]==|[A-Za-z0-9+/]{2}[AEIMQUYcgkosw048]=)?$/u.test(value)) return null
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  return (value.length / 4) * 3 - padding
}

export { parseSseRecords } from './sse-records.js'

/** Resolve an optional settings snapshot into normalized values. */
export function normalizeVoiceRate(value: number): number {
  return Number.isFinite(value) ? Math.round(Math.max(0.5, Math.min(2, value)) * 10) / 10 : 1
}
