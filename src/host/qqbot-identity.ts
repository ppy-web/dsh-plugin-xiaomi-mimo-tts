import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseQqIdentity, type QqIdentity } from './qqbot-memory.js'
import { TtsProviderError } from './provider-error.js'

export function resolveQqbotHome(dataDir = process.env.QQBOT_DATA_DIR, userHome = homedir()): string {
  const trimmed = dataDir?.trim()
  if (trimmed && isAbsolute(trimmed)) return resolve(trimmed)
  return join(userHome, '.dsh-qqbot')
}

export function qqCompanionNamespace(ctx: Context, owner?: string): string {
  const loader = ctx.get('loader')
  return `${loader?.config.baseUrl ?? resolve(process.cwd())}\n${owner ?? loader?.locate(ctx.fiber) ?? 'speech-delivery-qqbot'}`
}

export type QqConversation = { kind: 'qqbot'; identity: QqIdentity } | { kind: 'dsh' } | { kind: 'unknown'; reason: 'missing' | 'invalid' }

interface CachedIdentityMapping {
  source: Buffer
  identities: QqIdentity[]
  sessions: Map<string, QqIdentity | 'ambiguous'>
}

const TRANSIENT_MAPPING_ERRORS = new Set(['ENOENT', 'EPERM', 'EBUSY'])
const MAX_MAPPING_BYTES = 8 * 1024 * 1024
const INITIAL_READ_BYTES = 8192

/** Read-only QQBot 0.5.x session mapping used for identity checks. */
export class QqIdentityReader {
  private cached: CachedIdentityMapping | undefined
  private scratch = Buffer.allocUnsafe(INITIAL_READ_BYTES)
  constructor(readonly path = join(resolveQqbotHome(), 'model-prefs.json')) {}
  private parseMapping(data: Buffer): CachedIdentityMapping {
    if (data.byteLength > MAX_MAPPING_BYTES) throw new Error('oversized mapping')
    const value = JSON.parse(data.toString('utf8')) as { sessionIds?: Record<string, unknown> }
    if (!value.sessionIds || typeof value.sessionIds !== 'object' || Array.isArray(value.sessionIds)) throw new Error('missing mapping')
    const unique = new Map<string, QqIdentity>()
    const sessions = new Map<string, QqIdentity | 'ambiguous'>()
    for (const [key, sessionId] of Object.entries(value.sessionIds)) {
      if (typeof sessionId !== 'string' || !sessionId) continue
      const identity = parseQqIdentity(key)
      if (identity) unique.set(identity.key, identity)
      sessions.set(sessionId, sessions.has(sessionId) ? 'ambiguous' : (identity ?? 'ambiguous'))
    }
    this.cached = { source: data, identities: [...unique.values()], sessions }
    return this.cached
  }
  private async readMappingOnce(signal?: AbortSignal): Promise<CachedIdentityMapping> {
    await using file = await open(this.path, 'r')
    signal?.throwIfAborted()
    const info = await file.stat()
    signal?.throwIfAborted()
    if (info.size > MAX_MAPPING_BYTES) throw new Error('oversized mapping')
    let bytes = Buffer.allocUnsafe(Math.min(MAX_MAPPING_BYTES + 1, Math.max(INITIAL_READ_BYTES, info.size + 1)))
    let length = 0
    for (;;) {
      signal?.throwIfAborted()
      const { bytesRead } = await file.read(bytes, length, bytes.length - length, null)
      if (bytesRead === 0) break
      length += bytesRead
      if (length > MAX_MAPPING_BYTES) throw new Error('oversized mapping')
      if (length === bytes.length) {
        const grown = Buffer.allocUnsafe(Math.min(MAX_MAPPING_BYTES + 1, bytes.length * 2))
        bytes.copy(grown, 0, 0, length)
        bytes = grown
      }
    }
    signal?.throwIfAborted()
    const data = bytes.subarray(0, length)
    return this.cached?.source.equals(data) ? this.cached : this.parseMapping(Buffer.from(data))
  }
  private conversation(mapping: CachedIdentityMapping, sessionId: string): QqConversation {
    const matched = mapping.sessions.get(sessionId)
    if (matched === undefined) return { kind: 'dsh' }
    return matched === 'ambiguous' ? { kind: 'unknown', reason: 'invalid' } : { kind: 'qqbot', identity: { ...matched } }
  }
  private readMappingSync(): CachedIdentityMapping {
    const fd = openSync(this.path, 'r')
    let succeeded = false
    let length = 0
    try {
      let bytes = this.scratch
      for (;;) {
        const count = readSync(fd, bytes, length, bytes.length - length, null)
        if (count === 0) break
        length += count
        if (length > MAX_MAPPING_BYTES) throw new Error('oversized mapping')
        if (length === bytes.length) {
          const size = fstatSync(fd).size
          if (size > MAX_MAPPING_BYTES) throw new Error('oversized mapping')
          const grown = Buffer.allocUnsafe(Math.min(MAX_MAPPING_BYTES + 1, Math.max(bytes.length * 2, size + 1)))
          bytes.copy(grown, 0, 0, length)
          bytes = this.scratch = grown
        }
      }
      const data = bytes.subarray(0, length)
      const mapping = this.cached?.source.equals(data) ? this.cached : this.parseMapping(Buffer.from(data))
      succeeded = true
      return mapping
    } finally {
      closeSync(fd)
      if (this.scratch.length > 64 * 1024 && (!succeeded || length < this.scratch.length / 4)) {
        this.scratch = Buffer.allocUnsafe(succeeded ? Math.max(INITIAL_READ_BYTES, length + 1) : INITIAL_READ_BYTES)
      }
    }
  }
  /** The model captures tools synchronously when it claims an input. */
  inspectSync(sessionId: string): QqConversation {
    try {
      return this.conversation(this.readMappingSync(), sessionId)
    } catch (error) {
      return { kind: 'unknown', reason: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'invalid' }
    }
  }
  private async readMapping(signal?: AbortSignal): Promise<CachedIdentityMapping> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.readMappingOnce(signal)
      } catch (error) {
        signal?.throwIfAborted()
        const code = (error as NodeJS.ErrnoException).code
        const retryable = error instanceof SyntaxError || (typeof code === 'string' && TRANSIENT_MAPPING_ERRORS.has(code))
        if (!retryable || attempt >= 2) throw error
        await delay(25, undefined, signal ? { signal } : {})
      }
    }
  }
  async list(): Promise<QqIdentity[]> {
    try {
      return (await this.readMapping()).identities.map(identity => ({ ...identity }))
    } catch { return [] }
  }
  async inspect(sessionId: string, signal?: AbortSignal): Promise<QqConversation> {
    try {
      return this.conversation(await this.readMapping(signal), sessionId)
    } catch (error) {
      signal?.throwIfAborted()
      return { kind: 'unknown', reason: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'invalid' }
    }
  }
  async resolve(sessionId: string): Promise<QqIdentity> {
    const result = await this.inspect(sessionId)
    if (result.kind === 'qqbot') return result.identity
    throw new TtsProviderError('qqbot-identity-unavailable', 'QQ conversation identity is unavailable or ambiguous. Send a new QQ message and check QQbot.', 409)
  }
}
