import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { prepareSpeechData, SPEECH_DATA_ROOT } from './speech-data.js'
import { renameWithRetry, writeAtomicFile, writeAtomicJson } from './atomic-json.js'
import { releaseFileLock, releaseOwnedFileLock, staleFileLockOwner } from './file-lock.js'
import { renderStudioAudio, type RenderResult } from './studio-render.js'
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
interface StudioLock {
  verify(): Promise<void>
  release(): Promise<void>
}

async function lockStudioRoot(root: string): Promise<StudioLock> {
  await mkdir(root, { recursive: true })
  const lock = join(root, 'manifest.lock')
  const token = `${process.pid}:${randomUUID()}`
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await writeFile(lock, token, { flag: 'wx', mode: 0o600 })
      let released = false
      return {
        async verify() {
          if (released || await readFile(lock, 'utf8').catch(() => null) !== token) {
            throw new TtsProviderError('studio-store-busy', 'Studio storage lock lost.', 409)
          }
        },
        async release() {
          if (released) return
          released = true
          await releaseOwnedFileLock(lock, token)
        },
      }
    } catch (error) {
      if (!['EEXIST', 'EPERM', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      const holder = await staleFileLockOwner(lock, 1000)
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
  private lock?: StudioLock
  readonly verifyLock = async (): Promise<void> => {
    if (!this.lock) throw new TtsProviderError('studio-store-busy', 'Open Studio storage before writing.', 409)
    await this.lock.verify()
  }
  async open(): Promise<() => Promise<void>> {
    if (this.lock) throw new TtsProviderError('studio-store-busy', undefined, 409)
    const lock = await this.acquire()
    this.lock = lock
    return async () => {
      if (this.lock !== lock) return
      delete this.lock
      await lock.release()
    }
  }
  private async acquire(): Promise<StudioLock> {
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
    const lease = await lockStudioRoot(legacy.root)
    try {
      const owner = await readOwner(); if (owner === undefined) await writeAtomicJson(legacy.root, marker, legacy.profile)
      if (owner === undefined || owner === legacy.profile) { this.directory = legacy.root; return lease }
    } catch (error) { await lease.release(); throw error }
    await lease.release(); this.directory = this.preferredRoot; return lockStudioRoot(this.root)
  }
  async load(): Promise<StudioRecords & { storageBytes: number }> {
    await this.verifyLock()
    const staged = await readdir(this.outputsRoot, { withFileTypes: true }).catch(error => { if (notFound(error)) return []; throw error })
    for (const entry of staged) {
      if (entry.isFile() && /^\.render-[a-f0-9-]{36}\.tmp$/u.test(entry.name)) await rm(join(this.outputsRoot, entry.name), { force: true })
    }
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
    await this.verifyLock()
    await writeAtomicFile(this.root, this.manifestPath, JSON.stringify(payload), this.verifyLock)
  }
  measureStorageBytes(refresh = false): Promise<number> {
    return this.serializeAudio(() => this.readStorageBytes(refresh))
  }
  private serializeAudio<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.audioChanges.then(async () => {
      await this.verifyLock()
      return operation()
    })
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
      const dir = join(this.cacheRoot, taskId); await writeAtomicFile(dir, file, wav, this.verifyLock); this.adjustTrackedBytes(wav.byteLength - existingSelf)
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
  writeTaskOutput(taskId: string, lines: Array<{ key: string; sampleRate: number; pauseAfterMs: number; speed: number }>, signal: AbortSignal): Promise<RenderResult> {
    return this.serializeAudio(async () => {
      const outPath = this.outputPath(taskId)
      const totalBytes = await this.readStorageBytes()
      const [cacheBytes, existing] = await Promise.all([directoryBytes(join(this.cacheRoot, taskId)), fileSize(outPath)])
      const budget = this.maxStorageBytes - Math.max(0, totalBytes - cacheBytes - existing)
      await mkdir(this.outputsRoot, { recursive: true })
      const output = join(this.outputsRoot, `.render-${randomUUID()}.tmp`)
      try {
        const result = await renderStudioAudio({
          lines: lines.map(({ key, ...line }, index) => ({ ...line, file: this.lineCachePath(taskId, index, key) })),
          output, budget,
        }, signal)
        await this.verifyLock()
        signal.throwIfAborted()
        await renameWithRetry(output, outPath)
        this.adjustTrackedBytes(result.size - existing)
        return result
      } finally { await rm(output, { force: true }) }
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
