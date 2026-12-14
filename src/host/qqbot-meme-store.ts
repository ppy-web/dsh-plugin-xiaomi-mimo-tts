import type { Context } from '@deepseek-ai/cordis'
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  DEFAULT_RECOMMENDED_MEME_PACK_ID,
  MEME_MOODS,
  SUPPORTED_DSH_MEME_CONTRACT_VERSION,
  type DshMemeService,
  type InstalledMemePack,
  type MemePackAvailableUpdate,
  type MemePackCatalogEntry,
  type MemePackJobState,
  type MemePacksSnapshot,
  type MemePickRequest,
  type MemePickResult,
  type WhaleMeme,
} from '../types/meme-packs.js'
import { renameWithRetry, writeAtomicJson } from './atomic-json.js'
import { TtsProviderError } from './provider-error.js'
import { MemeCatalogClient, type FetchCatalogOptions } from './qqbot-meme-catalog.js'
import { buildLocalMemeCatalog, readLocalMemeCatalog, readSharedDshMemePacks } from './qqbot-meme-index.js'
import { buildMemePromptSummary, isAllowedMemeExtension, normalizeMemeMood, pickMemeFromList, searchMemeList } from './qqbot-meme-moods.js'
import { extractSafeMemeZipFile } from './qqbot-meme-zip.js'
import { prepareSpeechData, SPEECH_DATA_ROOT } from './speech-data.js'

const CURRENT_MANIFEST = 'current.json'
const STAGING_PREFIX = '.staging-'

interface CurrentPackPointer {
  schema: 1
  dir: string
  id: string
  version: string
  sha256?: string
  installedAt: number
}

export interface QqbotMemeProvider {
  available(): boolean
  isManagedByExternal(): boolean
  promptSignature(): string
  promptSummary(): string
  search(request: MemePickRequest): MemePickResult[]
  pick(request: MemePickRequest): MemePickResult | null
  subscribe(listener: () => void): () => void
}

export interface QqbotMemeStoreOptions {
  root?: string
  sharedRoot?: string
  recommendedId?: string
  externalService?: () => DshMemeService | undefined
  catalogClient?: MemeCatalogClient
  logger?: { debug?(message: string): void; warn?(message: string): void }
}

const warnedUnsupportedServices = new WeakMap<object, unknown>()

function warnUnsupportedContractOnce(
  service: object,
  version: unknown,
  logger?: { warn?(message: string): void },
): void {
  if (!logger?.warn) return
  if (warnedUnsupportedServices.has(service) && warnedUnsupportedServices.get(service) === version) return
  warnedUnsupportedServices.set(service, version)
  logger.warn(
    `dsh-xiaomi-tts: unsupported dshMeme contractVersion (${String(version)}), expected ${SUPPORTED_DSH_MEME_CONTRACT_VERSION}; falling back to local meme packs.`,
  )
}

/** 校验外部 dshMeme 服务签名与 contractVersion，不兼容时温和降级并去重告警 */
export function validateDshMemeService(
  candidate: unknown,
  logger?: { warn?(message: string): void },
): DshMemeService | undefined {
  if (!candidate || typeof candidate !== 'object') return undefined
  const service = candidate as Partial<DshMemeService>
  if (typeof service.packs !== 'function' || typeof service.search !== 'function' || typeof service.pick !== 'function') {
    return undefined
  }
  if (service.contractVersion !== SUPPORTED_DSH_MEME_CONTRACT_VERSION) {
    warnUnsupportedContractOnce(candidate, service.contractVersion, logger)
    return undefined
  }
  return service as DshMemeService
}

/** 探测同宿主运行的社区插件 dsh-meme 提供的只读服务 */
export function readDshMemeService(
  ctx: Pick<Context, 'get'> & { logger?: { warn?(message: string): void } },
  logger?: { warn?(message: string): void },
): DshMemeService | undefined {
  const candidate = (ctx.get as (name: string) => unknown)('dshMeme')
  return validateDshMemeService(candidate, logger ?? ctx.logger)
}

export function defaultMemePacksRoot(): string {
  return join(SPEECH_DATA_ROOT, 'packs', 'memes')
}

export function defaultSharedDshMemeRoot(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  const memeHome = String(env.DSH_MEME_HOME ?? '').trim()
  if (memeHome) return join(memeHome, '.dsh', 'meme-packs')
  const dshHome = String(env.DSH_HOME ?? '').trim()
  if (dshHome) return join(dshHome, 'meme-packs')
  return join(home, '.dsh', 'meme-packs')
}

function isUsableImageFile(filePath: string): boolean {
  if (!filePath || filePath.includes('\0') || !isAbsolute(filePath)) return false
  if (!isAllowedMemeExtension(filePath)) return false
  try {
    return statSync(filePath).isFile()
  } catch {
    return false
  }
}

function isDirectChildDir(root: string, dirName: string): string | null {
  if (!dirName || dirName.includes('/') || dirName.includes('\\') || dirName === '.' || dirName === '..') return null
  const base = resolve(root)
  const target = resolve(base, dirName)
  return relative(base, target) === dirName ? target : null
}

/** QQ 鲸鱼娘动态表情包管理器：装了 dsh-meme 完全交由它处理，未装时管理本地社区卡带 */
export class QqbotMemeStore implements QqbotMemeProvider {
  readonly root: string
  readonly sharedRoot: string
  readonly recommendedId: string
  private readonly externalService: () => DshMemeService | undefined
  private readonly catalogClient: MemeCatalogClient
  private readonly logger: QqbotMemeStoreOptions['logger']
  private readonly listeners = new Set<() => void>()

  private revision = 1
  private currentDir: string | null = null
  private installedPack: InstalledMemePack | null = null
  private localMemes: WhaleMeme[] = []
  private sharedPacks: InstalledMemePack[] = []
  private sharedMemes: WhaleMeme[] = []

  private catalog: MemePackCatalogEntry[] | null = null
  private catalogCheckedAt: number | null = null
  private catalogCached = false
  private catalogError: string | null = null

  private job: MemePackJobState = { status: 'idle' }
  private activeInstallController: AbortController | null = null
  private activeInstallPromise: Promise<void> | null = null
  private cachedExternalSummary: { signature: string; summary: string } | null = null
  private disposed = false

  constructor(options: QqbotMemeStoreOptions = {}) {
    this.root = resolve(options.root ?? defaultMemePacksRoot())
    this.sharedRoot = resolve(options.sharedRoot ?? defaultSharedDshMemeRoot())
    this.recommendedId = options.recommendedId ?? DEFAULT_RECOMMENDED_MEME_PACK_ID
    this.externalService = options.externalService ?? (() => undefined)
    this.catalogClient = options.catalogClient ?? new MemeCatalogClient({ cacheDir: this.root })
    this.logger = options.logger
    this.reloadFromDisk()
    void this.cleanupStagingDirs().catch(() => {})
    void this.hydrateDiskCatalogCache()
  }

  private async hydrateDiskCatalogCache(): Promise<void> {
    if (this.catalog !== null) return
    const cached = await this.catalogClient.readDiskCache()
    if (!cached || this.catalog !== null || this.disposed) return
    this.catalog = cached.packs
    this.catalogCheckedAt = cached.checkedAt
    this.catalogCached = true
  }

  private async cleanupStagingDirs(): Promise<void> {
    if (!existsSync(this.root)) return
    const entries = await readdir(this.root, { withFileTypes: true }).catch(() => [])
    await Promise.all(
      entries
        .filter(entry => (entry.isDirectory() || entry.isFile()) && entry.name.startsWith(STAGING_PREFIX))
        .map(entry => rm(join(this.root, entry.name), { recursive: true, force: true }).catch(() => {})),
    )
  }

  private readCurrentPointer(): CurrentPackPointer | null {
    try {
      const raw = JSON.parse(readFileSync(join(this.root, CURRENT_MANIFEST), 'utf8')) as Partial<CurrentPackPointer>
      if (raw.schema !== 1 || typeof raw.dir !== 'string' || typeof raw.id !== 'string') return null
      if (!isDirectChildDir(this.root, raw.dir)) return null
      return {
        schema: 1,
        dir: raw.dir,
        id: raw.id,
        version: typeof raw.version === 'string' ? raw.version : '1.0.0',
        installedAt: typeof raw.installedAt === 'number' ? raw.installedAt : 0,
        ...(typeof raw.sha256 === 'string' ? { sha256: raw.sha256 } : {}),
      }
    } catch {
      return null
    }
  }

  reloadFromDisk(): void {
    this.currentDir = null
    this.installedPack = null
    this.localMemes = []
    const pointer = this.readCurrentPointer()
    if (pointer) {
      const targetDir = isDirectChildDir(this.root, pointer.dir)
      if (targetDir) {
        const loaded = readLocalMemeCatalog(targetDir)
        if (loaded && loaded.memes.length > 0) {
          this.currentDir = pointer.dir
          this.installedPack = loaded.meta
          this.localMemes = loaded.memes
        }
      }
    }
    const shared = readSharedDshMemePacks(this.sharedRoot)
    this.sharedPacks = shared.packs
    this.sharedMemes = shared.memes
    this.revision += 1
    this.notify()
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try { listener() } catch { /* 单个订阅者异常不影响其他订阅者 */ }
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private activeExternal(): DshMemeService | undefined {
    try { return validateDshMemeService(this.externalService(), this.logger) } catch { return undefined }
  }

  isManagedByExternal(): boolean {
    return this.activeExternal() !== undefined
  }

  private externalPacks(): ReturnType<DshMemeService['packs']> {
    const ext = this.activeExternal()
    if (!ext) return []
    try {
      const list = ext.packs()
      return Array.isArray(list) ? list : []
    } catch {
      return []
    }
  }

  available(): boolean {
    if (this.isManagedByExternal()) return this.externalPacks().length > 0
    return this.localMemes.length > 0 || this.sharedMemes.length > 0
  }

  promptSignature(): string {
    if (this.isManagedByExternal()) {
      const packs = this.externalPacks()
      return `dsh-meme:${packs.map(pack => `${pack.id}:${pack.count ?? ''}`).join(',')}`
    }
    return `local:${this.revision}`
  }

  promptSummary(): string {
    const ext = this.activeExternal()
    if (ext) {
      const signature = this.promptSignature()
      if (this.cachedExternalSummary?.signature === signature) return this.cachedExternalSummary.summary
      const packs = this.externalPacks()
      if (packs.length === 0) return ''
      const samples: Array<Pick<WhaleMeme, 'tag' | 'caption'>> = []
      for (const mood of MEME_MOODS) {
        try {
          const result = ext.search({ tag: mood, limit: 3 })
          for (const item of result.memes ?? []) {
            if (item.caption) samples.push({ tag: mood, caption: item.caption })
          }
        } catch { /* 单个分类探测失败继续处理其它分类 */ }
      }
      const names = packs.map(pack => pack.name || pack.id).slice(0, 4).join('、')
      const heading = packs.length > 4 ? `${names} 等 ${packs.length} 套（由 dsh-meme 管理）` : `${names}（由 dsh-meme 管理）`
      const totalCount = packs.reduce((sum, pack) => sum + (typeof pack.count === 'number' && pack.count > 0 ? pack.count : 0), 0)
      const summary = samples.length > 0
        ? buildMemePromptSummary(samples, heading, { totalCount, omitMoodCounts: true })
        : `当前可用图库：${heading}，可使用 happy / angry / sad / shy / confused / daily 情绪分类选图。`
      this.cachedExternalSummary = { signature, summary }
      return summary
    }
    if (this.localMemes.length > 0) {
      return buildMemePromptSummary(this.localMemes, this.installedPack?.name)
    }
    if (this.sharedMemes.length > 0) {
      const names = this.sharedPacks.map(pack => pack.name).slice(0, 3).join('、')
      return buildMemePromptSummary(this.sharedMemes, names || '本地共享图库')
    }
    return ''
  }

  pick(request: MemePickRequest): MemePickResult | null {
    const ext = this.activeExternal()
    if (ext) return this.pickFromExternal(ext, request)
    if (this.localMemes.length > 0) {
      const picked = pickMemeFromList(this.localMemes, request)
      return picked ? { path: picked.path, tag: picked.tag, caption: picked.caption, packId: picked.packId, source: 'local' } : null
    }
    if (this.sharedMemes.length > 0) {
      const picked = pickMemeFromList(this.sharedMemes, request)
      return picked ? { path: picked.path, tag: picked.tag, caption: picked.caption, packId: picked.packId, source: 'shared' } : null
    }
    return null
  }

  search(request: MemePickRequest): MemePickResult[] {
    if (!request.query?.trim() && !request.tag?.trim()) return []
    const ext = this.activeExternal()
    if (ext) return this.searchExternal(ext, request)
    const local = this.localMemes.length > 0
    return searchMemeList(local ? this.localMemes : this.sharedMemes, request, 12)
      .filter(item => isUsableImageFile(item.path))
      .map(({ path, tag, caption, packId }) => ({ path, tag, caption, packId, source: local ? 'local' : 'shared' }))
  }

  private searchExternal(ext: DshMemeService, request: MemePickRequest): MemePickResult[] {
    const excluded = new Set(request.excludePaths ?? [])
    const tag = String(request.tag ?? '').trim().toLowerCase()
    const query = String(request.query ?? '').trim()
    try {
      const found = ext.search({ ...(query ? { query } : {}), ...(tag ? { tag } : {}), limit: 12 })
      if (!found.ok) return []
      const valid = (found.memes ?? []).slice(0, 12).filter(item => isUsableImageFile(item.path))
      const fresh = excluded.size > 0 ? valid.filter(item => !excluded.has(item.path)) : valid
      const pool = fresh.length > 0 ? fresh : valid
      return pool.map(item => ({
        path: item.path, tag: normalizeMemeMood(item.tag, item.caption),
        caption: item.caption || tag || 'meme', packId: item.pack || 'dsh-meme', source: 'dsh-meme',
      }))
    } catch { return [] }
  }

  private pickFromExternal(ext: DshMemeService, request: MemePickRequest): MemePickResult | null {
    const top = this.searchExternal(ext, request).slice(0, 3)
    if (top.length) return top[Math.floor(Math.random() * top.length)]!
    const tag = String(request.tag ?? '').trim().toLowerCase()
    const query = String(request.query ?? '').trim()
    try {
      const picked = ext.pick({ ...(query ? { query } : {}), ...(tag ? { tag } : {}) })
      if (picked.ok && typeof picked.path === 'string' && isUsableImageFile(picked.path)) {
        return {
          path: picked.path,
          tag: normalizeMemeMood(picked.tag, picked.caption),
          caption: picked.caption || tag || 'meme',
          packId: picked.pack || 'dsh-meme',
          source: 'dsh-meme',
        }
      }
    } catch { /* 忽略外部挑图异常，返回 null 交由上层继续文字回复 */ }
    return null
  }

  private computeAvailableUpdate(): MemePackAvailableUpdate | null {
    if (!this.installedPack || !this.catalog) return null
    const latest = this.catalog.find(item => item.id === this.installedPack!.id)
    if (!latest) return null
    const changed = latest.version !== this.installedPack.version
      || (this.installedPack.sha256 !== undefined && latest.sha256 !== this.installedPack.sha256)
    if (!changed) return null
    return {
      packId: latest.id,
      version: latest.version,
      count: latest.count,
      currentVersion: this.installedPack.version,
    }
  }

  snapshot(): MemePacksSnapshot {
    const managedByExternal = this.isManagedByExternal()
    return {
      managedByExternal,
      externalPackCount: managedByExternal ? this.externalPacks().length : 0,
      recommendedId: this.recommendedId,
      maxZipBytes: this.catalogClient.maxZipBytes,
      installed: managedByExternal ? null : this.installedPack,
      sharedPacks: managedByExternal ? [] : this.sharedPacks,
      availableUpdate: managedByExternal ? null : this.computeAvailableUpdate(),
      catalog: this.catalog,
      catalogCheckedAt: this.catalogCheckedAt,
      catalogCached: this.catalogCached,
      catalogError: this.catalogError,
      job: this.job,
    }
  }

  async checkCatalog(signal?: AbortSignal, options?: FetchCatalogOptions): Promise<MemePacksSnapshot> {
    this.catalogError = null
    try {
      await prepareSpeechData(this.root)
      const result = await this.catalogClient.fetchCatalog(signal, options)
      this.catalog = result.packs
      this.catalogCheckedAt = result.checkedAt
      this.catalogCached = result.cached
    } catch (error) {
      const code = error instanceof TtsProviderError ? error.code : 'pack-offline'
      this.catalogError = code
      throw error instanceof TtsProviderError ? error : new TtsProviderError(code, 'Failed to fetch community meme catalog.', 502)
    }
    return this.snapshot()
  }

  /** 启动后台下载任务（供 HTTP 路由立刻返回 202 并由前端轮询进度） */
  startInstall(packId?: string): MemePacksSnapshot {
    if (this.isManagedByExternal()) {
      throw new TtsProviderError('pack-external-managed', 'Memes are currently managed by dsh-meme.', 409)
    }
    if (this.activeInstallController) {
      throw new TtsProviderError('pack-busy', 'Another meme pack installation is already in progress.', 409)
    }
    const targetId = (packId?.trim().toLowerCase() || this.recommendedId)
    const controller = new AbortController()
    this.activeInstallController = controller
    this.job = { status: 'installing', packId: targetId, received: 0, total: 0 }
    this.catalogError = null
    const task = this.runInstall(targetId, controller).catch(() => {})
    this.activeInstallPromise = task
    return this.snapshot()
  }

  /** 同步等待完成安装（供单元测试与脚本直接调用） */
  async install(packId?: string): Promise<MemePacksSnapshot> {
    if (this.isManagedByExternal()) {
      throw new TtsProviderError('pack-external-managed', 'Memes are currently managed by dsh-meme.', 409)
    }
    if (this.activeInstallController) {
      throw new TtsProviderError('pack-busy', 'Another meme pack installation is already in progress.', 409)
    }
    const targetId = (packId?.trim().toLowerCase() || this.recommendedId)
    const controller = new AbortController()
    this.activeInstallController = controller
    this.job = { status: 'installing', packId: targetId, received: 0, total: 0 }
    this.catalogError = null
    const task = this.runInstall(targetId, controller)
    this.activeInstallPromise = task.catch(() => {})
    await task
    return this.snapshot()
  }

  cancelInstall(): MemePacksSnapshot {
    if (this.activeInstallController) {
      this.activeInstallController.abort()
    }
    return this.snapshot()
  }

  private async runInstall(targetId: string, controller: AbortController): Promise<void> {
    const signal = controller.signal
    let stagingDir: string | null = null
    let archivePath: string | null = null
    try {
      await prepareSpeechData(this.root)
      await mkdir(this.root, { recursive: true })

      // 优先使用已拉取的目录；还没有时现场拉取一次
      let catalog = this.catalog
      if (!catalog || !catalog.some(item => item.id === targetId)) {
        const fetched = await this.catalogClient.fetchCatalog(signal)
        this.catalog = fetched.packs
        this.catalogCheckedAt = fetched.checkedAt
        this.catalogCached = fetched.cached
        catalog = fetched.packs
      }

      const entry = catalog.find(item => item.id === targetId)
      if (!entry) throw new TtsProviderError('pack-not-found', `Meme pack "${targetId}" was not found in the catalog.`, 404)
      if (entry.bytes !== undefined && entry.bytes > this.catalogClient.maxZipBytes) {
        throw new TtsProviderError('pack-too-large', 'Meme pack archive exceeds size limit.', 413)
      }

      archivePath = join(this.root, `${STAGING_PREFIX}${randomUUID()}.zip`)
      await this.catalogClient.downloadArchiveToFile(entry, archivePath, {
        signal,
        onProgress: (received, total) => {
          if (!signal.aborted && this.job.status === 'installing' && this.job.packId === targetId) {
            this.job = { status: 'installing', packId: targetId, received, total }
          }
        },
      })
      signal.throwIfAborted()

      stagingDir = join(this.root, `${STAGING_PREFIX}${randomUUID()}`)
      await mkdir(stagingDir, { recursive: true })
      const resolvedStaging = resolve(stagingDir)

      await extractSafeMemeZipFile(
        archivePath,
        async file => {
          signal.throwIfAborted()
          const dest = resolve(resolvedStaging, file.path)
          if (!dest.startsWith(resolvedStaging + sep)) {
            throw new TtsProviderError('pack-invalid', 'Extracted file escapes staging directory.', 400)
          }
          await mkdir(dirname(dest), { recursive: true })
          await writeFile(dest, file.data, { flag: 'wx', mode: 0o600 })
        },
        { maxZipBytes: this.catalogClient.maxZipBytes, signal },
      )
      await rm(archivePath, { force: true }).catch(() => {})
      archivePath = null

      let localCatalog
      try {
        localCatalog = buildLocalMemeCatalog(stagingDir, {
          id: entry.id,
          name: entry.name,
          version: entry.version,
          description: entry.description,
          maintainer: entry.maintainer,
          license: entry.license,
          ...(entry.homepage ? { homepage: entry.homepage } : {}),
          ...(entry.source ? { sourceUrl: entry.source } : {}),
          sha256: entry.sha256,
        })
      } catch (error) {
        throw new TtsProviderError('pack-invalid', error instanceof Error ? error.message : 'Invalid meme pack manifest.', 400)
      }

      if (localCatalog.memes.length === 0) {
        throw new TtsProviderError('pack-invalid', 'Meme pack contains no valid images.', 400)
      }

      // 写成纯 JSON 索引后移除 index.db，运行时彻底零 SQLite 句柄
      await writeAtomicJson(stagingDir, join(stagingDir, 'catalog.json'), localCatalog)
      await rm(join(stagingDir, 'index.db'), { force: true })
      signal.throwIfAborted()

      const finalDirName = `${entry.id}-${randomUUID().slice(0, 8)}`
      const finalDir = join(this.root, finalDirName)
      await renameWithRetry(stagingDir, finalDir)
      stagingDir = null

      const previousDir = this.currentDir
      const pointer: CurrentPackPointer = {
        schema: 1,
        dir: finalDirName,
        id: entry.id,
        version: entry.version,
        sha256: entry.sha256,
        installedAt: localCatalog.installedAt,
      }
      await writeAtomicJson(this.root, join(this.root, CURRENT_MANIFEST), pointer)

      this.reloadFromDisk()
      this.job = { status: 'idle' }

      // 原子切换完成后再清理旧版本目录
      if (previousDir && previousDir !== finalDirName) {
        const oldPath = isDirectChildDir(this.root, previousDir)
        if (oldPath) await rm(oldPath, { recursive: true, force: true }).catch(() => {
          this.logger?.warn?.(`dsh-xiaomi-tts: failed to clean previous meme pack dir ${previousDir}`)
        })
      }
    } catch (error) {
      if (archivePath) await rm(archivePath, { force: true }).catch(() => {})
      if (stagingDir) await rm(stagingDir, { recursive: true, force: true }).catch(() => {})
      if (signal.aborted) {
        this.job = { status: 'idle' }
        throw error
      }
      const code = error instanceof TtsProviderError ? error.code : 'pack-install-failed'
      this.job = { status: 'failed', packId: targetId, error: code }
      throw error instanceof TtsProviderError ? error : new TtsProviderError(code, 'Failed to install meme pack.', 500)
    } finally {
      if (archivePath) await rm(archivePath, { force: true }).catch(() => {})
      if (this.activeInstallController === controller) {
        this.activeInstallController = null
        this.activeInstallPromise = null
      }
    }
  }

  async remove(): Promise<MemePacksSnapshot> {
    if (this.activeInstallController) {
      throw new TtsProviderError('pack-busy', 'Cannot remove while a meme pack is installing.', 409)
    }
    const previousDir = this.currentDir
    await rm(join(this.root, CURRENT_MANIFEST), { force: true }).catch(() => {})
    if (previousDir) {
      const target = isDirectChildDir(this.root, previousDir)
      if (target) await rm(target, { recursive: true, force: true }).catch(() => {})
    }
    // 清理可能残余的未引用包目录（排除目录缓存文件）
    if (existsSync(this.root)) {
      const entries = readdirSync(this.root, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const target = isDirectChildDir(this.root, entry.name)
          if (target) await rm(target, { recursive: true, force: true }).catch(() => {})
        }
      }
    }
    this.job = { status: 'idle' }
    this.reloadFromDisk()
    return this.snapshot()
  }

  async waitForIdle(): Promise<void> {
    await this.activeInstallPromise
  }

  dispose(): void {
    this.disposed = true
    this.activeInstallController?.abort()
  }
}
