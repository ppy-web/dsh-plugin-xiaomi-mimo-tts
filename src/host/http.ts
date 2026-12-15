import type { IncomingMessage, ServerResponse } from 'node:http'
import { TTS_DESKTOP_WRITE_HEADER } from '../constants.js'
export function json(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(body))
}
export function methodAllowed(req: IncomingMessage, res: ServerResponse, allowed: readonly string[]): boolean {
  if (allowed.includes(req.method ?? '')) return true; res.setHeader('allow', allowed.join(', ')); json(res, 405, { error: 'method-not-allowed' }); return false
}
const MAX_REQUEST_BODY_BYTES = 128 * 1024
export async function readJsonBody(req: IncomingMessage, limit: number = MAX_REQUEST_BODY_BYTES): Promise<unknown> {
  const bytes = await readLimitedBinary(req, limit)
  if (bytes.length === 0) return {}
  return JSON.parse(bytes.toString('utf8'))
}
export async function readLimitedBinary(req: IncomingMessage, limit: number): Promise<Buffer> {
  if (!Number.isSafeInteger(limit) || limit < 0) { req.resume(); throw new Error('request-body-too-large') }
  const declared = req.headers?.['content-length']
  if (typeof declared === 'string' && /^\d+$/u.test(declared) && Number(declared) > limit) { req.resume(); throw new Error('request-body-too-large') }
  const chunks: Buffer[] = []; let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); size += bytes.byteLength
    if (size > limit) { req.resume(); throw new Error('request-body-too-large') }
    chunks.push(bytes)
  }
  return chunks.length === 0 ? Buffer.alloc(0) : Buffer.concat(chunks, size)
}
export function safeRequestBodyIterable(req: IncomingMessage): AsyncIterable<Buffer> {
  return {
    async *[Symbol.asyncIterator]() {
      let finished = false
      const iterator = req.iterator({ destroyOnReturn: false })
      try {
        for await (const chunk of iterator) {
          yield Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        }
        finished = true
      } finally {
        if (!finished) req.resume()
      }
    },
  }
}
export function normalizeBaseURL(value: string): string { let end = value.length; while (end > 0 && value[end - 1] === '/') end -= 1; return value.slice(0, end) }
export function sameOriginRequest(req: IncomingMessage, write = false): boolean {
  const headers = req.headers ?? {}; const origin = headers.origin
  let allowed = origin === undefined && (!write || (headers['sec-fetch-site'] === undefined && headers[TTS_DESKTOP_WRITE_HEADER] === '1'))
  if (origin !== undefined) { try { const url = new URL(origin); allowed = ['http:', 'https:'].includes(url.protocol) && url.host === headers.host } catch { allowed = false } }
  return allowed && !['cross-site', 'same-site'].includes(String(headers['sec-fetch-site']))
}
export function isJsonContentType(req: IncomingMessage): boolean {
  const value = req.headers?.['content-type']; return typeof value === 'string' && value.split(';')[0]!.trim().toLowerCase() === 'application/json'
}
type LimitedBodyResponse = {
  body: ReadableStream<Uint8Array> | { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(reason?: unknown): Promise<unknown>; releaseLock(): void } } | null
  arrayBuffer(): Promise<ArrayBuffer>; text(): Promise<string>
}
export function cancelResponseBody(body: { cancel(reason?: unknown): Promise<unknown> }): void {
  try { void body.cancel().catch(() => {}) } catch { /* Ignore synchronous cancellation failures too. */ }
}
function cancelReadableBody(body: LimitedBodyResponse['body']): void {
  if (!body) return; if ('cancel' in body && typeof body.cancel === 'function') { cancelResponseBody(body); return }
  try { const reader = body.getReader(); try { cancelResponseBody(reader) } finally { reader.releaseLock() } } catch { /* Preserve the caller error if acquiring or releasing the reader fails. */ }
}
function assertResponseLimit(limit: number, body: LimitedBodyResponse['body'], createLimitError: () => Error): void {
  if (Number.isSafeInteger(limit) && limit >= 0) return; cancelReadableBody(body); throw createLimitError()
}
export function enforceContentLengthLimit(response: { headers: { get(name: string): string | null }; body: LimitedBodyResponse['body'] }, limit: number, createLimitError: () => Error): void {
  assertResponseLimit(limit, response.body, createLimitError); const declared = response.headers.get('content-length')
  if (declared !== null && /^\d+$/u.test(declared) && Number(declared) > limit) { cancelReadableBody(response.body); throw createLimitError() }
}
export async function readLimitedResponseBytes(
  response: LimitedBodyResponse,
  limit: number,
  createLimitError: () => Error = () => new Error('response-too-large'),
  options: { cancelOnFinish?: boolean; rejectMissingChunk?: boolean } = {},
): Promise<Buffer> {
  assertResponseLimit(limit, response.body, createLimitError)
  if (!response.body) { const bytes = Buffer.from(await response.arrayBuffer()); if (bytes.length > limit) throw createLimitError(); return bytes } const reader = response.body.getReader()
  const chunks: Buffer[] = []; let total = 0; let canceled = false; let completed = false
  try {
    for (;;) {
      const next = await reader.read(); if (next.done) { completed = true; break }
      if (!next.value) { if (options.rejectMissingChunk) throw new TypeError('missing-response-chunk'); continue } const chunk = Buffer.from(next.value); total += chunk.length
      if (total > limit) { cancelResponseBody(reader); canceled = true; throw createLimitError() } chunks.push(chunk)
    }
    return Buffer.concat(chunks, total)
  } finally { if ((!completed || options.cancelOnFinish) && !canceled) cancelResponseBody(reader); reader.releaseLock() }
}
export async function readLimitedResponseText(response: LimitedBodyResponse, limit: number): Promise<string> {
  assertResponseLimit(limit, response.body, () => new RangeError('invalid-response-limit'))
  if (!response.body) { const text = await response.text(); return Buffer.byteLength(text) > limit ? new TextDecoder().decode(Buffer.from(text).subarray(0, limit)) : text }
  const reader = response.body.getReader(); const chunks: Buffer[] = []; let total = 0
  try {
    for (;;) {
      const next = await reader.read(); if (next.done) break; if (!next.value) continue; const chunk = Buffer.from(next.value); const remaining = limit - total
      if (chunk.length > remaining) { if (remaining > 0) chunks.push(chunk.subarray(0, remaining)); cancelResponseBody(reader); break } chunks.push(chunk); total += chunk.length
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(chunks))
  } finally { reader.releaseLock() }
}
