import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { InstalledMemePack, MemeMood, WhaleMeme } from '../types/meme-packs.js'
import { isAllowedMemeExtension, normalizeMemeMood } from './qqbot-meme-moods.js'

export interface LocalMemeCatalogEntry {
  id: string
  tag: MemeMood
  fineTag: string
  caption: string
  keywords: string
  relPath: string
}

export interface LocalMemeCatalog {
  schema: 1
  id: string
  name: string
  version: string
  description: string
  maintainer: string
  license: string
  homepage?: string
  sourceUrl?: string
  installedAt: number
  sha256?: string
  memes: LocalMemeCatalogEntry[]
}

interface RawPackManifest {
  id?: unknown
  name?: unknown
  version?: unknown
  description?: unknown
  maintainer?: unknown
  author?: unknown
  license?: unknown
  homepage?: unknown
  source?: unknown
}

function readPackManifest(packDir: string): RawPackManifest {
  try {
    const raw = JSON.parse(readFileSync(join(packDir, 'manifest.json'), 'utf8')) as unknown
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as RawPackManifest : {}
  } catch {
    return {}
  }
}

function cleanText(value: unknown, maxLength = 200): string {
  const text = typeof value === 'string' ? value.replace(/[\r\n\t]+/gu, ' ').trim() : ''
  return text.length > maxLength ? text.slice(0, maxLength) : text
}

function cleanHttpUrl(value: unknown, maxLength = 500): string {
  const text = cleanText(value, maxLength)
  if (!text) return ''
  try {
    const parsed = new URL(text)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? text : ''
  } catch {
    return ''
  }
}

function resolveContainedFile(packDir: string, rawPath: string): { absPath: string; relPath: string } | null {
  const cleaned = rawPath.replaceAll('\\', '/').trim()
  if (!cleaned || cleaned.includes('\0') || isAbsolute(cleaned)) return null
  const root = resolve(packDir)
  const target = resolve(root, cleaned)
  if (!target.startsWith(root + sep)) return null
  if (!isAllowedMemeExtension(target)) return null
  try {
    if (!statSync(target).isFile()) return null
  } catch {
    return null
  }
  const relPath = relative(root, target).split(sep).join('/')
  return { absPath: target, relPath }
}

/** 仅短开短关只读 SQLite，把 index.db 转换为纯 JSON 条目，避免 Windows 文件句柄锁死 */
function readEntriesFromSqlite(packDir: string): LocalMemeCatalogEntry[] {
  const dbPath = join(packDir, 'index.db')
  if (!existsSync(dbPath)) return []
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const columns = new Set(
      (db.prepare('PRAGMA table_info(memes)').all() as Array<{ name?: unknown }>)
        .map(row => typeof row.name === 'string' ? row.name : ''),
    )
    if (!columns.has('path')) return []
    const selectCaption = columns.has('caption') ? "COALESCE(caption, '')" : "''"
    const selectKeywords = columns.has('keywords') ? "COALESCE(keywords, '')" : "''"
    const selectTag = columns.has('tag') ? "COALESCE(tag, '')" : "''"
    const selectFileName = columns.has('file_name') ? "COALESCE(file_name, '')" : "''"
    const selectUseWhen = columns.has('use_when') ? "COALESCE(use_when, '')" : "''"
    const sql = `SELECT path, ${selectTag} AS tag, ${selectFileName} AS file_name, ${selectCaption} AS caption, ${selectKeywords} AS keywords, ${selectUseWhen} AS use_when FROM memes`
    const rows = db.prepare(sql).all() as Array<Record<string, unknown>>
    const entries: LocalMemeCatalogEntry[] = []
    const seen = new Set<string>()
    for (const row of rows) {
      const resolved = resolveContainedFile(packDir, typeof row.path === 'string' ? row.path : '')
      if (!resolved || seen.has(resolved.relPath)) continue
      seen.add(resolved.relPath)
      const fineTag = cleanText(row.tag, 40).toLowerCase() || 'daily'
      const fallbackName = basename(resolved.relPath, extname(resolved.relPath))
      const caption = cleanText(row.caption, 160) || cleanText(row.file_name, 160) || fallbackName
      const keywords = [cleanText(row.keywords, 160), cleanText(row.use_when, 120)].filter(Boolean).join(' ')
      const tag = normalizeMemeMood(fineTag, `${caption} ${keywords}`)
      entries.push({ id: `${entries.length + 1}`, tag, fineTag, caption, keywords, relPath: resolved.relPath })
    }
    return entries
  } catch {
    return []
  } finally {
    try { db?.close() } catch { /* 忽略只读句柄关闭异常 */ }
  }
}

/** 没有 index.db 时按 memes/<tag>/<file> 目录兜底扫描 */
function scanEntriesFromDirectory(packDir: string): LocalMemeCatalogEntry[] {
  const memesDir = join(packDir, 'memes')
  if (!existsSync(memesDir)) return []
  const entries: LocalMemeCatalogEntry[] = []
  const walk = (dir: string, currentTag: string): void => {
    let items
    try { items = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const item of items) {
      const full = join(dir, item.name)
      if (item.isDirectory()) {
        walk(full, currentTag || item.name.toLowerCase())
      } else if (item.isFile() && isAllowedMemeExtension(item.name)) {
        const relPath = relative(resolve(packDir), resolve(full)).split(sep).join('/')
        const fineTag = currentTag || 'daily'
        const caption = cleanText(basename(item.name, extname(item.name)), 160)
        const tag = normalizeMemeMood(fineTag, caption)
        entries.push({ id: `${entries.length + 1}`, tag, fineTag, caption, keywords: '', relPath })
      }
    }
  }
  walk(memesDir, '')
  return entries
}

export interface BuildCatalogMeta {
  id: string
  name?: string
  version?: string
  description?: string
  maintainer?: string
  license?: string
  homepage?: string
  sourceUrl?: string
  sha256?: string
  installedAt?: number
}

/** 将解包后的社区表情包转换为纯 JSON 索引目录 */
export function buildLocalMemeCatalog(packDir: string, meta: BuildCatalogMeta): LocalMemeCatalog {
  const manifest = readPackManifest(packDir)
  const manifestId = cleanText(manifest.id, 60)
  if (manifestId && manifestId !== meta.id) {
    throw new Error(`Pack manifest id (${manifestId}) does not match expected id (${meta.id}).`)
  }
  const fromSqlite = readEntriesFromSqlite(packDir)
  const memes = fromSqlite.length > 0 ? fromSqlite : scanEntriesFromDirectory(packDir)
  const homepage = cleanHttpUrl(meta.homepage) || cleanHttpUrl(manifest.homepage)
  const sourceUrl = cleanHttpUrl(meta.sourceUrl) || cleanHttpUrl(manifest.source)
  return {
    schema: 1,
    id: meta.id,
    name: cleanText(meta.name, 80) || cleanText(manifest.name, 80) || meta.id,
    version: cleanText(meta.version, 40) || cleanText(manifest.version, 40) || '1.0.0',
    description: cleanText(meta.description, 240) || cleanText(manifest.description, 240),
    maintainer: cleanText(meta.maintainer, 80) || cleanText(manifest.maintainer, 80) || cleanText(manifest.author, 80),
    license: cleanText(meta.license, 60) || cleanText(manifest.license, 60),
    ...(homepage ? { homepage } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    installedAt: meta.installedAt ?? Date.now(),
    ...(meta.sha256 ? { sha256: meta.sha256 } : {}),
    memes,
  }
}

/** 从已转换的本地 JSON 索引读取表情列表，全程不触碰 SQLite */
export function readLocalMemeCatalog(packDir: string): { meta: InstalledMemePack; memes: WhaleMeme[] } | null {
  try {
    const raw = JSON.parse(readFileSync(join(packDir, 'catalog.json'), 'utf8')) as Partial<LocalMemeCatalog>
    if (raw.schema !== 1 || typeof raw.id !== 'string' || !Array.isArray(raw.memes)) return null
    const root = resolve(packDir)
    const memes: WhaleMeme[] = []
    for (const entry of raw.memes) {
      if (!entry || typeof entry.relPath !== 'string') continue
      const target = resolve(root, entry.relPath)
      if (!target.startsWith(root + sep) || !isAllowedMemeExtension(target)) continue
      try { if (!statSync(target).isFile()) continue } catch { continue }
      memes.push({
        id: String(entry.id || memes.length + 1),
        tag: normalizeMemeMood(entry.tag, entry.caption),
        fineTag: typeof entry.fineTag === 'string' && entry.fineTag ? entry.fineTag : entry.tag,
        caption: cleanText(entry.caption, 160) || basename(target, extname(target)),
        keywords: cleanText(entry.keywords, 160),
        path: target,
        packId: raw.id,
      })
    }
    const homepage = cleanHttpUrl(raw.homepage)
    const sourceUrl = cleanHttpUrl(raw.sourceUrl)
    const meta: InstalledMemePack = {
      id: raw.id,
      name: cleanText(raw.name, 80) || raw.id,
      version: cleanText(raw.version, 40) || '1.0.0',
      description: cleanText(raw.description, 240),
      count: memes.length,
      maintainer: cleanText(raw.maintainer, 80),
      license: cleanText(raw.license, 60),
      ...(homepage ? { homepage } : {}),
      ...(sourceUrl ? { sourceUrl } : {}),
      installedAt: typeof raw.installedAt === 'number' && Number.isFinite(raw.installedAt) ? raw.installedAt : 0,
      source: 'local',
      ...(typeof raw.sha256 === 'string' && raw.sha256 ? { sha256: raw.sha256 } : {}),
    }
    return { meta, memes }
  } catch {
    return null
  }
}

/** 只读扫描 ~/.dsh/meme-packs 里的已有社区图库（绝不写入或修改其中的文件） */
export function readSharedDshMemePacks(sharedRoot: string): { packs: InstalledMemePack[]; memes: WhaleMeme[] } {
  if (!existsSync(sharedRoot)) return { packs: [], memes: [] }
  const packs: InstalledMemePack[] = []
  const memes: WhaleMeme[] = []
  let dirs
  try { dirs = readdirSync(sharedRoot, { withFileTypes: true }) } catch { return { packs: [], memes: [] } }
  for (const entry of dirs) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const packDir = join(sharedRoot, entry.name)
    if (!existsSync(join(packDir, 'index.db'))) continue
    try {
      const manifest = readPackManifest(packDir)
      const items = readEntriesFromSqlite(packDir)
      if (items.length === 0) continue
      const root = resolve(packDir)
      const packMemes: WhaleMeme[] = []
      for (const item of items) {
        packMemes.push({
          id: `${entry.name}:${item.id}`,
          tag: item.tag,
          fineTag: item.fineTag,
          caption: item.caption,
          keywords: item.keywords,
          path: resolve(root, item.relPath),
          packId: entry.name,
        })
      }
      const homepage = cleanHttpUrl(manifest.homepage)
      const sourceUrl = cleanHttpUrl(manifest.source)
      packs.push({
        id: entry.name,
        name: cleanText(manifest.name, 80) || entry.name,
        version: cleanText(manifest.version, 40) || '1.0.0',
        description: cleanText(manifest.description, 240),
        count: packMemes.length,
        maintainer: cleanText(manifest.maintainer, 80) || cleanText(manifest.author, 80),
        license: cleanText(manifest.license, 60),
        ...(homepage ? { homepage } : {}),
        ...(sourceUrl ? { sourceUrl } : {}),
        installedAt: 0,
        source: 'shared',
      })
      memes.push(...packMemes)
    } catch {
      /* 单个损坏的共享目录不影响其它目录 */
    }
  }
  return { packs, memes }
}
