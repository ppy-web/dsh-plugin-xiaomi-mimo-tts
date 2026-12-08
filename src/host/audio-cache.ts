import { createHash } from 'node:crypto'
import type { SpeechAudio } from '../host-api.js'
export interface AudioCacheOptions { maxBytes?: number; maxEntries?: number; maxEntryBytes?: number; ttlMs?: number }
interface CacheEntry { audio: SpeechAudio; bytes: number; expiresAt: number }
const DEFAULT_MAX_BYTES = 64 * 1024 * 1024
const DEFAULT_MAX_ENTRIES = 256
const DEFAULT_MAX_ENTRY_BYTES = 8 * 1024 * 1024
const DEFAULT_TTL_MS = 15 * 60 * 1000
export function buildAudioCacheKey(parts: Record<string, string | number | boolean | undefined>): string { return createHash('sha256').update(JSON.stringify(parts)).digest('hex') }
export function credentialFingerprint(secret: string | undefined): string { if (!secret) return ''; return createHash('sha256').update(secret).digest('hex').slice(0, 12) }
export class AudioCache {
  private readonly entries = new Map<string, CacheEntry>(); private totalBytes = 0; private readonly maxBytes: number; private readonly maxEntries: number
  private readonly maxEntryBytes: number; private readonly ttlMs: number
  constructor(options: AudioCacheOptions = {}) {
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES; this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES; this.maxEntryBytes = options.maxEntryBytes ?? DEFAULT_MAX_ENTRY_BYTES
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
  }
  get size(): number { return this.entries.size }
  get bytes(): number { return this.totalBytes }
  get(key: string): SpeechAudio | undefined {
    const entry = this.entries.get(key); if (!entry) return undefined; if (Date.now() > entry.expiresAt) { this.entries.delete(key); this.totalBytes -= entry.bytes; return undefined }
    this.entries.delete(key); this.entries.set(key, entry)
    return { ...entry.audio, data: Buffer.from(entry.audio.data) }
  }
  set(key: string, audio: SpeechAudio): void {
    const bytes = audio.data.byteLength; if (bytes <= 0 || bytes > this.maxEntryBytes || bytes > this.maxBytes) return; const existing = this.entries.get(key)
    if (existing) { this.entries.delete(key); this.totalBytes -= existing.bytes }
    while (this.entries.size >= this.maxEntries || this.totalBytes + bytes > this.maxBytes) {
      const oldestKey = this.entries.keys().next().value; if (oldestKey === undefined) break; const oldest = this.entries.get(oldestKey)!; this.entries.delete(oldestKey)
      this.totalBytes -= oldest.bytes
    }
    this.entries.set(key, { audio: { ...audio, data: Buffer.from(audio.data) }, bytes, expiresAt: Date.now() + this.ttlMs }); this.totalBytes += bytes
  }
  clear(): void { this.entries.clear(); this.totalBytes = 0 }
}
