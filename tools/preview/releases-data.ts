import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import type { PreviewLocale } from './preview-copy.js'

export type MarkdownRoot = ReturnType<typeof fromMarkdown>
export type MarkdownBlockNode = MarkdownRoot['children'][number]

export interface MarkdownGenericNode {
  type: string
  value?: string
  url?: string
  lang?: string | null
  ordered?: boolean | null
  depth?: number
  children?: MarkdownGenericNode[]
}

export const GITHUB_REPO = 'ppy-web/dsh-plugin-xiaomi-mimo-tts'
export const GITHUB_RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=100`
export const GITHUB_RELEASES_URL = `https://github.com/${GITHUB_REPO}/releases`

export interface RawGitHubAsset {
  name?: unknown
  size?: unknown
  browser_download_url?: unknown
}

export interface RawGitHubRelease {
  id?: unknown
  tag_name?: unknown
  name?: unknown
  body?: unknown
  published_at?: unknown
  created_at?: unknown
  prerelease?: unknown
  draft?: unknown
  html_url?: unknown
  assets?: unknown
}

export interface ReleaseAsset {
  name: string
  size: number
  downloadUrl: string
}

export interface GitHubRelease {
  id: number
  tagName: string
  version: string
  name: string
  headline: string
  body: string
  publishedAt: string
  year: number
  prerelease: boolean
  htmlUrl: string
  assets: ReleaseAsset[]
}

export type ReleaseSectionKind = 'breaking' | 'feat' | 'fix' | 'install' | 'other'

export interface ReleaseSection {
  title: string
  rawTitle: string
  kind: ReleaseSectionKind
  nodes: MarkdownGenericNode[]
}

export interface ParsedReleaseBody {
  intro: MarkdownGenericNode[]
  sections: ReleaseSection[]
}

export type ReleaseChannel = 'stable' | 'all' | 'prerelease'

export type ReleaseSource = 'live' | 'cache' | 'snapshot'

export interface ReleaseSnapshotPayload {
  fetchedAt: string
  releases: RawGitHubRelease[]
}

const CACHE_KEY = 'xmimo:preview-releases:v1'
const CACHE_TTL_MS = 10 * 60 * 1000

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/** Extract descriptive headline from release title when it contains text beyond the tag/version. */
export function extractReleaseHeadline(tagName: string, rawName: string): string {
  const name = rawName.trim()
  if (!name) return ''
  const version = tagName.replace(/^v/i, '')
  const stripped = name
    .replace(new RegExp(`^v?${version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'), '')
    .replace(/^[\s·—–:\-|/]+/, '')
    .trim()
  return stripped
}

export function normalizeGitHubReleases(rawList: unknown): GitHubRelease[] {
  if (!Array.isArray(rawList)) return []
  const items: GitHubRelease[] = []
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue
    const raw = entry as RawGitHubRelease
    if (raw.draft === true) continue
    const tagName = asString(raw.tag_name).trim()
    if (!tagName) continue
    const version = tagName.replace(/^v/i, '')
    const name = asString(raw.name).trim() || tagName
    const publishedAt = asString(raw.published_at) || asString(raw.created_at)
    const parsedDate = publishedAt ? new Date(publishedAt) : null
    const year = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.getUTCFullYear() : new Date().getUTCFullYear()
    const htmlUrl = asString(raw.html_url) || `${GITHUB_RELEASES_URL}/tag/${encodeURIComponent(tagName)}`
    const assets: ReleaseAsset[] = Array.isArray(raw.assets)
      ? raw.assets
        .filter((asset): asset is RawGitHubAsset => Boolean(asset && typeof asset === 'object'))
        .map(asset => ({
          name: asString(asset.name),
          size: asNumber(asset.size),
          downloadUrl: asString(asset.browser_download_url),
        }))
        .filter(asset => asset.name !== '' && asset.downloadUrl !== '')
      : []

    items.push({
      id: asNumber(raw.id) || items.length + 1,
      tagName,
      version,
      name,
      headline: extractReleaseHeadline(tagName, name),
      body: asString(raw.body).replace(/\r\n/g, '\n').trim(),
      publishedAt,
      year,
      prerelease: raw.prerelease === true,
      htmlUrl,
      assets,
    })
  }
  return items.sort((a, b) => {
    const timeA = a.publishedAt ? Date.parse(a.publishedAt) : 0
    const timeB = b.publishedAt ? Date.parse(b.publishedAt) : 0
    return timeB - timeA
  })
}

export function stripLeadingEmoji(text: string): string {
  return text.replace(/^(?:[\p{Emoji_Presentation}\p{Extended_Pictographic}\uFE0F\u200D]+\s*)+/u, '').trim()
}

export function classifySectionKind(heading: string): ReleaseSectionKind {
  const clean = stripLeadingEmoji(heading).toLowerCase()
  if (/从\s*[\d.]+.*升级|升级说明|升级注意|破坏|迁移|版本说明与\s*dsh\s*限制|限制|breaking|migration|upgrade\s+notes?/i.test(clean)) {
    return 'breaking'
  }
  if (/修复|修正|问题修复|bug|fix/i.test(clean)) {
    return 'fix'
  }
  if (/安装|验证|校验|下载|发布验证|install|verify|download|checksum/i.test(clean)) {
    return 'install'
  }
  if (/更新|新增|功能|试听|语音|模型|工坊|录音|通话|手机|桌面|导航|体验|优化|改进|feat|feature|highlight|what's new/i.test(clean)) {
    return 'feat'
  }
  return 'other'
}

export function extractPlainText(nodes: readonly MarkdownGenericNode[]): string {
  let out = ''
  for (const node of nodes) {
    if (typeof node.value === 'string') {
      out += node.value
    } else if (Array.isArray(node.children)) {
      out += extractPlainText(node.children)
    }
  }
  return out
}

export function parseReleaseBody(body: string): ParsedReleaseBody {
  if (!body.trim()) return { intro: [], sections: [] }
  const tree = fromMarkdown(body, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  })
  const intro: MarkdownGenericNode[] = []
  const sections: ReleaseSection[] = []
  let current: ReleaseSection | null = null

  for (const rawNode of tree.children) {
    const node = rawNode as unknown as MarkdownGenericNode
    if (node.type === 'heading' && (node.depth ?? 6) <= 2) {
      const rawTitle = extractPlainText(node.children ?? []).trim()
      const title = stripLeadingEmoji(rawTitle) || rawTitle
      current = {
        title,
        rawTitle,
        kind: classifySectionKind(rawTitle),
        nodes: [],
      }
      sections.push(current)
    } else if (current) {
      current.nodes.push(node)
    } else {
      intro.push(node)
    }
  }

  return { intro, sections }
}

export function releaseAnchorId(tagName: string): string {
  return `releases-${tagName.replace(/[^a-zA-Z0-9._-]/g, '-')}`
}

export function releaseTagFromHash(hash: string): string | undefined {
  const value = hash.replace(/^#/, '')
  if (!value.startsWith('releases-')) return undefined
  const tag = value.slice('releases-'.length).trim()
  return tag || undefined
}

export function filterReleases(
  releases: readonly GitHubRelease[],
  channel: ReleaseChannel,
  query: string,
): GitHubRelease[] {
  const trimmed = query.trim().toLowerCase()
  const tokens = trimmed ? trimmed.split(/\s+/).filter(Boolean) : []
  return releases.filter(release => {
    if (channel === 'stable' && release.prerelease) return false
    if (channel === 'prerelease' && !release.prerelease) return false
    if (tokens.length === 0) return true
    const haystack = `${release.tagName} ${release.version} ${release.name} ${release.body}`.toLowerCase()
    return tokens.every(token => haystack.includes(token))
  })
}

export function groupReleasesByYear(releases: readonly GitHubRelease[]): Array<{ year: number; releases: GitHubRelease[] }> {
  const groups: Array<{ year: number; releases: GitHubRelease[] }> = []
  for (const release of releases) {
    const last = groups[groups.length - 1]
    if (last && last.year === release.year) last.releases.push(release)
    else groups.push({ year: release.year, releases: [release] })
  }
  return groups
}

export function formatReleaseDate(iso: string, locale: PreviewLocale): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10)
  if (locale === 'zh') {
    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
  }
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date)
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`
  const mb = kb / 1024
  return `${mb.toFixed(mb >= 10 ? 1 : 2)} MB`
}

interface CachedReleases {
  fetchedAt: number
  releases: GitHubRelease[]
}

export function readCachedReleases(): { releases: GitHubRelease[]; fresh: boolean; fetchedAt: number } | null {
  try {
    const raw = window.sessionStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as CachedReleases
    if (!parsed || !Array.isArray(parsed.releases) || typeof parsed.fetchedAt !== 'number') return null
    return {
      releases: parsed.releases,
      fresh: Date.now() - parsed.fetchedAt < CACHE_TTL_MS,
      fetchedAt: parsed.fetchedAt,
    }
  } catch {
    return null
  }
}

export function writeCachedReleases(releases: GitHubRelease[]): void {
  try {
    const payload: CachedReleases = { fetchedAt: Date.now(), releases }
    window.sessionStorage.setItem(CACHE_KEY, JSON.stringify(payload))
  } catch {
    // Ignore storage quota or private mode restrictions.
  }
}

export async function fetchSnapshotReleases(signal?: AbortSignal): Promise<{ releases: GitHubRelease[]; fetchedAt: string } | null> {
  try {
    const base = typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL ? import.meta.env.BASE_URL : '/'
    const url = `${base.replace(/\/?$/, '/')}releases.json`
    const response = await fetch(url, {
      ...(signal ? { signal } : {}),
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) return null
    const payload = await response.json() as ReleaseSnapshotPayload | RawGitHubRelease[]
    const rawList = Array.isArray(payload) ? payload : payload.releases
    const releases = normalizeGitHubReleases(rawList)
    if (releases.length === 0) return null
    return {
      releases,
      fetchedAt: !Array.isArray(payload) && typeof payload.fetchedAt === 'string' ? payload.fetchedAt : '',
    }
  } catch {
    return null
  }
}

export type LiveFetchResult =
  | { ok: true; releases: GitHubRelease[] }
  | { ok: false; reason: 'rate-limit' | 'network' | 'http'; status?: number }

export async function fetchLiveGitHubReleases(signal?: AbortSignal): Promise<LiveFetchResult> {
  try {
    const response = await fetch(GITHUB_RELEASES_API, {
      ...(signal ? { signal } : {}),
      headers: { Accept: 'application/vnd.github+json' },
    })
    if (response.status === 403 || response.status === 429) {
      return { ok: false, reason: 'rate-limit', status: response.status }
    }
    if (!response.ok) {
      return { ok: false, reason: 'http', status: response.status }
    }
    const raw = await response.json()
    const releases = normalizeGitHubReleases(raw)
    writeCachedReleases(releases)
    return { ok: true, releases }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return { ok: false, reason: 'network' }
  }
}
