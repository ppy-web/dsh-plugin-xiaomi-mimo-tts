import { createHash, randomUUID } from 'node:crypto'
import { open, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const LOCK_STALE_MS = 5 * 60 * 1000
const MAX_GUARD_RECOVERY_DEPTH = 8
const GUARD_OWNER = /^([1-9][0-9]*):[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/iu
const TRANSIENT_LOCK_ERRORS = new Set(['EPERM', 'EBUSY'])

/** Acquire a lock without changing either store's Windows permission-error behavior. */
export async function acquireFileLock(lock: string, token: string, signal?: AbortSignal, throwFinalWindowsPermission = false): Promise<boolean> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    signal?.throwIfAborted()
    try { await writeFile(lock, token, { flag: 'wx', mode: 0o600 }); return true }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EPERM' && process.platform === 'win32') {
        await delay(50, undefined, signal ? { signal } : {})
        if (throwFinalWindowsPermission && attempt === 59) throw error
        continue
      }
      if (code !== 'EEXIST') throw error
      const holder = await staleFileLockOwner(lock, LOCK_STALE_MS)
      if (holder !== undefined && await releaseFileLock(lock, holder)) continue
      await delay(50, undefined, signal ? { signal } : {})
    }
  }
  return false
}

/** A live owner releases only its own generation of the lock. */
export async function releaseOwnedFileLock(lock: string, token: string): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    let current: string
    try { current = await readFile(lock, 'utf8') }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (typeof code === 'string' && TRANSIENT_LOCK_ERRORS.has(code)) {
        await delay(20)
        continue
      }
      return
    }
    if (current !== token) return
    try { await rm(lock, { force: true }); return }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (typeof code === 'string' && TRANSIENT_LOCK_ERRORS.has(code)) {
        await delay(20)
        continue
      }
      return
    }
  }
}

export async function staleFileLockOwner(lock: string, minAgeMs: number): Promise<string | undefined> {
  try {
    await using file = await open(lock, 'r')
    if (Date.now() - (await file.stat()).mtimeMs <= minAgeMs) return
    const holder = await file.readFile('utf8')
    const pid = Number(/^([1-9][0-9]*):/u.exec(holder)?.[1])
    if (Number.isSafeInteger(pid) && pid <= 0x7fffffff) {
      try { process.kill(pid, 0); return }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return }
    }
    return holder
  } catch (error) {
    if (!['ENOENT', 'EPERM', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
  }
}

function releaseGuardPath(lock: string, holder: string): string {
  const digest = createHash('sha256').update(holder).digest('hex')
  return lock.endsWith('.release') ? join(dirname(lock), `.dsh-release-${digest}.release`) : `${lock}.${digest}.release`
}

async function releaseFileLockAtDepth(lock: string, holder: string, depth: number): Promise<boolean> {
  const guard = releaseGuardPath(lock, holder), token = `${process.pid}:${randomUUID()}`
  let createdAt = 0
  for (let attempt = 0; ; attempt += 1) {
    try { await writeFile(guard, token, { flag: 'wx', mode: 0o600 }); createdAt = Date.now(); break }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EPERM' || code === 'EBUSY') return false
      if (code !== 'EEXIST') throw error
      if (attempt > 0 || depth >= MAX_GUARD_RECOVERY_DEPTH) return false
      // Legacy empty guards cannot identify their creator and must not be reclaimed automatically.
      const stale = await staleFileLockOwner(guard, LOCK_STALE_MS).catch(() => undefined)
      if (stale === undefined) return false
      const match = GUARD_OWNER.exec(stale)
      const pid = Number(match?.[1])
      if (!match || !Number.isSafeInteger(pid) || pid > 0x7fffffff || !await releaseFileLockAtDepth(guard, stale, depth + 1)) return false
    }
  }
  try {
    let current: string | undefined
    try { current = await readFile(lock, 'utf8') }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || (typeof code === 'string' && TRANSIENT_LOCK_ERRORS.has(code))) return false
      throw error
    }
    if (current !== holder) return false
    try { await rm(lock, { force: true }) }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (typeof code === 'string' && TRANSIENT_LOCK_ERRORS.has(code)) return false
      throw error
    }
    return true
  } finally {
    let owned = true
    try {
      const current = await readFile(guard, 'utf8')
      owned = current === token
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') owned = false
      else owned = Date.now() - createdAt < LOCK_STALE_MS
    }
    if (owned) {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        try { await rm(guard, { force: true }); break }
        catch (error) {
          const code = (error as NodeJS.ErrnoException).code
          if (typeof code === 'string' && TRANSIENT_LOCK_ERRORS.has(code)) {
            await delay(20)
            continue
          }
          break
        }
      }
    }
  }
}

/** Serialize removals of an old generation and recheck it before removing the lock. */
export async function releaseFileLock(lock: string, holder: string): Promise<boolean> {
  return releaseFileLockAtDepth(lock, holder, 0)
}
