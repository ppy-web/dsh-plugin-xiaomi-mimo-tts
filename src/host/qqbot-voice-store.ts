import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { renameWithRetry } from './atomic-json.js'
import { acquireFileLock, releaseOwnedFileLock } from './file-lock.js'
import { parseQqIdentity } from './qqbot-memory.js'
import { SPEECH_DATA_ROOT } from './speech-files.js'
import { TtsProviderError } from './provider-error.js'

const hash = (value: string): string => createHash('sha256').update(value).digest('hex')

/** Voice preferences are independent of the optional companion memory. */
export class QqVoiceStore {
  readonly directory: string
  private readonly queues = new Map<string, Promise<unknown>>()

  constructor(namespace: string, directory = join(SPEECH_DATA_ROOT, 'qq-voices')) {
    this.directory = join(directory, hash(namespace))
  }

  private path(key: string): string {
    if (!parseQqIdentity(key)) throw new TtsProviderError('qqbot-identity-invalid')
    return join(this.directory, `${hash(key)}.json`)
  }

  async load(key: string): Promise<string | null> {
    try {
      const data = await readFile(this.path(key), 'utf8')
      if (Buffer.byteLength(data) > 4096) throw new TtsProviderError('qqbot-voice-store-corrupt')
      const value: unknown = JSON.parse(data)
      if (!value || typeof value !== 'object' || (value as { version?: unknown }).version !== 1
        || (value as { key?: unknown }).key !== key) throw new TtsProviderError('qqbot-voice-store-corrupt')
      const voiceId = (value as { voiceId?: unknown }).voiceId
      if (voiceId !== null && (typeof voiceId !== 'string' || !voiceId.trim() || voiceId.length > 200)) throw new TtsProviderError('qqbot-voice-store-corrupt')
      return voiceId
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      if (error instanceof SyntaxError) throw new TtsProviderError('qqbot-voice-store-corrupt')
      throw error
    }
  }

  save(key: string, voiceId: string | null, signal: AbortSignal, validate: () => Promise<void>): Promise<void> {
    if (voiceId !== null && (!voiceId.trim() || voiceId.length > 200)) throw new TtsProviderError('qqbot-voice-invalid')
    const previous = this.queues.get(key) ?? Promise.resolve()
    const task = previous.catch(() => {}).then(async () => {
      signal.throwIfAborted()
      await mkdir(this.directory, { recursive: true })
      const path = this.path(key), lock = `${path}.lock`, token = `${process.pid}:${randomUUID()}`
      if (!await acquireFileLock(lock, token, signal)) throw new TtsProviderError('qqbot-voice-store-busy')
      const temporary = `${path}.${randomUUID()}.tmp`
      try {
        // Do not replace a corrupt preference without an explicit repair.
        await this.load(key)
        await writeFile(temporary, JSON.stringify({ version: 1, key, voiceId }), { flag: 'wx', mode: 0o600 })
        signal.throwIfAborted()
        await validate()
        signal.throwIfAborted()
        await renameWithRetry(temporary, path)
      } finally {
        try { await rm(temporary, { force: true }) }
        finally { await releaseOwnedFileLock(lock, token) }
      }
    })
    this.queues.set(key, task)
    void task.finally(() => { if (this.queues.get(key) === task) this.queues.delete(key) }).catch(() => {})
    return task
  }

  async drain(): Promise<void> { await Promise.allSettled(this.queues.values()) }
}
