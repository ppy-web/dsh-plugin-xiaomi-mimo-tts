import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { lstat, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import test from 'node:test'
import fc from 'fast-check'

const exec = promisify(execFile)
const script = fileURLToPath(new URL('../tools/start/dsh-profile-cleanup.ps1', import.meta.url))
const windows = { skip: process.platform !== 'win32' }

async function sandbox(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-cleanup-test-'))
  t.after(async () => {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()))
    assert.ok(basename(directory).startsWith('dsh-cleanup-test-'))
    await rm(directory, { recursive: true, force: true })
  })
  return directory
}

function cleanup(directory, profile) {
  return exec('powershell.exe', ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-ProfileName', profile], {
    env: { ...process.env, DSH_HOME: directory }, windowsHide: true, timeout: 15000,
  })
}

test('profile cleanup removes target directories and junctions while preserving other data', windows, async t => {
  const directory = await sandbox(t)
  const modules = join(directory, 'profiles', 'desktop', 'node_modules')
  const outside = join(directory, 'linked-source')
  const otherProfile = join(directory, 'profiles', 'other', 'node_modules', 'dsh-xiaomi-tts')
  await Promise.all([mkdir(modules, { recursive: true }), mkdir(outside), mkdir(otherProfile, { recursive: true })])
  await writeFile(join(outside, 'keep.txt'), 'source')
  await writeFile(join(otherProfile, 'keep.txt'), 'other profile')
  await writeFile(join(modules, 'unrelated.txt'), 'unrelated')
  const target = join(modules, 'dsh-xiaomi-tts')
  await mkdir(target)
  await writeFile(join(target, 'stale.txt'), 'stale')
  await symlink(outside, join(modules, 'dsh-plugin-xiaomi-mimo-tts'), 'junction')
  await cleanup(directory, 'desktop')
  for (const name of ['dsh-xiaomi-tts', 'dsh-plugin-xiaomi-mimo-tts']) {
    await assert.rejects(lstat(join(modules, name)), { code: 'ENOENT' })
  }
  assert.equal(await readFile(join(outside, 'keep.txt'), 'utf8'), 'source')
  assert.equal(await readFile(join(otherProfile, 'keep.txt'), 'utf8'), 'other profile')
  assert.equal(await readFile(join(modules, 'unrelated.txt'), 'utf8'), 'unrelated')
})

test('profile cleanup rejects path traversal before touching files', windows, async t => {
  const directory = await sandbox(t)
  const sentinel = join(directory, 'keep.txt')
  await writeFile(sentinel, 'keep')
  for (const profile of ['..', '../other', 'desktop/../../other']) await assert.rejects(cleanup(directory, profile))
  assert.equal(await readFile(sentinel, 'utf8'), 'keep')
})

test('profile cleanup rejects generated trailing-dot aliases without changing the real profile', windows, async t => {
  const directory = await sandbox(t)
  let sequence = 0
  await fc.assert(fc.asyncProperty(fc.constantFrom('desktop', 'web', 'alpha-1', 'model.v2', 'test_3'), fc.integer({ min: 1, max: 3 }), async (profile, count) => {
    const root = join(directory, `alias-${sequence++}`)
    const target = join(root, 'profiles', profile, 'node_modules', 'dsh-xiaomi-tts')
    assert.ok(resolve(target).toLowerCase().startsWith(`${resolve(root).toLowerCase()}${sep}`))
    await mkdir(target, { recursive: true })
    await writeFile(join(target, 'keep.txt'), 'keep')
    const outcome = await cleanup(root, profile + '.'.repeat(count)).then(() => null, error => error)
    assert.equal(await readFile(join(target, 'keep.txt'), 'utf8'), 'keep')
    assert.ok(outcome)
  }), { seed: 0x7ef4e7c, numRuns: 10 })
})

test('profile cleanup preserves packages still referenced by the manifest', windows, async t => {
  const directory = await sandbox(t)
  const profile = join(directory, 'profiles', 'desktop')
  const target = join(profile, 'node_modules', 'dsh-xiaomi-tts')
  await mkdir(target, { recursive: true })
  await writeFile(join(target, 'keep.txt'), 'installed')
  for (const manifest of [
    { dependencies: { 'dsh-xiaomi-tts': '*' }, dsh: { profile: { bundles: [] } } },
    { dependencies: {}, dsh: { profile: { bundles: ['dsh-xiaomi-tts'] } } },
  ]) {
    await writeFile(join(profile, 'package.json'), JSON.stringify(manifest))
    await assert.rejects(cleanup(directory, 'desktop'))
    assert.equal(await readFile(join(target, 'keep.txt'), 'utf8'), 'installed')
  }
})

test('generated junction layouts remove only the links without waiting for confirmation', windows, async t => {
  const directory = await sandbox(t)
  let nextCase = 0
  const layouts = new Set()
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('dsh-xiaomi-tts', 'dsh-plugin-xiaomi-mimo-tts', 'both'),
    fc.integer({ min: 0, max: 4 }),
    fc.array(fc.constantFrom('a', 'b', '中', '。', '😀', '\n'), { maxLength: 50 }).map(parts => parts.join('')),
    fc.constantFrom('desktop', 'web', 'alpha-1', 'model.v2', 'test_3'),
    async (selection, depth, contents, profile) => {
      layouts.add(selection)
      const root = join(directory, `case-${nextCase++}`)
      const modules = join(root, 'profiles', profile, 'node_modules')
      const target = join(root, 'target', ...Array.from({ length: depth }, (_, index) => `level-${index}`))
      const other = join(root, 'profiles', 'other', 'node_modules', 'dsh-xiaomi-tts')
      await Promise.all([mkdir(modules, { recursive: true }), mkdir(target, { recursive: true }), mkdir(other, { recursive: true })])
      await writeFile(join(target, 'keep.txt'), contents)
      await writeFile(join(other, 'keep.txt'), 'other profile')
      await writeFile(join(modules, 'unrelated.txt'), 'keep')
      const names = selection === 'both' ? ['dsh-xiaomi-tts', 'dsh-plugin-xiaomi-mimo-tts'] : [selection]
      for (const name of names) await symlink(join(root, 'target'), join(modules, name), 'junction')
      await cleanup(root, profile)
      for (const name of names) await assert.rejects(lstat(join(modules, name)), { code: 'ENOENT' })
      assert.equal(await readFile(join(target, 'keep.txt'), 'utf8'), contents)
      assert.equal(await readFile(join(other, 'keep.txt'), 'utf8'), 'other profile')
      assert.equal(await readFile(join(modules, 'unrelated.txt'), 'utf8'), 'keep')
    }), { seed: 0x36ca52d, numRuns: 10 })
  assert.deepEqual(layouts, new Set(['dsh-xiaomi-tts', 'dsh-plugin-xiaomi-mimo-tts', 'both']))
})

test('profile cleanup rejects profile names containing trailing newlines', windows, async t => {
  const directory = await sandbox(t)
  const target = join(directory, 'profiles', 'web', 'node_modules', 'dsh-xiaomi-tts')
  await mkdir(target, { recursive: true })
  await writeFile(join(target, 'keep.txt'), 'safe')
  for (const badName of ['web\n', 'web.\n']) {
    await assert.rejects(cleanup(directory, badName), /Invalid DSH profile name/u)
  }
  assert.equal(await readFile(join(target, 'keep.txt'), 'utf8'), 'safe')
})
