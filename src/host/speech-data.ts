import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { lstat, mkdir, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { renameWithRetry } from './atomic-json.js'
import { acquireFileLock, releaseOwnedFileLock } from './file-lock.js'

const DATA_DIRECTORY = '.dsh-xiaomi-tts'
export const SPEECH_DATA_ROOT = resolve(homedir(), DATA_DIRECTORY)
const maintenanceRoot = resolve(homedir(), '.dsh-xiaomi-tts-maintenance')
const pendingFile = join(maintenanceRoot, 'cleanup-pending')
const stagedData = join(maintenanceRoot, 'cleanup-data')
const processFile = join(maintenanceRoot, `host-${process.pid}`)
const initialization = Symbol.for('dsh-xiaomi-tts.data-initialization')
const globals = globalThis as typeof globalThis & { [initialization]?: { ready?: Promise<void>; failure?: boolean } }
const runtime = globals[initialization] ??= {}

async function pathInfo(path: string) {
  try { return await lstat(path) } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

async function withMaintenanceLock<T>(operation: () => Promise<T>): Promise<T> {
  await mkdir(maintenanceRoot, { mode: 0o700, recursive: true })
  if (!(await pathInfo(maintenanceRoot))?.isDirectory()) throw new Error('speech-maintenance-directory-invalid')
  const lock = join(maintenanceRoot, 'lock')
  const token = `${process.pid}:${randomUUID()}`
  if (!await acquireFileLock(lock, token)) throw new Error('speech-maintenance-busy')
  try { return await operation() } finally { await releaseOwnedFileLock(lock, token) }
}

async function anotherHostIsRunning(): Promise<boolean> {
  for (const filename of await readdir(maintenanceRoot)) {
    const pid = Number(/^host-([1-9][0-9]*)$/u.exec(filename)?.[1])
    if (!Number.isInteger(pid) || pid > 0x7fffffff || pid === process.pid) continue
    try { process.kill(pid, 0); return true } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return true
      await rm(join(maintenanceRoot, filename), { force: true })
    }
  }
  return false
}

async function stageSpeechData(): Promise<void> {
  const info = await pathInfo(SPEECH_DATA_ROOT)
  if (!info) return
  const home = await realpath(dirname(SPEECH_DATA_ROOT))
  const expected = join(home, DATA_DIRECTORY)
  if (!info.isDirectory() || await realpath(SPEECH_DATA_ROOT) !== expected) throw new Error('speech-data-directory-invalid')
  await renameWithRetry(expected, stagedData)
}

/** A process keeps its lease until exit, even if DSH hot-reloads the plugin. */
export async function prepareSpeechData(directory: string): Promise<void> {
  const child = relative(SPEECH_DATA_ROOT, resolve(directory))
  if (child === '..' || child.startsWith(`..${sep}`) || isAbsolute(child)) return
  await (runtime.ready ??= withMaintenanceLock(async () => {
    if (!await anotherHostIsRunning()) {
      try {
        const staged = await pathInfo(stagedData)
        if (staged && !staged.isDirectory()) throw new Error('speech-cleanup-directory-invalid')
        if ((await pathInfo(pendingFile))?.isFile()) {
          if (!staged) await stageSpeechData()
          await rm(pendingFile, { force: true })
        }
        if ((await pathInfo(stagedData))?.isDirectory()) await rm(stagedData, { recursive: true, force: true, maxRetries: 3 })
      } catch {
        runtime.failure = true // The marker or staged data remains for the next cold start.
      }
    }
    await writeFile(processFile, '', { mode: 0o600 })
    process.once('exit', () => { try { rmSync(processFile, { force: true }) } catch { /* Reaped on the next start. */ } })
  }).catch(error => {
    delete runtime.ready
    throw error
  }))
}

export async function speechDataCleanupStatus(): Promise<{ pending: boolean; failed: boolean }> {
  const pending = !!(await pathInfo(pendingFile))?.isFile() || !!(await pathInfo(stagedData))?.isDirectory()
  return { pending, failed: pending && runtime.failure === true }
}

export async function scheduleSpeechDataCleanup(): Promise<void> {
  await prepareSpeechData(SPEECH_DATA_ROOT)
  await withMaintenanceLock(async () => {
    if ((await speechDataCleanupStatus()).pending) return
    const info = await pathInfo(SPEECH_DATA_ROOT)
    if (info && !info.isDirectory()) throw new Error('speech-data-directory-invalid')
    try { await writeFile(pendingFile, '', { flag: 'wx', mode: 0o600 }) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !(await pathInfo(pendingFile))?.isFile()) throw error
    }
  })
}
