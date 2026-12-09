import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { checkPackageContracts } from '../tools/scripts/lint-repo.mjs'

test('a local release draft links an earlier tag to the manifest version in the same repository', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-release-draft-'))
  try {
    await writeFile(path.join(root, 'package.json'), JSON.stringify({
      version: '1.2.3-beta.2',
      engines: { dsh: '^1.0.0' },
      files: ['intro.md'],
      repository: { url: 'git+https://github.com/example/tts.git' },
    }))
    assert.deepEqual(checkPackageContracts(root), [])
    await mkdir(path.join(root, 'output'))
    const draft = path.join(root, 'output', 'release-1.2.3-beta.2.md')
    for (const body of [
      'Changes in this release',
      '[Compare](https://github.com/another/tts/compare/v1.2.3-beta.1...v1.2.3-beta.2)',
      '[Compare](https://github.com/example/tts/compare/v1.2.3-beta.2...v1.2.3-beta.2)',
      '[Compare](https://github.com/example/tts/compare/v1.2.3-beta.1...v1.2.3-beta.3)',
    ]) {
      await writeFile(draft, body)
      assert.match(checkPackageContracts(root).join('\n'), /release-1\.2\.3-beta\.2\.md/)
    }
    await writeFile(draft, '[Compare](https://github.com/example/tts/compare/v1.2.3-beta.1...v1.2.3-beta.2)')
    assert.deepEqual(checkPackageContracts(root), [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
