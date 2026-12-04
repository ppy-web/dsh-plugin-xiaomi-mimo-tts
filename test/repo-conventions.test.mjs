import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  checkFileNaming,
  checkLocaleParity,
  checkNoCommittedSecrets,
  checkPackageContracts,
  checkTestConventions,
  checkTypeScriptStyle,
  lintRepo,
} from '../tools/scripts/lint-repo.mjs'

const REPO_ROOT = path.resolve(fileURLToPath(new URL('../', import.meta.url)))

async function withTempRepo(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), 'dsh-lint-repo-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('repository passes all automated convention, style, locale, and secret lint checks', () => {
  assert.deepEqual(lintRepo(REPO_ROOT), [])
})

test('naming lint rejects non-kebab source files and non-conforming test filenames', async () => {
  await withTempRepo(async dir => {
    await mkdir(path.join(dir, 'src'), { recursive: true })
    await mkdir(path.join(dir, 'test'), { recursive: true })
    await writeFile(path.join(dir, 'src', 'BadName.ts'), 'export const ok = 1\n')
    await writeFile(path.join(dir, 'test', 'bad_test.mjs'), '')
    const errors = checkFileNaming(dir)
    assert.ok(errors.some(e => e.includes('src/BadName.ts')))
    assert.ok(errors.some(e => e.includes('test/bad_test.mjs')))
  })
})

test('TypeScript style lint rejects tabs, trailing semicolons, and undeclared Cordis plugins while allowing single-line blocks and GLSL strings', async () => {
  await withTempRepo(async dir => {
    await mkdir(path.join(dir, 'src'), { recursive: true })
    await writeFile(
      path.join(dir, 'src', 'bad-style.ts'),
      'export const x = 1;\n\tconst y = 2\nexport function apply() {}\n',
    )
    await writeFile(
      path.join(dir, 'src', 'good-style.ts'),
      'export const shader = `in vec2 pos;`\nexport const fn = () => { const a = 1; return a }\n',
    )
    const errors = checkTypeScriptStyle(dir)
    assert.ok(errors.some(e => e.includes('bad-style.ts') && e.includes('tabs')))
    assert.ok(errors.some(e => e.includes('bad-style.ts:1') && e.includes('semicolon')))
    assert.ok(errors.some(e => e.includes('bad-style.ts') && e.includes('inject')))
    assert.ok(errors.some(e => e.includes('bad-style.ts') && e.includes('export name')))
    assert.equal(errors.some(e => e.includes('good-style.ts')), false)
  })
})

test('test convention lint rejects missing node:test/assert imports and raw src/ file reads', async () => {
  await withTempRepo(async dir => {
    await mkdir(path.join(dir, 'test'), { recursive: true })
    await writeFile(
      path.join(dir, 'test', 'brittle.test.mjs'),
      "import { readFileSync } from 'node:fs'\nconst raw = readFileSync('src/index.ts', 'utf8')\n",
    )
    const errors = checkTestConventions(dir)
    assert.ok(errors.some(e => e.includes('node:test')))
    assert.ok(errors.some(e => e.includes('node:assert/strict')))
    assert.ok(errors.some(e => e.includes('raw src/')))
  })
})

test('locale lint enforces zh/en key parity and intro.md meta.detail declaration', async () => {
  await withTempRepo(async dir => {
    await mkdir(path.join(dir, 'locale', 'sub'), { recursive: true })
    await writeFile(path.join(dir, 'locale', 'zh.json'), JSON.stringify({ meta: { title: 'a', detail: 'other.md' } }))
    await writeFile(path.join(dir, 'locale', 'en.json'), JSON.stringify({ meta: { title: 'a', detail: 'intro.md' } }))
    await writeFile(path.join(dir, 'locale', 'sub', 'zh.json'), JSON.stringify({ a: '1', onlyZh: '2' }))
    await writeFile(path.join(dir, 'locale', 'sub', 'en.json'), JSON.stringify({ a: '1' }))
    const errors = checkLocaleParity(dir)
    assert.ok(errors.some(e => e.includes('locale/zh.json') && e.includes('intro.md')))
    assert.ok(errors.some(e => e.includes('locale/sub/en.json') && e.includes('onlyZh')))
  })
})

test('package contract lint rejects unpinned DSH devDeps, missing intro assets, and .agents leaks', async () => {
  await withTempRepo(async dir => {
    await mkdir(path.join(dir, 'assets'), { recursive: true })
    await writeFile(path.join(dir, 'assets', 'cover.svg'), '<svg/>')
    await writeFile(path.join(dir, 'intro.md'), '![cover](assets/cover.svg)\n')
    await writeFile(path.join(dir, 'package.json'), JSON.stringify({
      engines: { dsh: '>=0.2.3-alpha.3 <0.3.0-0' },
      devDependencies: {
        '@deepseek-ai/dsh-agent': '^0.2.3-alpha.3',
        '@deepseek-ai/dsh-tools': '0.2.3-alpha.2',
      },
      peerDependencies: { '@deepseek-ai/dsh-agent': '>=0.2.0' },
      peerDependenciesMeta: {},
      files: ['.agents', 'lib'],
    }))
    const errors = checkPackageContracts(dir)
    assert.ok(errors.some(e => e.includes('exact version')))
    assert.ok(errors.some(e => e.includes('engines.dsh')))
    assert.ok(errors.some(e => e.includes('optional')))
    assert.ok(errors.some(e => e.includes('.agents/')))
    assert.ok(errors.some(e => e.includes('intro.md')))
    assert.ok(errors.some(e => e.includes('assets/cover.svg')))
  })
})

test('secret lint flags committed provider credentials', async () => {
  await withTempRepo(async dir => {
    await mkdir(path.join(dir, 'src'), { recursive: true })
    await writeFile(path.join(dir, 'src', 'leak.ts'), "export const key = 'sk-1234567890abcdef1234567890'\n")
    const errors = checkNoCommittedSecrets(dir)
    assert.ok(errors.some(e => e.includes('src/leak.ts')))
  })
})

test('pack staging strips lifecycle scripts, substitutes intro.md for README.md, and excludes .agents', async () => {
  execFileSync(process.execPath, [path.join(REPO_ROOT, 'tools/scripts/pack-package.mjs')], { cwd: REPO_ROOT })
  const stagedRoot = path.join(REPO_ROOT, 'output', 'npm-package')
  const stagedPkg = JSON.parse(await readFile(path.join(stagedRoot, 'package.json'), 'utf8'))
  const stagedReadme = await readFile(path.join(stagedRoot, 'README.md'), 'utf8')
  const intro = await readFile(path.join(REPO_ROOT, 'intro.md'), 'utf8')

  assert.equal(stagedPkg.scripts, undefined)
  assert.equal(stagedReadme, intro)
  assert.equal(stagedPkg.files.some(file => file.startsWith('.agents/')), false)
})
