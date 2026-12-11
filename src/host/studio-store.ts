import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { prepareSpeechData, SPEECH_DATA_ROOT } from './speech-data.js'
import { writeAtomicFile, writeAtomicJson } from './atomic-json.js'
import { releaseFileLock, releaseOwnedFileLock, staleFileLockOwner } from './file-lock.js'
import { TtsProviderError } from './provider-error.js'
import { STUDIO_MAX_STORAGE_BYTES, createBuiltinStudioRoles } from '../types/studio.js'
import type { StudioRole, StudioScript, StudioTask, StudioTaskLine } from '../types/studio.js'
import type { StudioDirectorReceipt } from '../host-api.js'
import { STUDIO_BUILTIN_CATALOG_VERSION, createBuiltinStudioScripts, migrateBuiltinStudioPresets } from '../studio-presets.js'
export const STUDIO_DATA_ROOT = join(SPEECH_DATA_ROOT, 'studio')
const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,80}$/u
export interface StudioRecords { roles: StudioRole[]; scripts: StudioScript[]; tasks: StudioTask[]; directorRequests: StudioDirectorRecord[] }
export interface StudioDirectorRecord extends Omit<StudioDirectorReceipt, 'taskIds'> { fingerprint: string; recordings: Array<{ scriptId: string; taskId: string }> }
interface PersistedStudioManifest extends Omit<StudioRecords, 'directorRequests'> { version: 1; builtinCatalogVersion?: number; directorRequests?: StudioDirectorRecord[] }
function notFound(error: unknown): boolean { return (error as NodeJS.ErrnoException).code === 'ENOENT' }
async function fileSize(filename: string): Promise<number> { try { return (await stat(filename)).size } catch (error) { if (!notFound(error)) throw error; return 0 } }
async function fileExists(filename: string): Promise<boolean> { try { return (await stat(filename)).isFile() } catch (error) { if (!notFound(error)) throw error; return false } }
const STUDIO_LOCK_HEARTBEAT_MS = 10_000
const STUDIO_LOCK_LEASE_MS = 35_000
async function lockStudioRoot(root: string): Promise<() => Promise<void>> {
  await mkdir(root, { recursive: true })
  const lock = join(root, 'manifest.lock')
  const token = `${process.pid}:${randomUUID()}`
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await writeFile(lock, token, { flag: 'wx', mode: 0o600 })
      let released = false
      const heartbeat = setInterval(() => {
        if (released) return
        void (async () => {
          try {
            if (await readFile(lock, 'utf8') !== token) return
            const now = new Date()
            await utimes(lock, now, now)
          } catch { /* ignore transient lock refresh errors */ }
        })()
      }, STUDIO_LOCK_HEARTBEAT_MS)
      heartbeat.unref()
      return async () => {
        if (released) return
        released = true
        clearInterval(heartbeat)
        await releaseOwnedFileLock(lock, token)
      }
    } catch (error) {
      if (!['EEXIST', 'EPERM', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      const holder = await staleFileLockOwner(lock, 1000, STUDIO_LOCK_LEASE_MS)
      if (holder === undefined || !await releaseFileLock(lock, holder)) break
    }
  }
  throw new TtsProviderError('studio-store-busy', 'This Studio storage is already open in another process.', 409)
}
function assertSafeId(id: string): void { if (!SAFE_ID_PATTERN.test(id)) throw new TtsProviderError('invalid-studio-id', 'Invalid Studio identifier.', 400) }
async function directoryBytes(dir: string): Promise<number> {
  const entries = await readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return []; throw error }); let total = 0
  for (const entry of entries) { const full = join(dir, entry.name); if (entry.isDirectory()) total += await directoryBytes(full); else if (entry.isFile()) total += await fileSize(full) }
  return total
}
export function studioLineCacheKey(line: Pick<StudioTaskLine, 'provider' | 'configurationId' | 'model' | 'voice' | 'voiceDesignPrompt' | 'speechInstruction' | 'voiceRate' | 'text'>): string {
  return createHash('sha256').update(JSON.stringify({
    provider: line.provider, configurationId: line.configurationId ?? '', model: line.model, voice: line.voice, voiceDesignPrompt: line.voiceDesignPrompt ?? '',
    speechInstruction: line.speechInstruction ?? '', voiceRate: line.voiceRate, text: line.text,
  })).digest('hex').slice(0, 16)
}
export class StudioDiskStore {
  private directory: string; private trackedBytes: number | null = null
  private audioChanges = Promise.resolve()
  constructor(
    private readonly preferredRoot = STUDIO_DATA_ROOT,
    readonly maxStorageBytes = STUDIO_MAX_STORAGE_BYTES,
    private readonly legacy?: { root: string; profile: string },
  ) { this.directory = preferredRoot }
  get root(): string { return this.directory }
  get manifestPath(): string { return join(this.root, 'manifest.json') }
  get cacheRoot(): string { return join(this.root, 'cache') }
  get outputsRoot(): string { return join(this.root, 'outputs') }
  static forProfile(profileBase: string, base = STUDIO_DATA_ROOT): StudioDiskStore {
    const profile = createHash('sha256').update(process.platform === 'win32' ? profileBase.toLowerCase() : profileBase).digest('hex')
    return new StudioDiskStore(join(base, 'profiles', profile), STUDIO_MAX_STORAGE_BYTES, { root: base, profile })
  }
  async open(): Promise<() => Promise<void>> {
    await prepareSpeechData(this.preferredRoot)
    this.directory = this.preferredRoot; const legacy = this.legacy
    if (!legacy || !await fileExists(join(legacy.root, 'manifest.json')) || await fileExists(join(this.preferredRoot, 'manifest.json'))) { return lockStudioRoot(this.root) }
    const marker = join(legacy.root, 'profile.json')
    const readOwner = async (): Promise<string | undefined> => {
      try {
        const owner: unknown = JSON.parse(await readFile(marker, 'utf8'))
        if (typeof owner !== 'string' || !/^[a-f0-9]{64}$/u.test(owner)) { throw new TtsProviderError('studio-store-corrupt', 'Studio profile marker is corrupt.', 409) } return owner
      } catch (error) { if (error instanceof SyntaxError) throw new TtsProviderError('studio-store-corrupt', 'Studio profile marker is corrupt.', 409); if (!notFound(error)) throw error }
    }
    const existingOwner = await readOwner()
    if (existingOwner !== undefined) { this.directory = existingOwner === legacy.profile ? legacy.root : this.preferredRoot; return lockStudioRoot(this.root) }
    const release = await lockStudioRoot(legacy.root)
    try {
      const owner = await readOwner(); if (owner === undefined) await writeAtomicJson(legacy.root, marker, legacy.profile)
      if (owner === undefined || owner === legacy.profile) { this.directory = legacy.root; return release }
    } catch (error) { await release(); throw error }
    await release(); this.directory = this.preferredRoot; return lockStudioRoot(this.root)
  }
  async load(): Promise<StudioRecords & { storageBytes: number }> {
    const now = Date.now(); let manifest: PersistedStudioManifest
    try { manifest = JSON.parse(await readFile(this.manifestPath, 'utf8')) as PersistedStudioManifest } catch (error) {
      if (notFound(error)) manifest = {
        version: 1, builtinCatalogVersion: STUDIO_BUILTIN_CATALOG_VERSION, roles: createBuiltinStudioRoles(now), scripts: createBuiltinStudioScripts(now), tasks: [],
      }
      else if (error instanceof SyntaxError) throw new TtsProviderError('studio-store-corrupt', 'Studio manifest is corrupt.', 409); else throw error
    }
    if (manifest?.version !== 1 || !Array.isArray(manifest.roles) || !Array.isArray(manifest.scripts) || !Array.isArray(manifest.tasks)) {
      throw new TtsProviderError('studio-store-corrupt', 'Studio manifest is corrupt.', 409)
    }
    const { tasks } = manifest; const directorRequests = manifest.directorRequests ?? []
    if (!Array.isArray(directorRequests)) { throw new TtsProviderError('studio-store-corrupt', 'Studio director requests are corrupt.', 409) }
    const previousCatalogVersion = manifest.builtinCatalogVersion ?? 0; let dirty = previousCatalogVersion < STUDIO_BUILTIN_CATALOG_VERSION
    const { roles, scripts } = dirty ? migrateBuiltinStudioPresets(manifest.roles, manifest.scripts, previousCatalogVersion, now) : manifest
    for (const task of tasks) {
      if (task.status === 'running' || task.status === 'queued') { task.status = 'paused'; task.updatedAt = now; dirty = true }
      if (Array.isArray(task.lines)) {
        for (const line of task.lines) { if (line.status === 'running') { line.status = 'pending'; dirty = true } }
        task.completedLines = task.lines.filter(line => line.status === 'completed').length; task.failedLines = task.lines.filter(line => line.status === 'failed').length
      }
    }
    for (const request of directorRequests) { if (request.status === 'generating') { request.status = 'interrupted'; dirty = true } }
    if (dirty) await this.saveManifest({ roles, scripts, tasks, directorRequests })
    for (const task of tasks) {
      if (task.status === 'canceled') { await this.deleteTaskFiles(task.id).catch(() => {}) } else if (task.status === 'completed' && await fileExists(this.outputPath(task.id))) { await this.clearLineCache(task.id).catch(() => {}) }
    }
    const storageBytes = await this.measureStorageBytes(true); return { roles, scripts, tasks, directorRequests, storageBytes }
  }
  async saveManifest(state: StudioRecords): Promise<void> {
    const payload: PersistedStudioManifest = {
      version: 1, builtinCatalogVersion: STUDIO_BUILTIN_CATALOG_VERSION, roles: state.roles, scripts: state.scripts, tasks: state.tasks,
      ...(state.directorRequests.length > 0 ? { directorRequests: state.directorRequests } : {}),
    }
    await writeAtomicJson(this.root, this.manifestPath, payload)
  }
  measureStorageBytes(refresh = false): Promise<number> {
    return this.serializeAudio(() => this.readStorageBytes(refresh))
  }
  private serializeAudio<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.audioChanges.then(operation)
    this.audioChanges = result.then(() => {}, () => { this.trackedBytes = null })
    return result
  }
  private async readStorageBytes(refresh = false): Promise<number> {
    if (!refresh && this.trackedBytes !== null) return this.trackedBytes
    const [cacheBytes, outputBytes] = await Promise.all([ directoryBytes(this.cacheRoot), directoryBytes(this.outputsRoot)]); this.trackedBytes = cacheBytes + outputBytes
    return this.trackedBytes
  }
  private adjustTrackedBytes(delta: number): void { if (this.trackedBytes !== null) this.trackedBytes = Math.max(0, this.trackedBytes + delta) }
  private lineCachePath(taskId: string, index: number, key: string): string {
    assertSafeId(taskId); assertSafeId(key); return join(this.cacheRoot, taskId, `${String(index).padStart(4, '0')}-${key}.wav`)
  }
  outputPath(taskId: string): string { assertSafeId(taskId); return join(this.outputsRoot, `${taskId}.wav`) }
  async readLineCache(taskId: string, index: number, key: string): Promise<Buffer | null> {
    try { return await readFile(this.lineCachePath(taskId, index, key)) } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error }
  }
  writeLineCache(taskId: string, index: number, key: string, wav: Buffer): Promise<void> {
    return this.serializeAudio(async () => {
      const current = await this.readStorageBytes(); const file = this.lineCachePath(taskId, index, key); const existingSelf = await fileSize(file)
      if (current - existingSelf + wav.byteLength > this.maxStorageBytes) { throw new TtsProviderError('studio-storage-limit-exceeded', 'Studio disk storage limit exceeded.', 507) }
      const dir = join(this.cacheRoot, taskId); await writeAtomicFile(dir, file, wav); this.adjustTrackedBytes(wav.byteLength - existingSelf)
      const prefix = `${String(index).padStart(4, '0')}-`; const existing = await readdir(dir); const filename = `${prefix}${key}.wav`
      for (const name of existing.filter(name => name !== filename && name.startsWith(prefix))) await this.removeAudioFile(join(dir, name))
    })
  }
  clearLineCache(taskId: string, index?: number): Promise<void> {
    return this.serializeAudio(async () => {
      assertSafeId(taskId); const dir = join(this.cacheRoot, taskId)
      if (index === undefined) {
        const removed = this.trackedBytes !== null ? await directoryBytes(dir) : 0; await rm(dir, { recursive: true, force: true }); this.adjustTrackedBytes(-removed); return
      }
      const prefix = `${String(index).padStart(4, '0')}-`; const existing = await readdir(dir).catch(error => { if (notFound(error)) return []; throw error })
      for (const name of existing.filter(name => name.startsWith(prefix))) await this.removeAudioFile(join(dir, name))
    })
  }
  writeTaskOutput(taskId: string, wav: Buffer): Promise<string> {
    return this.serializeAudio(async () => {
      assertSafeId(taskId); const cacheDir = join(this.cacheRoot, taskId); const outPath = this.outputPath(taskId)
      const totalBytes = await this.readStorageBytes()
      const [taskCacheBytes, existingOutput] = await Promise.all([directoryBytes(cacheDir), fileSize(outPath)])
      if (Math.max(0, totalBytes - taskCacheBytes - existingOutput) + wav.byteLength > this.maxStorageBytes) {
        throw new TtsProviderError('studio-storage-limit-exceeded', 'Studio disk storage limit exceeded.', 507)
      }
      await writeAtomicFile(this.outputsRoot, outPath, wav); this.adjustTrackedBytes(wav.byteLength - existingOutput); return outPath
    })
  }
  removeTaskOutput(taskId: string): Promise<void> {
    return this.serializeAudio(() => this.removeAudioFile(this.outputPath(taskId)))
  }
  private async removeAudioFile(path: string): Promise<void> {
    const size = this.trackedBytes !== null ? await fileSize(path) : 0; await rm(path, { force: true }); this.adjustTrackedBytes(-size)
  }
  async deleteTaskFiles(taskId: string): Promise<void> { assertSafeId(taskId); await Promise.all([ this.clearLineCache(taskId), this.removeTaskOutput(taskId)]) }
}
