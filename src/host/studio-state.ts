import type { StudioProgress } from '../types/studio.js'
import { randomUUID } from 'node:crypto'
import type { StudioRole, StudioScript, StudioSnapshot, StudioTask } from '../shared.js'
import type { StudioDirectorReceipt } from '../host-api.js'
import { TtsProviderError } from './provider-error.js'
import type { StudioDiskStore } from './studio-store.js'
import type { StudioDirectorRecord, StudioRecords } from './studio-store.js'

export const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,80}$/u

export class StudioState {
  roles: StudioRole[] = []
  scripts: StudioScript[] = []
  tasks: StudioTask[] = []
  private directorRequests: StudioDirectorRecord[] = []
  private storageBytes = 0
  private readonly instanceId = randomUUID()
  private revision = 1
  private loadPromise: Promise<void> | null = null
  private releaseStore: (() => Promise<void>) | undefined
  disposed = false
  private changes: Promise<void> = Promise.resolve()
  private readonly listeners = new Set<() => void>()

  constructor(readonly store: StudioDiskStore, readonly warn: (message: string) => void) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private incremental: { taskId: string; since: number } | undefined
  emit(taskId?: string): void {
    if (!taskId) this.incremental = undefined
    else if (this.incremental?.taskId !== taskId) this.incremental = { taskId, since: this.revision }
    this.revision += 1
    for (const listener of this.listeners) { try { listener() } catch { this.warn('Studio listener failed.') } }
  }
  async ensureLoaded(): Promise<void> {
    if (this.disposed) throw new TtsProviderError('speech-service-disposed', undefined, 503)
    if (this.loadPromise === null) { this.loadPromise = this.load().catch(error => {
      this.loadPromise = null
      throw error
    }) }
    await this.loadPromise
  }
  private async load(): Promise<void> {
    const release = await this.store.open()
    try {
      const loaded = await this.store.load()
      this.roles = loaded.roles
      this.scripts = loaded.scripts
      this.tasks = loaded.tasks
      this.directorRequests = loaded.directorRequests
      this.storageBytes = loaded.storageBytes
      this.releaseStore = release
    } catch (error) {
      await release()
      throw error
    }
  }
  serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.changes.then(operation)
    this.changes = result.then(() => {}, () => {})
    return result
  }
  mutate<T>(operation: () => Promise<T>): Promise<T> {
    return this.serialize(async () => {
      await this.ensureLoaded()
      if (this.disposed) throw new TtsProviderError('speech-service-disposed', undefined, 503)
      return operation()
    })
  }
  async commit(changes: Partial<StudioRecords>, taskId?: string): Promise<void> {
    const next = { roles: this.roles, scripts: this.scripts, tasks: this.tasks, directorRequests: this.directorRequests, ...changes }
    try { await this.store.saveManifest(next) } catch (error) {
      if (error instanceof TtsProviderError) throw error
      throw new TtsProviderError('studio-storage-write-failed', 'Studio could not save its state.', 503)
    }
    this.roles = next.roles
    this.scripts = next.scripts
    this.tasks = next.tasks
    this.directorRequests = next.directorRequests
    this.emit(taskId)
  }
  findTask(taskId: string): StudioTask {
    const task = this.tasks.find(item => item.id === taskId)
    if (!task) throw new TtsProviderError('studio-task-not-found', 'Studio task not found.', 404)
    return task
  }
  async commitTask(task: StudioTask): Promise<void> {
    const saved = structuredClone(task)
    await this.commit({ tasks: this.tasks.map(item => item.id === task.id ? saved : item) }, task.id)
  }
  async eventSnapshot(instanceId: string, revision: number): Promise<StudioSnapshot | StudioProgress> {
    await this.ensureLoaded()
    const header = { instanceId: this.instanceId, revision: this.revision, storageBytes: this.storageBytes }
    if (instanceId === this.instanceId && revision === this.revision) return { ...header, progress: null }
    // All intervening updates must belong to the same immutable task script.
    if (instanceId !== this.instanceId || !this.incremental || revision < this.incremental.since || revision > this.revision) return this.snapshot()
    const { lines, ...task } = this.findTask(this.incremental.taskId)
    return { ...header, progress: { ...task, lines: lines.map(line => ({
      status: line.status,
      ...(line.errorCode ? { errorCode: line.errorCode } : {}),
      ...(line.startMs === undefined ? {} : { startMs: line.startMs }),
      ...(line.endMs === undefined ? {} : { endMs: line.endMs }),
      ...(line.durationMs === undefined ? {} : { durationMs: line.durationMs }),
    })) } }
  }
  async snapshot(): Promise<StudioSnapshot> {
    await this.ensureLoaded()
    return structuredClone({
      instanceId: this.instanceId, revision: this.revision, roles: this.roles, scripts: this.scripts, tasks: this.tasks, storageBytes: this.storageBytes,
      maxStorageBytes: this.store.maxStorageBytes, storageRoot: this.store.root,
    })
  }
  private findDirectorRequest(requestId: string): StudioDirectorRecord | undefined {
    if (typeof requestId !== 'string' || !SAFE_ID_PATTERN.test(requestId)) { throw new TtsProviderError('invalid-studio-director-request-id', undefined, 400) }
    return this.directorRequests.find(request => request.requestId === requestId)
  }
  async getDirectorRequest(requestId: string): Promise<StudioDirectorReceipt> {
    await this.ensureLoaded()
    const request = this.findDirectorRequest(requestId)
    if (!request) throw new TtsProviderError('studio-director-request-not-found', undefined, 404)
    return { requestId: request.requestId, status: request.status, scriptIds: [...request.scriptIds], taskIds: request.recordings.map(recording => recording.taskId) }
  }
  async beginDirectorRequest(requestId: string, fingerprint: string, canStart: boolean): Promise<boolean> {
    return this.mutate(async () => {
      const existing = this.findDirectorRequest(requestId)
      if (existing) {
        if (existing.fingerprint !== fingerprint) throw new TtsProviderError('studio-director-request-conflict', undefined, 409)
        return false
      }
      if (!canStart) throw new TtsProviderError('studio-director-session-busy', undefined, 409)
      await this.commit({ directorRequests: [...this.directorRequests, { requestId, fingerprint, status: 'generating', scriptIds: [], recordings: [] }] })
      return true
    })
  }
  async finishDirectorRequest(requestId: string, outcome: 'completed' | 'failed' | 'interrupted'): Promise<void> {
    await this.mutate(async () => {
      const request = this.findDirectorRequest(requestId)
      if (request?.status !== 'generating') return
      const allSubmitted = request.recordings.length > 0 && request.recordings.length === request.scriptIds.length
      const status = outcome === 'completed' ? (allSubmitted ? 'submitted' : 'incomplete') : outcome
      await this.commit(this.directorRequestChange({ ...request, status }))
    })
  }
  activeDirectorRequest(requestId: string | undefined): StudioDirectorRecord | undefined {
    if (requestId === undefined) return undefined
    const request = this.findDirectorRequest(requestId)
    if (request?.status !== 'generating') throw new TtsProviderError('studio-director-request-inactive', undefined, 409)
    return request
  }
  directorRequestChange(request: StudioDirectorRecord): Pick<StudioRecords, 'directorRequests'> {
    return { directorRequests: this.directorRequests.map(item => item.requestId === request.requestId ? request : item) }
  }

  async updateStorage(taskId?: string): Promise<void> {
    try {
      const bytes = await this.store.measureStorageBytes()
      if (bytes !== this.storageBytes) {
        this.storageBytes = bytes
        this.emit(taskId)
      }
    } catch { this.warn('Studio storage usage could not be read.') }
  }
  async cleanFiles(remove: () => Promise<void>, taskId?: string): Promise<void> {
    try { await remove() } catch { this.warn('Studio audio cleanup failed.') }
    await this.updateStorage(taskId)
  }

  async close(worker: Promise<void> | null): Promise<void> {
    await this.loadPromise?.catch(() => {})
    await worker
    await this.changes
    const queued = this.tasks.filter(task => task.status === 'queued')
    if (queued.length) {
      const queuedIds = new Set(queued.map(task => task.id))
      const tasks = this.tasks.map(task => queuedIds.has(task.id) ? { ...task, status: 'paused' as const, updatedAt: Date.now() } : task)
      await this.commit({ tasks }).catch(() => this.warn('Studio could not pause its queued tasks.'))
    }
    this.listeners.clear()
    await this.releaseStore?.().catch(() => this.warn('Studio could not release its storage lock.'))
  }
}
