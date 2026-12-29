import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { LuArrowUpRight, LuCheck, LuCopy, LuDownload, LuRefreshCw, LuSearch, LuSparkles, LuX } from 'react-icons/lu'
import { TTS_VERSION } from '../../src/constants.js'
import type { PreviewLocale } from './preview-copy.js'
import {
  fetchLiveGitHubReleases,
  fetchSnapshotReleases,
  filterReleases,
  formatBytes,
  formatReleaseDate,
  GITHUB_RELEASES_URL,
  groupReleasesByYear,
  parseReleaseBody,
  readCachedReleases,
  releaseAnchorId,
  releaseTagFromHash,
} from './releases-data.js'
import type { GitHubRelease, MarkdownGenericNode, ReleaseChannel, ReleaseSource } from './releases-data.js'
import './releases.css'

const INITIAL_VISIBLE = 8
const LOAD_MORE_STEP = 12
const PACKAGE_NAME = 'dsh-xiaomi-tts'

interface ReleasesCopy {
  latestBadge: string
  prereleaseBadge: string
  summarySince: (date: string, total: number, stable: number) => string
  summaryCount: (total: number) => string
  copyInstall: string
  copiedInstall: string
  activationDiary: string
  downloadAsset: string
  allOnGitHub: string
  searchPlaceholder: string
  clearSearch: string
  channelsLabel: string
  channelStable: string
  channelAll: string
  channelPrerelease: string
  refreshLabel: string
  syncing: string
  syncedLive: string
  syncedCache: string
  syncedSnapshot: string
  syncedSnapshotRateLimit: string
  syncedSnapshotOffline: string
  retry: string
  matchCount: (count: number) => string
  noMatches: string
  noMatchesTryAll: (count: number) => string
  noBody: string
  showMore: (remaining: number) => string
  showAll: string
  copySpec: string
  copied: string
  copyCode: string
  loadErrorTitle: string
  loadErrorRateLimit: string
  loadErrorNetwork: string
  openGitHub: string
}

const COPY: Record<PreviewLocale, ReleasesCopy> = {
  zh: {
    latestBadge: '最新',
    prereleaseBadge: '预发布',
    summarySince: (date, total, stable) => `自 ${date} 以来共 ${total} 个版本（${stable} 个正式版）`,
    summaryCount: total => `共 ${total} 个版本`,
    copyInstall: '复制安装命令',
    copiedInstall: '已复制安装命令',
    activationDiary: '本版新功能日记',
    downloadAsset: '下载离线包',
    allOnGitHub: '在 GitHub 查看全部版本',
    searchPlaceholder: '搜索更新内容或版本号',
    clearSearch: '清除搜索',
    channelsLabel: '版本通道筛选',
    channelStable: '正式版',
    channelAll: '全部',
    channelPrerelease: '预发布',
    refreshLabel: '从 GitHub Releases 刷新版本列表',
    syncing: '正在从 GitHub Releases 同步最新版本…',
    syncedLive: '已从 GitHub Releases 实时拉取',
    syncedCache: '已使用最近同步的 GitHub Releases 缓存',
    syncedSnapshot: '当前展示构建期同步快照',
    syncedSnapshotRateLimit: 'GitHub API 当前触发限流，已自动展示构建快照',
    syncedSnapshotOffline: '暂时无法连接 GitHub API，已自动展示构建快照',
    retry: '重试同步',
    matchCount: count => `找到 ${count} 个匹配版本`,
    noMatches: '没有找到匹配的版本说明。',
    noMatchesTryAll: count => `全部版本中有 ${count} 条匹配，切换至「全部」查看`,
    noBody: '该版本未附带详细更新说明。',
    showMore: remaining => `显示更早的版本（还有 ${remaining} 个）`,
    showAll: '展开全部',
    copySpec: '复制包版本',
    copied: '已复制',
    copyCode: '复制代码',
    loadErrorTitle: '暂时无法加载 GitHub Releases',
    loadErrorRateLimit: '当前 IP 触发了 GitHub 匿名 API 速率限制，请稍后重试或直接前往 GitHub 查看。',
    loadErrorNetwork: '网络请求失败，请检查网络连接后重试，或直接前往 GitHub 查看。',
    openGitHub: '前往 GitHub Releases',
  },
  en: {
    latestBadge: 'Latest',
    prereleaseBadge: 'Pre-release',
    summarySince: (date, total, stable) => `${total} releases since ${date} (${stable} stable)`,
    summaryCount: total => `${total} releases`,
    copyInstall: 'Copy install command',
    copiedInstall: 'Install command copied',
    activationDiary: 'What’s new diary',
    downloadAsset: 'Download tarball',
    allOnGitHub: 'View all releases on GitHub',
    searchPlaceholder: 'Search changes or versions',
    clearSearch: 'Clear search',
    channelsLabel: 'Release channel filter',
    channelStable: 'Stable',
    channelAll: 'All',
    channelPrerelease: 'Pre-release',
    refreshLabel: 'Refresh from GitHub Releases',
    syncing: 'Syncing latest releases from GitHub…',
    syncedLive: 'Synced live from GitHub Releases',
    syncedCache: 'Showing recently synced GitHub Releases',
    syncedSnapshot: 'Showing build-time release snapshot',
    syncedSnapshotRateLimit: 'GitHub API rate-limited; showing build snapshot',
    syncedSnapshotOffline: 'GitHub API unreachable; showing build snapshot',
    retry: 'Retry',
    matchCount: count => `${count} matching ${count === 1 ? 'release' : 'releases'}`,
    noMatches: 'No release notes match your search.',
    noMatchesTryAll: count => `${count} ${count === 1 ? 'match' : 'matches'} in All releases — switch to view`,
    noBody: 'No release notes were provided for this version.',
    showMore: remaining => `Show earlier releases (${remaining} more)`,
    showAll: 'Show all',
    copySpec: 'Copy package specifier',
    copied: 'Copied',
    copyCode: 'Copy snippet',
    loadErrorTitle: 'Unable to load GitHub Releases',
    loadErrorRateLimit: 'GitHub unauthenticated API rate limit reached for this IP. Try again later or open GitHub directly.',
    loadErrorNetwork: 'Network request failed. Check your connection and retry, or view releases on GitHub.',
    openGitHub: 'Open GitHub Releases',
  },
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function highlightText(text: string, tokens: readonly string[]): ReactNode {
  if (tokens.length === 0 || !text) return text
  const pattern = new RegExp(`(${tokens.map(escapeRegExp).join('|')})`, 'giu')
  const parts = text.split(pattern)
  if (parts.length <= 1) return text
  return parts.map((part, index) => (
    index % 2 === 1
      ? <mark key={index} className="preview-release-mark">{part}</mark>
      : <Fragment key={index}>{part}</Fragment>
  ))
}

function CodeBlock({ code, lang, copyLabel, copiedLabel }: { code: string; lang?: string | null; copyLabel: string; copiedLabel: string }): ReactElement {
  const [copied, setCopied] = useState(false)
  const copy = (): void => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    })
  }
  return <div className="preview-release-codeblock">
    <pre tabIndex={0}><code data-lang={lang ?? undefined}>{code}</code></pre>
    <button type="button" className="preview-release-code-copy" onClick={copy} aria-label={copied ? copiedLabel : copyLabel} title={copied ? copiedLabel : copyLabel}>
      {copied ? <LuCheck aria-hidden="true" /> : <LuCopy aria-hidden="true" />}
    </button>
  </div>
}

function renderPhrasing(nodes: readonly MarkdownGenericNode[], tokens: readonly string[], keyPrefix: string): ReactNode {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`
    const children = node.children ?? []
    switch (node.type) {
      case 'text':
        return <Fragment key={key}>{highlightText(node.value ?? '', tokens)}</Fragment>
      case 'strong':
        return <strong key={key}>{renderPhrasing(children, tokens, key)}</strong>
      case 'emphasis':
        return <em key={key}>{renderPhrasing(children, tokens, key)}</em>
      case 'delete':
        return <del key={key}>{renderPhrasing(children, tokens, key)}</del>
      case 'inlineCode':
        return <code key={key} className="preview-release-inline-code">{highlightText(node.value ?? '', tokens)}</code>
      case 'link': {
        const url = node.url ?? ''
        const external = /^https?:\/\//i.test(url)
        return <a key={key} href={url} target={external ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined}>
          {renderPhrasing(children, tokens, key)}
        </a>
      }
      case 'break':
        return <br key={key} />
      default:
        return null
    }
  })
}

function renderBlocks(
  nodes: readonly MarkdownGenericNode[],
  tokens: readonly string[],
  copy: ReleasesCopy,
  keyPrefix: string,
): ReactNode {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`
    const children = node.children ?? []
    switch (node.type) {
      case 'paragraph': {
        const isFooterLinks = children.length > 0 && children.every(child => (
          child.type === 'link' || (child.type === 'text' && /^[\s·•|/]+$/u.test(child.value ?? ''))
        ))
        return <p key={key} className={isFooterLinks ? 'preview-release-footer-links' : 'preview-release-paragraph'}>
          {renderPhrasing(children, tokens, key)}
        </p>
      }
      case 'list': {
        const Tag = node.ordered ? 'ol' : 'ul'
        return <Tag key={key} className={node.ordered ? 'preview-release-list preview-release-list--ordered' : 'preview-release-list'}>
          {children.map((item, itemIndex) => (
            <li key={`${key}-item-${itemIndex}`} className="preview-release-entry">
              {renderBlocks(item.children ?? [], tokens, copy, `${key}-item-${itemIndex}`)}
            </li>
          ))}
        </Tag>
      }
      case 'code': {
        return <CodeBlock key={key} code={node.value ?? ''} lang={node.lang ?? null} copyLabel={copy.copyCode} copiedLabel={copy.copied} />
      }
      case 'blockquote': {
        return <blockquote key={key} className="preview-release-quote">
          {renderBlocks(children, tokens, copy, key)}
        </blockquote>
      }
      case 'heading': {
        return <h5 key={key} className="preview-release-subheading">{renderPhrasing(children, tokens, key)}</h5>
      }
      case 'table': {
        const [header, ...rows] = children
        return <div key={key} className="preview-release-table-wrap">
          <table className="preview-release-table">
            {header ? <thead><tr>{(header.children ?? []).map((cell, cellIndex) => (
              <th key={cellIndex} scope="col">{renderPhrasing(cell.children ?? [], tokens, `${key}-th-${cellIndex}`)}</th>
            ))}</tr></thead> : null}
            {rows.length > 0 ? <tbody>{rows.map((row, rowIndex) => (
              <tr key={rowIndex}>{(row.children ?? []).map((cell, cellIndex) => (
                <td key={cellIndex}>{renderPhrasing(cell.children ?? [], tokens, `${key}-td-${rowIndex}-${cellIndex}`)}</td>
              ))}</tr>
            ))}</tbody> : null}
          </table>
        </div>
      }
      case 'thematicBreak':
        return <hr key={key} className="preview-release-divider" />
      default:
        return null
    }
  })
}

function ReleaseArticle({
  release,
  isLatestStable,
  locale,
  copy,
  tokens,
}: {
  release: GitHubRelease
  isLatestStable: boolean
  locale: PreviewLocale
  copy: ReleasesCopy
  tokens: readonly string[]
}): ReactElement {
  const [copiedSpec, setCopiedSpec] = useState(false)
  const parsed = useMemo(() => parseReleaseBody(release.body), [release.body])
  const anchorId = releaseAnchorId(release.tagName)
  const spec = `${PACKAGE_NAME}@${release.version}`
  const tgzAssets = release.assets.filter(asset => asset.name.endsWith('.tgz') || asset.name.endsWith('.tar.gz'))
  const otherAssets = release.assets.filter(asset => !tgzAssets.includes(asset))
  const displayAssets = tgzAssets.length > 0 ? tgzAssets : otherAssets

  const copyPackageSpec = (): void => {
    void navigator.clipboard?.writeText(spec).then(() => {
      setCopiedSpec(true)
      window.setTimeout(() => setCopiedSpec(false), 1800)
    })
  }

  return <article className="preview-release" id={anchorId}>
    <div className="preview-release-head">
      <div className="preview-release-ver-row">
        <a className="preview-release-ver" href={`#${anchorId}`}>{highlightText(release.version, tokens)}</a>
        {isLatestStable ? <span className="preview-release-badge preview-release-badge--latest">{copy.latestBadge}</span> : null}
        {release.prerelease ? <span className="preview-release-badge preview-release-badge--pre">{copy.prereleaseBadge}</span> : null}
      </div>
      {release.publishedAt ? <time className="preview-release-when" dateTime={release.publishedAt}>
        {formatReleaseDate(release.publishedAt, locale)}
      </time> : null}
      <div className="preview-release-meta">
        <a className="preview-release-meta-link" href={release.htmlUrl} target="_blank" rel="noopener noreferrer">
          <span>GitHub</span><LuArrowUpRight aria-hidden="true" />
        </a>
        <button type="button" className="preview-release-meta-action" onClick={copyPackageSpec} title={copy.copySpec}>
          {copiedSpec ? <LuCheck aria-hidden="true" /> : <LuCopy aria-hidden="true" />}
          <span>{copiedSpec ? copy.copied : `@${release.version}`}</span>
        </button>
        {displayAssets.map(asset => <a key={asset.name} className="preview-release-meta-link" href={asset.downloadUrl} target="_blank" rel="noopener noreferrer" title={asset.name}>
          <LuDownload aria-hidden="true" />
          <span>{asset.name.endsWith('.tgz') ? '.tgz' : asset.name}{asset.size > 0 ? ` · ${formatBytes(asset.size)}` : ''}</span>
        </a>)}
      </div>
    </div>
    <div className="preview-release-body">
      {release.headline ? <h3 className="preview-release-headline">{highlightText(release.headline, tokens)}</h3> : null}
      {parsed.intro.length > 0 ? <div className="preview-release-intro">
        {renderBlocks(parsed.intro, tokens, copy, `${anchorId}-intro`)}
      </div> : null}
      {parsed.sections.map((section, index) => <section className="preview-release-group" data-kind={section.kind} key={`${anchorId}-sec-${index}`}>
        <h4 className="preview-release-group-title">
          <span className="preview-release-dot" aria-hidden="true" />
          <span>{highlightText(section.title, tokens)}</span>
        </h4>
        <div className="preview-release-group-content">
          {renderBlocks(section.nodes, tokens, copy, `${anchorId}-sec-${index}`)}
        </div>
      </section>)}
      {parsed.intro.length === 0 && parsed.sections.length === 0 ? <p className="preview-release-empty">{copy.noBody}</p> : null}
    </div>
  </article>
}

export function ReleasesPage({ locale, onOpenActivation }: { locale: PreviewLocale; onOpenActivation: () => void }): ReactElement {
  const copy = COPY[locale]
  const [releases, setReleases] = useState<GitHubRelease[]>(() => readCachedReleases()?.releases ?? [])
  const [source, setSource] = useState<ReleaseSource | null>(() => (readCachedReleases() ? 'cache' : null))
  const [syncing, setSyncing] = useState(false)
  const [liveError, setLiveError] = useState<'rate-limit' | 'network' | 'http' | null>(null)
  const [channel, setChannel] = useState<ReleaseChannel>('stable')
  const [query, setQuery] = useState('')
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE)
  const [copiedCommand, setCopiedCommand] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  const syncReleases = useCallback(async (forceLive: boolean): Promise<void> => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const { signal } = controller

    const cached = readCachedReleases()
    if (!forceLive && cached && cached.releases.length > 0) {
      setReleases(cached.releases)
      setSource('cache')
      if (cached.fresh) {
        setSyncing(false)
        setLiveError(null)
        return
      }
    }

    setSyncing(true)
    setLiveError(null)

    const snapshotPromise = !forceLive && (!cached || cached.releases.length === 0)
      ? fetchSnapshotReleases(signal).then(snapshot => {
        if (snapshot && !signal.aborted) {
          setReleases(prev => (prev.length > 0 ? prev : snapshot.releases))
          setSource(prev => prev ?? 'snapshot')
        }
        return snapshot
      })
      : Promise.resolve(null)

    try {
      const live = await fetchLiveGitHubReleases(signal)
      if (signal.aborted) return
      if (live.ok) {
        setReleases(live.releases)
        setSource('live')
        setLiveError(null)
      } else {
        await snapshotPromise
        if (signal.aborted) return
        setLiveError(live.reason)
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      await snapshotPromise
      if (!signal.aborted) setLiveError('network')
    } finally {
      if (!signal.aborted) setSyncing(false)
    }
  }, [])

  useEffect(() => {
    void syncReleases(false)
    return () => { abortRef.current?.abort() }
  }, [syncReleases])

  // Keyboard shortcut: press `/` to focus search, `Escape` to clear.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
      const active = document.activeElement
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement || (active instanceof HTMLElement && active.isContentEditable)) {
        return
      }
      event.preventDefault()
      searchRef.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const stableCount = useMemo(() => releases.filter(item => !item.prerelease).length, [releases])
  const prereleaseCount = releases.length - stableCount
  const latestStable = useMemo(() => releases.find(item => !item.prerelease) ?? releases[0], [releases])
  const oldestRelease = releases[releases.length - 1]
  const latestAsset = latestStable?.assets.find(asset => asset.name.endsWith('.tgz')) ?? latestStable?.assets[0]

  // If the repo ever has only prereleases, switch cleanly to 'all'.
  useEffect(() => {
    if (releases.length > 0 && stableCount === 0 && channel === 'stable') {
      setChannel('all')
    }
  }, [releases.length, stableCount, channel])

  // Deep-link hash support: `#releases-v5.10.0` ensures the target is visible and scrolled into view.
  useEffect(() => {
    if (releases.length === 0) return
    const scrollToHash = (): void => {
      const targetTag = releaseTagFromHash(window.location.hash)
      if (!targetTag) return
      const target = releases.find(item => item.tagName.toLowerCase() === targetTag.toLowerCase() || releaseAnchorId(item.tagName) === window.location.hash.slice(1))
      if (!target) return
      if (target.prerelease && channel === 'stable') setChannel('all')
      if (!target.prerelease && channel === 'prerelease') setChannel('all')
      setVisibleCount(releases.length)
      requestAnimationFrame(() => {
        containerRef.current?.querySelector<HTMLElement>(`#${CSS.escape(releaseAnchorId(target.tagName))}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      })
    }
    scrollToHash()
    window.addEventListener('hashchange', scrollToHash)
    return () => window.removeEventListener('hashchange', scrollToHash)
  }, [releases, channel])

  const tokens = useMemo(() => query.trim().split(/\s+/).filter(Boolean), [query])
  const filtered = useMemo(() => filterReleases(releases, channel, query), [releases, channel, query])
  const allSearchMatches = useMemo(
    () => (tokens.length > 0 && channel !== 'all' ? filterReleases(releases, 'all', query) : filtered),
    [releases, channel, query, tokens.length, filtered],
  )

  const displayed = tokens.length > 0 ? filtered : filtered.slice(0, visibleCount)
  const remaining = Math.max(0, filtered.length - displayed.length)
  const yearGroups = useMemo(() => groupReleasesByYear(displayed), [displayed])

  const installCommand = latestStable ? `dsh plugin --profile web add ${PACKAGE_NAME}@${latestStable.version}` : ''

  const copyInstallCommand = (): void => {
    if (!installCommand) return
    void navigator.clipboard?.writeText(installCommand).then(() => {
      setCopiedCommand(true)
      window.setTimeout(() => setCopiedCommand(false), 1800)
    })
  }

  const syncStatusMessage = (): string => {
    if (syncing && releases.length === 0) return copy.syncing
    if (syncing) return copy.syncing
    if (source === 'live') return copy.syncedLive
    if (source === 'cache' && !liveError) return copy.syncedCache
    if (liveError === 'rate-limit') return copy.syncedSnapshotRateLimit
    if (liveError === 'network' || liveError === 'http') return copy.syncedSnapshotOffline
    return copy.syncedSnapshot
  }

  const diaryButton = <button
    type="button"
    className="preview-releases-secondary-btn preview-releases-diary-btn"
    onClick={onOpenActivation}
  >
    <LuSparkles aria-hidden="true" />
    <span>{copy.activationDiary}</span>
    <code className="preview-releases-btn-ver">v{TTS_VERSION}</code>
  </button>

  return <div className="preview-releases" ref={containerRef}>
    {latestStable ? <section className="preview-releases-hero" aria-label={latestStable.tagName}>
      <div className="preview-releases-hero-top">
        <a className="preview-releases-latest-pill" href={`#${releaseAnchorId(latestStable.tagName)}`}>
          <span className="preview-release-badge preview-release-badge--latest">{copy.latestBadge}</span>
          <span className="preview-releases-latest-meta">
            {latestStable.tagName}
            {latestStable.publishedAt ? ` · ${formatReleaseDate(latestStable.publishedAt, locale)}` : ''}
          </span>
        </a>
        <p className="preview-releases-count">
          {oldestRelease?.publishedAt
            ? copy.summarySince(formatReleaseDate(oldestRelease.publishedAt, locale), releases.length, stableCount)
            : copy.summaryCount(releases.length)}
        </p>
      </div>
      {latestStable.headline ? <p className="preview-releases-hero-headline">{latestStable.headline}</p> : null}
      <div className="preview-releases-hero-actions">
        <button type="button" className="preview-releases-primary-btn" onClick={copyInstallCommand} title={installCommand}>
          {copiedCommand ? <LuCheck aria-hidden="true" /> : <LuCopy aria-hidden="true" />}
          <span>{copiedCommand ? copy.copiedInstall : copy.copyInstall}</span>
          <code className="preview-releases-btn-code">@{latestStable.version}</code>
        </button>
        {diaryButton}
        {latestAsset ? <a className="preview-releases-secondary-btn" href={latestAsset.downloadUrl} target="_blank" rel="noopener noreferrer">
          <LuDownload aria-hidden="true" />
          <span>{copy.downloadAsset}</span>
          {latestAsset.size > 0 ? <span className="preview-releases-btn-size">{formatBytes(latestAsset.size)}</span> : null}
        </a> : null}
        <a className="preview-releases-gh-link" href={GITHUB_RELEASES_URL} target="_blank" rel="noopener noreferrer">
          <span>{copy.allOnGitHub}</span>
          <LuArrowUpRight aria-hidden="true" />
        </a>
      </div>
    </section> : !(releases.length === 0 && liveError) ? <div className="preview-releases-fallback-actions">
      {diaryButton}
    </div> : null}

    <div className="preview-releases-toolbar">
      <label className="preview-releases-search">
        <LuSearch aria-hidden="true" className="preview-releases-search-icon" />
        <input
          ref={searchRef}
          type="search"
          value={query}
          placeholder={copy.searchPlaceholder}
          aria-label={copy.searchPlaceholder}
          onChange={event => {
            setQuery(event.target.value)
            setVisibleCount(INITIAL_VISIBLE)
          }}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              setQuery('')
              searchRef.current?.blur()
            }
          }}
        />
        {query ? <button type="button" className="preview-releases-search-clear" aria-label={copy.clearSearch} onClick={() => {
          setQuery('')
          searchRef.current?.focus()
        }}><LuX aria-hidden="true" /></button> : <kbd className="preview-releases-kbd" aria-hidden="true">/</kbd>}
      </label>

      <div className="preview-releases-toolbar-right">
        <div className="preview-releases-channels" role="group" aria-label={copy.channelsLabel}>
          {([
            ['stable', copy.channelStable, stableCount],
            ['all', copy.channelAll, releases.length],
            ['prerelease', copy.channelPrerelease, prereleaseCount],
          ] as const).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              className="preview-releases-channel-btn"
              aria-pressed={channel === id}
              onClick={() => {
                setChannel(id)
                setVisibleCount(INITIAL_VISIBLE)
              }}
            >
              <span>{label}</span>
              {releases.length > 0 ? <span className="preview-releases-channel-count">{count}</span> : null}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="preview-releases-refresh"
          aria-label={copy.refreshLabel}
          title={copy.refreshLabel}
          disabled={syncing}
          data-syncing={syncing || undefined}
          onClick={() => { void syncReleases(true) }}
        >
          <LuRefreshCw aria-hidden="true" />
        </button>
      </div>
    </div>

    <div className="preview-releases-status" aria-live="polite">
      {tokens.length > 0 ? <>
        <span>{copy.matchCount(filtered.length)}</span>
        <button type="button" className="preview-releases-status-btn" onClick={() => setQuery('')}>{copy.clearSearch}</button>
      </> : <>
        <span>{syncStatusMessage()}</span>
        {liveError && releases.length > 0 ? <button type="button" className="preview-releases-status-btn" onClick={() => { void syncReleases(true) }}>{copy.retry}</button> : null}
      </>}
    </div>

    {releases.length === 0 && syncing ? <div className="preview-releases-skeleton" aria-busy="true">
      {[0, 1, 2].map(item => <div key={item} className="preview-releases-skeleton-row">
        <div className="preview-releases-skeleton-head">
          <span className="preview-skeleton-bar preview-skeleton-bar--ver" />
          <span className="preview-skeleton-bar preview-skeleton-bar--date" />
        </div>
        <div className="preview-releases-skeleton-body">
          <span className="preview-skeleton-bar preview-skeleton-bar--title" />
          <span className="preview-skeleton-bar preview-skeleton-bar--line" />
          <span className="preview-skeleton-bar preview-skeleton-bar--line-short" />
        </div>
      </div>)}
    </div> : releases.length === 0 && liveError ? <div className="preview-releases-error" role="alert">
      <h2>{copy.loadErrorTitle}</h2>
      <p>{liveError === 'rate-limit' ? copy.loadErrorRateLimit : copy.loadErrorNetwork}</p>
      <div className="preview-releases-error-actions">
        <button type="button" className="preview-releases-primary-btn" onClick={() => { void syncReleases(true) }}>
          <LuRefreshCw aria-hidden="true" /><span>{copy.retry}</span>
        </button>
        {diaryButton}
        <a className="preview-releases-secondary-btn" href={GITHUB_RELEASES_URL} target="_blank" rel="noopener noreferrer">
          <span>{copy.openGitHub}</span><LuArrowUpRight aria-hidden="true" />
        </a>
      </div>
    </div> : filtered.length === 0 ? <div className="preview-releases-empty-state">
      <p>{copy.noMatches}</p>
      {allSearchMatches.length > 0 ? <button type="button" className="preview-releases-more-btn" onClick={() => setChannel('all')}>
        {copy.noMatchesTryAll(allSearchMatches.length)}
      </button> : null}
    </div> : <div className="preview-releases-timeline">
      {yearGroups.map(group => <Fragment key={group.year}>
        <h2 className="preview-releases-year">{group.year}</h2>
        {group.releases.map(release => <ReleaseArticle
          key={release.id}
          release={release}
          isLatestStable={latestStable?.id === release.id && !release.prerelease}
          locale={locale}
          copy={copy}
          tokens={tokens}
        />)}
      </Fragment>)}
      {remaining > 0 ? <div className="preview-releases-more">
        <button type="button" className="preview-releases-more-btn" onClick={() => setVisibleCount(count => count + LOAD_MORE_STEP)}>
          {copy.showMore(remaining)}
        </button>
        {remaining > LOAD_MORE_STEP ? <button type="button" className="preview-releases-more-all" onClick={() => setVisibleCount(filtered.length)}>
          {copy.showAll}
        </button> : null}
      </div> : null}
    </div>}
  </div>
}
