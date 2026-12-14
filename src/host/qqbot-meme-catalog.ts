import { createHash } from 'node:crypto'
import { open, readFile, rm, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import type { MemePackCatalogEntry } from '../types/meme-packs.js'
import { writeAtomicJson } from './atomic-json.js'
import { cancelResponseBody, enforceContentLengthLimit, readLimitedResponseText } from './http.js'
import { TtsProviderError } from './provider-error.js'
import { DEFAULT_MAX_ZIP_BYTES } from './qqbot-meme-zip.js'

const CATALOG_CACHE_FILE = 'catalog-cache.json'
const MAX_CATALOG_BYTES = 2 * 1024 * 1024
const DEFAULT_CATALOG_TIMEOUT_MS = 6000
export const DEFAULT_CATALOG_CACHE_TTL_MS = 60_000
export const DEFAULT_DOWNLOAD_IDLE_TIMEOUT_MS = 30_000
export const DEFAULT_DOWNLOAD_TIMEOUT_MS = 300_000
const MAX_REDIRECTS = 3
const PACK_ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/u
const SHA256_RE = /^[0-9a-f]{64}$/u
const GITHUB_RELEASE_RE = /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\//u
const GITHUB_RAW_PREFIX = 'https://raw.githubusercontent.com/'

export const DEFAULT_CATALOG_TIERS: readonly (readonly string[])[] = [
  [
    'https://raw.githubusercontent.com/yyh-001/dsh-meme-packs/main/catalog.json',
    'https://ghfast.top/https://raw.githubusercontent.com/yyh-001/dsh-meme-packs/main/catalog.json',
    'https://gh-proxy.com/https://raw.githubusercontent.com/yyh-001/dsh-meme-packs/main/catalog.json',
    'https://ghproxy.net/https://raw.githubusercontent.com/yyh-001/dsh-meme-packs/main/catalog.json',
  ],
  [
    'https://cdn.jsdelivr.net/gh/yyh-001/dsh-meme-packs@main/catalog.json',
    'https://cdn.jsdmirror.com/gh/yyh-001/dsh-meme-packs@main/catalog.json',
  ],
]

const GH_RELEASE_MIRROR_PREFIXES = ['https://ghfast.top/', 'https://gh-proxy.com/', 'https://ghproxy.net/'] as const

export interface CatalogFetchResult {
  packs: MemePackCatalogEntry[]
  checkedAt: number
  cached: boolean
}

export interface MemeCatalogClientOptions {
  cacheDir: string
  fetch?: typeof globalThis.fetch
  catalogTiers?: readonly (readonly string[])[]
  catalogTimeoutMs?: number
  catalogCacheTtlMs?: number
  downloadTimeoutMs?: number
  downloadIdleTimeoutMs?: number
  maxZipBytes?: number
  allowHttp?: boolean
  archiveMirrorUrls?: (archiveUrl: string, preferredMirror?: string | null) => readonly string[]
  now?: () => number
}

export interface FetchCatalogOptions {
  force?: boolean
}

export interface DownloadArchiveOptions {
  signal?: AbortSignal
  onProgress?: (received: number, total: number) => void
}

interface DiskCatalogCache {
  checkedAt: number
  packs: MemePackCatalogEntry[]
}

function isAllowedUrl(raw: string, allowHttp: boolean): boolean {
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'https:' || (allowHttp && parsed.protocol === 'http:')
  } catch {
    return false
  }
}

function cleanField(value: unknown, maxLength = 200): string {
  const text = typeof value === 'string' ? value.replace(/[\r\n\t]+/gu, ' ').trim() : ''
  return text.length > maxLength ? text.slice(0, maxLength) : text
}

/** 解析并筛选带完整 ZIP 链接与 sha256 的社区图库条目 */
export function parseMemeCatalog(raw: unknown, allowHttp = false): MemePackCatalogEntry[] {
  let list: unknown[]
  if (Array.isArray(raw)) {
    list = raw
  } else if (raw && typeof raw === 'object') {
    const record = raw as { schemaVersion?: unknown; packs?: unknown }
    if (record.schemaVersion !== undefined && record.schemaVersion !== 1) {
      throw new TtsProviderError('pack-invalid', `Unsupported catalog schemaVersion: ${String(record.schemaVersion)}`, 502)
    }
    if (!Array.isArray(record.packs)) {
      throw new TtsProviderError('pack-invalid', 'Catalog is missing packs array.', 502)
    }
    list = record.packs
  } else {
    throw new TtsProviderError('pack-invalid', 'Invalid catalog payload.', 502)
  }

  const packs: MemePackCatalogEntry[] = []
  const seen = new Set<string>()
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const entry = item as Record<string, unknown>
    const id = cleanField(entry.id, 40).toLowerCase()
    const name = cleanField(entry.name, 80)
    const archiveUrl = cleanField(entry.archiveUrl, 500)
    const sha256 = cleanField(entry.sha256, 64).toLowerCase()
    if (!PACK_ID_RE.test(id) || seen.has(id) || !name) continue
    if (!isAllowedUrl(archiveUrl, allowHttp) || !SHA256_RE.test(sha256)) continue
    seen.add(id)

    const preview = cleanField(entry.preview, 500)
    const homepage = cleanField(entry.homepage, 500)
    const source = cleanField(entry.source, 500)
    const keywords = Array.isArray(entry.keywords)
      ? entry.keywords.map(word => cleanField(word, 40)).filter(Boolean).slice(0, 16)
      : undefined
    const rawCount = Number(entry.count)
    const rawBytes = Number(entry.bytes)
    packs.push({
      id,
      name,
      version: cleanField(entry.version, 40) || '1.0.0',
      description: cleanField(entry.description, 240),
      count: Number.isFinite(rawCount) && rawCount >= 0 ? Math.floor(rawCount) : 0,
      ...(Number.isFinite(rawBytes) && rawBytes > 0 ? { bytes: Math.floor(rawBytes) } : {}),
      maintainer: cleanField(entry.maintainer, 80) || cleanField(entry.author, 80),
      license: cleanField(entry.license, 60),
      archiveUrl,
      sha256,
      ...(homepage && isAllowedUrl(homepage, allowHttp) ? { homepage } : {}),
      ...(source && isAllowedUrl(source, allowHttp) ? { source } : {}),
      ...(preview && isAllowedUrl(preview, allowHttp) ? { preview } : {}),
      ...(keywords && keywords.length > 0 ? { keywords } : {}),
    })
  }
  return packs
}

/** 从胜出的目录源或下载源提取 Release 镜像偏好（空字符串代表直连 GitHub 优先） */
export function extractReleaseMirrorPreference(sourceUrl: string): string | null {
  for (const prefix of GH_RELEASE_MIRROR_PREFIXES) {
    if (sourceUrl.startsWith(prefix)) return prefix
  }
  if (sourceUrl.startsWith(GITHUB_RAW_PREFIX) || GITHUB_RELEASE_RE.test(sourceUrl)) return ''
  return null
}

export function defaultArchiveMirrorUrls(archiveUrl: string, preferredMirror?: string | null): readonly string[] {
  if (!GITHUB_RELEASE_RE.test(archiveUrl)) return [archiveUrl]
  if (preferredMirror === '') {
    return [archiveUrl, ...GH_RELEASE_MIRROR_PREFIXES.map(prefix => `${prefix}${archiveUrl}`)]
  }
  if (preferredMirror && (GH_RELEASE_MIRROR_PREFIXES as readonly string[]).includes(preferredMirror)) {
    const rest = GH_RELEASE_MIRROR_PREFIXES.filter(prefix => prefix !== preferredMirror)
    return [`${preferredMirror}${archiveUrl}`, ...rest.map(prefix => `${prefix}${archiveUrl}`), archiveUrl]
  }
  return [...GH_RELEASE_MIRROR_PREFIXES.map(prefix => `${prefix}${archiveUrl}`), archiveUrl]
}

async function fetchFollowingSafeRedirects(
  fetchImpl: typeof globalThis.fetch,
  initialUrl: string,
  allowHttp: boolean,
  signal: AbortSignal,
): Promise<Response> {
  let current = initialUrl
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isAllowedUrl(current, allowHttp)) {
      throw new TtsProviderError('pack-invalid', 'Disallowed redirect protocol.', 502)
    }
    const response = await fetchImpl(current, {
      method: 'GET',
      redirect: 'manual',
      headers: { accept: 'application/json, application/zip, application/octet-stream, */*' },
      signal,
    })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (response.body) cancelResponseBody(response.body)
      if (!location || hop === MAX_REDIRECTS) {
        throw new TtsProviderError('pack-offline', 'Too many redirects while downloading pack.', 502)
      }
      current = new URL(location, current).href
      continue
    }
    return response
  }
  throw new TtsProviderError('pack-offline', 'Too many redirects while downloading pack.', 502)
}

interface TransferTimeout {
  signal: AbortSignal
  touch(): void
  dispose(): void
}

function createTransferTimeout(
  externalSignal: AbortSignal | undefined,
  idleTimeoutMs: number,
  totalTimeoutMs: number,
): TransferTimeout {
  const controller = new AbortController()
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let totalTimer: ReturnType<typeof setTimeout> | undefined

  const abortWith = (reason: unknown): void => {
    if (!controller.signal.aborted) controller.abort(reason)
  }
  const onExternalAbort = (): void => { abortWith(externalSignal?.reason) }

  if (externalSignal) {
    if (externalSignal.aborted) abortWith(externalSignal.reason)
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true })
  }

  if (totalTimeoutMs > 0 && !controller.signal.aborted) {
    totalTimer = setTimeout(() => {
      abortWith(new DOMException('Download timed out.', 'TimeoutError'))
    }, totalTimeoutMs)
    totalTimer.unref?.()
  }

  const touch = (): void => {
    if (idleTimer !== undefined) clearTimeout(idleTimer)
    if (idleTimeoutMs <= 0 || controller.signal.aborted) return
    idleTimer = setTimeout(() => {
      abortWith(new DOMException('Download stalled.', 'TimeoutError'))
    }, idleTimeoutMs)
    idleTimer.unref?.()
  }

  touch()

  return {
    signal: controller.signal,
    touch,
    dispose() {
      if (idleTimer !== undefined) { clearTimeout(idleTimer); idleTimer = undefined }
      if (totalTimer !== undefined) { clearTimeout(totalTimer); totalTimer = undefined }
      externalSignal?.removeEventListener('abort', onExternalAbort)
    },
  }
}

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => { reject(signal.reason ?? new DOMException('Aborted', 'AbortError')) }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      value => { signal.removeEventListener('abort', onAbort); resolve(value) },
      error => { signal.removeEventListener('abort', onAbort); reject(error) },
    )
  })
}

async function writeFullBuffer(handle: FileHandle, chunk: Buffer): Promise<void> {
  let offset = 0
  while (offset < chunk.byteLength) {
    const { bytesWritten } = await handle.write(chunk, offset, chunk.byteLength - offset)
    if (bytesWritten <= 0) throw new Error('Short write while saving meme pack archive.')
    offset += bytesWritten
  }
}

export class MemeCatalogClient {
  readonly maxZipBytes: number
  private readonly cacheDir: string
  private readonly fetchImpl: typeof globalThis.fetch
  private readonly catalogTiers: readonly (readonly string[])[]
  private readonly catalogTimeoutMs: number
  private readonly catalogCacheTtlMs: number
  private readonly downloadTimeoutMs: number
  private readonly downloadIdleTimeoutMs: number
  private readonly allowHttp: boolean
  private readonly archiveMirrorUrls: (archiveUrl: string, preferredMirror?: string | null) => readonly string[]
  private readonly now: () => number

  private memoryCache: { packs: MemePackCatalogEntry[]; checkedAt: number } | null = null
  private inflightCatalog: Promise<CatalogFetchResult> | null = null
  private preferredReleaseMirror: string | null = null

  constructor(options: MemeCatalogClientOptions) {
    this.cacheDir = options.cacheDir
    this.fetchImpl = options.fetch ?? globalThis.fetch
    this.catalogTiers = options.catalogTiers ?? DEFAULT_CATALOG_TIERS
    this.catalogTimeoutMs = options.catalogTimeoutMs ?? DEFAULT_CATALOG_TIMEOUT_MS
    this.catalogCacheTtlMs = options.catalogCacheTtlMs ?? DEFAULT_CATALOG_CACHE_TTL_MS
    this.downloadTimeoutMs = options.downloadTimeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS
    this.downloadIdleTimeoutMs = options.downloadIdleTimeoutMs ?? DEFAULT_DOWNLOAD_IDLE_TIMEOUT_MS
    this.maxZipBytes = options.maxZipBytes ?? DEFAULT_MAX_ZIP_BYTES
    this.allowHttp = options.allowHttp === true
    this.archiveMirrorUrls = options.archiveMirrorUrls ?? defaultArchiveMirrorUrls
    this.now = options.now ?? Date.now
  }

  getPreferredReleaseMirror(): string | null {
    return this.preferredReleaseMirror
  }

  async readDiskCache(): Promise<CatalogFetchResult | null> {
    try {
      const raw = JSON.parse(await readFile(join(this.cacheDir, CATALOG_CACHE_FILE), 'utf8')) as Partial<DiskCatalogCache>
      if (typeof raw.checkedAt !== 'number' || !Array.isArray(raw.packs)) return null
      const packs = parseMemeCatalog(raw.packs, this.allowHttp)
      if (packs.length === 0) return null
      return { packs, checkedAt: raw.checkedAt, cached: true }
    } catch {
      return null
    }
  }

  private async writeDiskCache(packs: MemePackCatalogEntry[], checkedAt: number): Promise<void> {
    try {
      await writeAtomicJson(this.cacheDir, join(this.cacheDir, CATALOG_CACHE_FILE), { checkedAt, packs })
    } catch {
      /* 写目录缓存失败不影响主流程 */
    }
  }

  private async fetchSingleCatalog(
    url: string,
    bustCache: boolean,
    signal?: AbortSignal,
  ): Promise<{ packs: MemePackCatalogEntry[]; sourceUrl: string }> {
    const target = bustCache ? `${url}${url.includes('?') ? '&' : '?'}t=${this.now()}` : url
    const timeout = AbortSignal.timeout(this.catalogTimeoutMs)
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
    const response = await fetchFollowingSafeRedirects(this.fetchImpl, target, this.allowHttp, combined)
    if (!response.ok) {
      if (response.body) cancelResponseBody(response.body)
      throw new TtsProviderError('pack-offline', `Catalog request failed (${response.status}).`, 502)
    }
    enforceContentLengthLimit(response, MAX_CATALOG_BYTES, () => new TtsProviderError('pack-too-large', 'Catalog response too large.', 413))
    const text = await readLimitedResponseText(response, MAX_CATALOG_BYTES)
    const packs = parseMemeCatalog(JSON.parse(text) as unknown, this.allowHttp)
    if (packs.length === 0) throw new TtsProviderError('pack-invalid', 'Catalog has no installable ZIP packs.', 502)
    return { packs, sourceUrl: url }
  }

  private async runNetworkCatalogFetch(): Promise<CatalogFetchResult> {
    let lastError: unknown
    for (let tierIndex = 0; tierIndex < this.catalogTiers.length; tierIndex += 1) {
      const tier = this.catalogTiers[tierIndex]
      if (!tier || tier.length === 0) continue
      const bustCache = tierIndex === 0
      const raceController = new AbortController()
      try {
        const winner = await Promise.any(tier.map(url => this.fetchSingleCatalog(url, bustCache, raceController.signal)))
        raceController.abort()
        const checkedAt = this.now()
        this.preferredReleaseMirror = extractReleaseMirrorPreference(winner.sourceUrl)
        this.memoryCache = { packs: winner.packs, checkedAt }
        await this.writeDiskCache(winner.packs, checkedAt)
        return { packs: winner.packs, checkedAt, cached: false }
      } catch (error) {
        raceController.abort()
        lastError = error
      }
    }

    const cached = await this.readDiskCache()
    if (cached) return cached
    if (lastError instanceof AggregateError) {
      const first = lastError.errors.find(item => item instanceof TtsProviderError)
      if (first) throw first
    }
    if (lastError instanceof TtsProviderError) throw lastError
    throw new TtsProviderError('pack-offline', 'Unable to reach the community meme catalog.', 502)
  }

  /** 分层竞速拉取社区图库目录：具备短时内存缓存与并发去重，全源不可达时退回磁盘缓存 */
  async fetchCatalog(signal?: AbortSignal, options: FetchCatalogOptions = {}): Promise<CatalogFetchResult> {
    signal?.throwIfAborted()
    if (!options.force && this.catalogCacheTtlMs > 0 && this.memoryCache) {
      const age = this.now() - this.memoryCache.checkedAt
      if (age >= 0 && age < this.catalogCacheTtlMs) {
        return { packs: this.memoryCache.packs, checkedAt: this.memoryCache.checkedAt, cached: true }
      }
    }
    if (!options.force && this.inflightCatalog) {
      return raceWithSignal(this.inflightCatalog, signal)
    }

    const task = this.runNetworkCatalogFetch()
    this.inflightCatalog = task
    const clearInflight = (): void => {
      if (this.inflightCatalog === task) this.inflightCatalog = null
    }
    void task.then(clearInflight, clearInflight)
    return raceWithSignal(task, signal)
  }

  private rememberArchiveMirror(url: string): void {
    const preference = extractReleaseMirrorPreference(url)
    if (preference !== null) this.preferredReleaseMirror = preference
  }

  private createTooLargeError(): TtsProviderError {
    return new TtsProviderError('pack-too-large', 'Meme pack archive exceeds size limit.', 413)
  }

  private assertEntrySizeWithinLimit(entry: Pick<MemePackCatalogEntry, 'bytes'>): void {
    if (entry.bytes !== undefined && entry.bytes > this.maxZipBytes) {
      throw this.createTooLargeError()
    }
  }

  /** 按胜出镜像优先顺序流式下载表情包 ZIP 到临时文件，边写边校验体积上限与 sha256 */
  async downloadArchiveToFile(
    entry: Pick<MemePackCatalogEntry, 'archiveUrl' | 'sha256' | 'bytes'>,
    targetPath: string,
    options: DownloadArchiveOptions = {},
  ): Promise<{ bytes: number }> {
    this.assertEntrySizeWithinLimit(entry)
    const candidates = this.archiveMirrorUrls(entry.archiveUrl, this.preferredReleaseMirror)
    let sawIntegrityMismatch = false
    let sawTooLarge = false

    for (const url of candidates) {
      options.signal?.throwIfAborted()
      const transfer = createTransferTimeout(options.signal, this.downloadIdleTimeoutMs, this.downloadTimeoutMs)
      try {
        const response = await fetchFollowingSafeRedirects(this.fetchImpl, url, this.allowHttp, transfer.signal)
        if (!response.ok) {
          if (response.body) cancelResponseBody(response.body)
          continue
        }
        transfer.touch()
        const tooLargeError = (): TtsProviderError => this.createTooLargeError()
        enforceContentLengthLimit(response, this.maxZipBytes, tooLargeError)
        const declared = response.headers.get('content-length')
        const declaredTotal = declared && /^\d+$/u.test(declared) ? Number(declared) : 0
        const effectiveTotal = declaredTotal > 0 ? declaredTotal : (entry.bytes ?? 0)
        const bytes = await this.streamAndVerifyZipToFile(
          response,
          targetPath,
          effectiveTotal,
          entry.sha256,
          tooLargeError,
          transfer,
          options.onProgress,
        )
        this.rememberArchiveMirror(url)
        return { bytes }
      } catch (error) {
        await rm(targetPath, { force: true }).catch(() => {})
        if (options.signal?.aborted) throw error
        if (error instanceof TtsProviderError && error.code === 'pack-integrity-mismatch') {
          sawIntegrityMismatch = true
          continue
        }
        if (error instanceof TtsProviderError && error.code === 'pack-too-large') {
          sawTooLarge = true
          continue
        }
      } finally {
        transfer.dispose()
      }
    }

    if (sawTooLarge) throw this.createTooLargeError()
    if (sawIntegrityMismatch) throw new TtsProviderError('pack-integrity-mismatch', 'Downloaded meme pack failed SHA-256 verification.', 502)
    throw new TtsProviderError('pack-offline', 'Failed to download meme pack from all mirrors.', 502)
  }

  /** 按镜像顺序下载表情包 ZIP 到内存 Buffer（保留供轻量调用与单元测试） */
  async downloadArchive(
    entry: Pick<MemePackCatalogEntry, 'archiveUrl' | 'sha256' | 'bytes'>,
    options: DownloadArchiveOptions = {},
  ): Promise<Buffer> {
    this.assertEntrySizeWithinLimit(entry)
    const candidates = this.archiveMirrorUrls(entry.archiveUrl, this.preferredReleaseMirror)
    let sawIntegrityMismatch = false
    let sawTooLarge = false

    for (const url of candidates) {
      options.signal?.throwIfAborted()
      const transfer = createTransferTimeout(options.signal, this.downloadIdleTimeoutMs, this.downloadTimeoutMs)
      try {
        const response = await fetchFollowingSafeRedirects(this.fetchImpl, url, this.allowHttp, transfer.signal)
        if (!response.ok) {
          if (response.body) cancelResponseBody(response.body)
          continue
        }
        transfer.touch()
        const tooLargeError = (): TtsProviderError => this.createTooLargeError()
        enforceContentLengthLimit(response, this.maxZipBytes, tooLargeError)
        const declared = response.headers.get('content-length')
        const declaredTotal = declared && /^\d+$/u.test(declared) ? Number(declared) : 0
        const effectiveTotal = declaredTotal > 0 ? declaredTotal : (entry.bytes ?? 0)
        const buffer = await this.readAndVerifyZip(response, effectiveTotal, entry.sha256, tooLargeError, transfer, options.onProgress)
        this.rememberArchiveMirror(url)
        return buffer
      } catch (error) {
        if (options.signal?.aborted) throw error
        if (error instanceof TtsProviderError && error.code === 'pack-integrity-mismatch') {
          sawIntegrityMismatch = true
          continue
        }
        if (error instanceof TtsProviderError && error.code === 'pack-too-large') {
          sawTooLarge = true
          continue
        }
      } finally {
        transfer.dispose()
      }
    }

    if (sawTooLarge) throw this.createTooLargeError()
    if (sawIntegrityMismatch) throw new TtsProviderError('pack-integrity-mismatch', 'Downloaded meme pack failed SHA-256 verification.', 502)
    throw new TtsProviderError('pack-offline', 'Failed to download meme pack from all mirrors.', 502)
  }

  private async streamAndVerifyZipToFile(
    response: Response,
    targetPath: string,
    effectiveTotal: number,
    expectedSha256: string,
    tooLargeError: () => TtsProviderError,
    transfer: TransferTimeout,
    onProgress?: (received: number, total: number) => void,
  ): Promise<number> {
    const hash = createHash('sha256')
    const fileHandle = await open(targetPath, 'w', 0o600)
    try {
      if (!response.body) {
        const bytes = Buffer.from(await raceWithSignal(response.arrayBuffer(), transfer.signal))
        transfer.touch()
        if (bytes.byteLength > this.maxZipBytes) throw tooLargeError()
        hash.update(bytes)
        await writeFullBuffer(fileHandle, bytes)
        onProgress?.(bytes.byteLength, effectiveTotal || bytes.byteLength)
        if (hash.digest('hex') !== expectedSha256) {
          throw new TtsProviderError('pack-integrity-mismatch', 'SHA-256 checksum mismatch.', 502)
        }
        return bytes.byteLength
      }

      const reader = response.body.getReader()
      let received = 0
      let completed = false
      try {
        for (;;) {
          const step = await raceWithSignal(reader.read(), transfer.signal)
          if (step.done) { completed = true; break }
          if (!step.value) continue
          transfer.touch()
          const chunk = Buffer.from(step.value)
          received += chunk.byteLength
          if (received > this.maxZipBytes) {
            cancelResponseBody(reader)
            throw tooLargeError()
          }
          hash.update(chunk)
          await writeFullBuffer(fileHandle, chunk)
          onProgress?.(received, effectiveTotal)
        }
      } finally {
        if (!completed) cancelResponseBody(reader)
        reader.releaseLock()
      }

      if (hash.digest('hex') !== expectedSha256) {
        throw new TtsProviderError('pack-integrity-mismatch', 'SHA-256 checksum mismatch.', 502)
      }
      return received
    } finally {
      await fileHandle.close().catch(() => {})
    }
  }

  private async readAndVerifyZip(
    response: Response,
    effectiveTotal: number,
    expectedSha256: string,
    tooLargeError: () => TtsProviderError,
    transfer: TransferTimeout,
    onProgress?: (received: number, total: number) => void,
  ): Promise<Buffer> {
    const hash = createHash('sha256')
    if (!response.body) {
      const bytes = Buffer.from(await raceWithSignal(response.arrayBuffer(), transfer.signal))
      transfer.touch()
      if (bytes.byteLength > this.maxZipBytes) throw tooLargeError()
      hash.update(bytes)
      onProgress?.(bytes.byteLength, effectiveTotal || bytes.byteLength)
      if (hash.digest('hex') !== expectedSha256) {
        throw new TtsProviderError('pack-integrity-mismatch', 'SHA-256 checksum mismatch.', 502)
      }
      return bytes
    }

    const reader = response.body.getReader()
    const chunks: Buffer[] = []
    let received = 0
    let completed = false
    try {
      for (;;) {
        const step = await raceWithSignal(reader.read(), transfer.signal)
        if (step.done) { completed = true; break }
        if (!step.value) continue
        transfer.touch()
        const chunk = Buffer.from(step.value)
        received += chunk.byteLength
        if (received > this.maxZipBytes) {
          cancelResponseBody(reader)
          throw tooLargeError()
        }
        hash.update(chunk)
        chunks.push(chunk)
        onProgress?.(received, effectiveTotal)
      }
    } finally {
      if (!completed) cancelResponseBody(reader)
      reader.releaseLock()
    }

    if (hash.digest('hex') !== expectedSha256) {
      throw new TtsProviderError('pack-integrity-mismatch', 'SHA-256 checksum mismatch.', 502)
    }
    return Buffer.concat(chunks, received)
  }
}
