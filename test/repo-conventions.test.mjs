import assert from 'node:assert/strict'
import { mkdir, mkdtemp, mkdtempDisposable, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { checkPackageContracts, checkTypeScriptStyle } from '../tools/scripts/lint-repo.mjs'

function validDraft(version = '1.2.3-beta.2', compare = 'https://github.com/example/tts/compare/v1.2.3-beta.1...v1.2.3-beta.2') {
  return [
    '## 📋 版本说明与 DSH 限制',
    '',
    `- 插件版本：\`dsh-xiaomi-tts@${version}\``,
    '- DSH 兼容范围：`^1.0.0`',
    '',
    '## ✨ 更新内容',
    '',
    '- 改进示例功能',
    '',
    '## ✅ 发布验证',
    '',
    '- 已通过 `pnpm run release:check`',
    '',
    '## 📦 安装',
    '',
    '```bash',
    `dsh plugin --profile web add dsh-xiaomi-tts@${version}`,
    '```',
    '',
    `完整变更记录：[v1.2.3-beta.1...v${version}](${compare})`,
  ].join('\n')
}

test('a local release draft enforces required sections, versioned package specifier, and compare link', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-release-draft-'))
  try {
    await writeFile(path.join(root, 'package.json'), JSON.stringify({
      name: 'dsh-xiaomi-tts',
      version: '1.2.3-beta.2',
      engines: { dsh: '^1.0.0' },
      files: ['intro.md'],
      repository: { url: 'git+https://github.com/example/tts.git' },
    }))
    assert.deepEqual(checkPackageContracts(root), [])
    await mkdir(path.join(root, 'output'))
    const draft = path.join(root, 'output', 'release-1.2.3-beta.2.md')

    // Missing sections / bad compare links must be rejected.
    for (const body of [
      'Changes in this release',
      validDraft('1.2.3-beta.2', 'https://github.com/another/tts/compare/v1.2.3-beta.1...v1.2.3-beta.2'),
      validDraft('1.2.3-beta.2', 'https://github.com/example/tts/compare/v1.2.3-beta.2...v1.2.3-beta.2'),
      validDraft('1.2.3-beta.2', 'https://github.com/example/tts/compare/v1.2.3-beta.1...v1.2.3-beta.3'),
    ]) {
      await writeFile(draft, body)
      assert.match(checkPackageContracts(root).join('\n'), /release-1\.2\.3-beta\.2\.md/)
    }

    // Missing any required template section must be reported.
    await writeFile(draft, validDraft().replace('## ✅ 发布验证', '## 其他说明'))
    assert.match(checkPackageContracts(root).join('\n'), /发布验证/)

    // Missing exact versioned package specifier must be reported.
    await writeFile(draft, validDraft().replaceAll('dsh-xiaomi-tts@1.2.3-beta.2', 'dsh-xiaomi-tts'))
    assert.match(checkPackageContracts(root).join('\n'), /dsh-xiaomi-tts@1\.2\.3-beta\.2/)

    // A complete draft matching the template passes cleanly.
    await writeFile(draft, validDraft())
    assert.deepEqual(checkPackageContracts(root), [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('TypeScript style separates statements without matching loop headers, type members or literal text', async () => {
  await using dir = await mkdtempDisposable(path.join(tmpdir(), 'dsh-packed-'))
  const root = dir.path
  await mkdir(path.join(root, 'src'))
  await mkdir(path.join(root, 'tools/scripts'), { recursive: true })
  const baseline = path.join(root, 'tools/scripts/packed-lines-baseline.json')
  const file = path.join(root, 'src/example.ts')
  const valid = [
    'type Options = { key: string; value: string }',
    'for (;;) { break }',
    'for (let n = 0; n < 4; n++) { log("a(); b()") } // one(); two()',
    'const value = /a;b/u',
    'if (ready) run()',
    'else skip()',
  ].join('\n')
  await writeFile(file, valid)
  assert.deepEqual(checkTypeScriptStyle(root), [])
  const packed = 'function work() { a(); b(); c() }'
  await writeFile(file, packed)
  assert.match(checkTypeScriptStyle(root).join('\n'), /src\/example\.ts:1:.*one statement per line/u)
  await writeFile(baseline, JSON.stringify({ 'src/example.ts': 2 }))
  assert.deepEqual(checkTypeScriptStyle(root), [])
  await writeFile(file, packed + '\nclass Items { count = 0; max = 4 }')
  assert.match(checkTypeScriptStyle(root).join('\n'), /one statement per line/u)
  await writeFile(file, valid)
  assert.match(checkTypeScriptStyle(root).join('\n'), /packed-lines-baseline/u)
  await writeFile(path.join(root, 'src/new-panel.tsx'), 'switch (id) { case 1: play(); break }')
  assert.match(checkTypeScriptStyle(root).join('\n'), /new-panel\.tsx:1:.*one statement per line/u)
})
