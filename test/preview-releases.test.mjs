import test from 'node:test'
import assert from 'node:assert/strict'
import {
  classifySectionKind,
  extractReleaseHeadline,
  filterReleases,
  formatBytes,
  formatReleaseDate,
  groupReleasesByYear,
  normalizeGitHubReleases,
  parseReleaseBody,
  releaseAnchorId,
  releaseTagFromHash,
} from '../tools/preview/releases-data.ts'
import { previewViewFromHash } from '../tools/preview/preview-copy.ts'

test('normalizeGitHubReleases skips drafts, sorts newest first, and extracts headlines and assets', () => {
  const releases = normalizeGitHubReleases([
    {
      id: 1,
      tag_name: 'v5.9.3',
      name: 'v5.9.3',
      body: '## 更新内容\n\n- 修复通话问题',
      published_at: '2026-12-18T13:56:29Z',
      prerelease: false,
      draft: false,
      html_url: 'https://github.com/ppy-web/dsh-plugin-xiaomi-mimo-tts/releases/tag/v5.9.3',
      assets: [],
    },
    {
      id: 2,
      tag_name: 'v5.11.0-draft',
      name: 'Draft release',
      draft: true,
      published_at: '2026-12-21T00:00:00Z',
    },
    {
      id: 3,
      tag_name: 'v5.10.0',
      name: 'v5.10.0 · 音色工坊改版、豆包 3.0 与独立陪伴模式',
      body: '发布简介\n\n## 从 5.9.3 升级\n\n- 默认值调整\n\n## 通话与朗读修复\n\n- 修复首条回复不朗读',
      published_at: '2026-12-20T08:24:05Z',
      prerelease: false,
      draft: false,
      assets: [
        {
          name: 'dsh-xiaomi-tts-5.10.0.tgz',
          size: 1219154,
          browser_download_url: 'https://example.com/dsh-xiaomi-tts-5.10.0.tgz',
        },
      ],
    },
  ])

  assert.equal(releases.length, 2)
  assert.equal(releases[0].tagName, 'v5.10.0')
  assert.equal(releases[0].version, '5.10.0')
  assert.equal(releases[0].headline, '音色工坊改版、豆包 3.0 与独立陪伴模式')
  assert.equal(releases[0].assets.length, 1)
  assert.equal(releases[0].assets[0].name, 'dsh-xiaomi-tts-5.10.0.tgz')
  assert.equal(releases[1].tagName, 'v5.9.3')
  assert.equal(releases[1].headline, '')
})

test('extractReleaseHeadline strips tag prefixes and separators cleanly', () => {
  assert.equal(extractReleaseHeadline('v5.10.0', 'v5.10.0 · 音色工坊改版'), '音色工坊改版')
  assert.equal(extractReleaseHeadline('v5.9.3', 'v5.9.3'), '')
  assert.equal(extractReleaseHeadline('v5.10.0-alpha.3', 'v5.10.0-alpha.3'), '')
})

test('parseReleaseBody splits intro and categorized markdown sections with emoji stripped', () => {
  const parsed = parseReleaseBody([
    '[音色工坊 5.10.0](https://example.com) 已发布。',
    '',
    '## 📋 版本说明与 DSH 限制',
    '',
    '- 兼容范围调整',
    '',
    '## ✨ 更新内容',
    '',
    '- 新增豆包 3.0',
    '',
    '## 通话与朗读修复',
    '',
    '- 修复断线重连',
    '',
    '## 安装与升级',
    '',
    '```sh',
    'dsh plugin --profile web add dsh-xiaomi-tts@5.10.0',
    '```',
  ].join('\n'))

  assert.equal(parsed.intro.length, 1)
  assert.equal(parsed.sections.length, 4)
  assert.equal(parsed.sections[0].title, '版本说明与 DSH 限制')
  assert.equal(parsed.sections[0].kind, 'breaking')
  assert.equal(parsed.sections[1].title, '更新内容')
  assert.equal(parsed.sections[1].kind, 'feat')
  assert.equal(parsed.sections[2].title, '通话与朗读修复')
  assert.equal(parsed.sections[2].kind, 'fix')
  assert.equal(parsed.sections[3].title, '安装与升级')
  assert.equal(parsed.sections[3].kind, 'install')
  assert.equal(classifySectionKind('从 5.9.3 升级'), 'breaking')
})

test('filterReleases and groupReleasesByYear handle channels, multi-word queries, and years', () => {
  const releases = normalizeGitHubReleases([
    { id: 1, tag_name: 'v5.10.0', name: 'v5.10.0', body: '豆包 3.0 情绪标签', published_at: '2026-12-20T00:00:00Z', prerelease: false },
    { id: 2, tag_name: 'v5.10.0-alpha.3', name: 'v5.10.0-alpha.3', body: '豆包 3.0 预发布', published_at: '2026-12-19T00:00:00Z', prerelease: true },
    { id: 3, tag_name: 'v1.0.0', name: 'v1.0.0', body: '首个版本', published_at: '2025-11-01T00:00:00Z', prerelease: false },
  ])

  assert.deepEqual(filterReleases(releases, 'stable', '').map(item => item.tagName), ['v5.10.0', 'v1.0.0'])
  assert.deepEqual(filterReleases(releases, 'prerelease', '').map(item => item.tagName), ['v5.10.0-alpha.3'])
  assert.deepEqual(filterReleases(releases, 'all', '豆包 3.0').map(item => item.tagName), ['v5.10.0', 'v5.10.0-alpha.3'])
  assert.deepEqual(filterReleases(releases, 'all', '5.10 预发布').map(item => item.tagName), ['v5.10.0-alpha.3'])

  const grouped = groupReleasesByYear(releases)
  assert.deepEqual(grouped.map(g => [g.year, g.releases.length]), [[2026, 2], [2025, 1]])
})

test('hash routing and formatting helpers work for release deep links', () => {
  assert.equal(previewViewFromHash('#releases'), 'releases')
  assert.equal(previewViewFromHash('#releases-v5.10.0'), 'releases')
  assert.equal(releaseAnchorId('v5.10.0-alpha.3'), 'releases-v5.10.0-alpha.3')
  assert.equal(releaseTagFromHash('#releases-v5.10.0'), 'v5.10.0')
  assert.equal(releaseTagFromHash('#releases'), undefined)
  assert.equal(formatBytes(1219154), '1.16 MB')
  assert.equal(formatReleaseDate('2026-12-20T08:24:05Z', 'zh'), '2026年12月20日')
})
