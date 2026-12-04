import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtemp, rm, rmdir, unlink, utimes, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { QqIdentityReader, resolveQqbotHome } = await loadClientModule('src/host/qqbot-identity.ts')
const { parseQqIdentity } = await loadClientModule('src/host/qqbot-memory.ts')
const token = fc.array(fc.constantFrom(...'abcXYZ012_-'), { minLength: 1, maxLength: 8 }).map(chars => chars.join(''))
const SEED = 0x51eec7

test('generated QQ identity keys are structural and reject extra path segments', () => {
  fc.assert(fc.property(token, token, fc.constantFrom('c2c', 'group'), (appId, peerId, scope) => {
    const key = `qqbot:${appId}:${scope}:${peerId}`
    assert.deepEqual(parseQqIdentity(key), { key, appId, scope, peerId })
    assert.equal(parseQqIdentity(`${key}:other`), undefined)
    assert.equal(parseQqIdentity(`qqbot:${appId}:invalid:${peerId}`), undefined)
  }), { seed: SEED, numRuns: 500 })
})

test('generated QQ mappings fail closed when a session has multiple or invalid identities', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-qq-identity-properties-'))
  const file = join(directory, 'model-prefs.json')
  try {
    const peers = fc.uniqueArray(token, { minLength: 2, maxLength: 6 })
    await fc.assert(fc.asyncProperty(peers, fc.boolean(), fc.boolean(), async (names, ambiguous, malformed) => {
      const first = `qqbot:bot:c2c:${names[0]}`
      const mapping = { [first]: 'target' }
      if (ambiguous) mapping[`qqbot:bot:group:${names[1]}`] = 'target'
      if (malformed) mapping['invalid identity'] = 'target'
      for (const [index, name] of names.slice(2).entries()) mapping[`qqbot:bot:c2c:${name}`] = `other-${index}`
      await writeFile(file, JSON.stringify({ sessionIds: mapping }))
      const reader = new QqIdentityReader(file)
      const synchronous = reader.inspectSync('target')
      const asynchronous = await reader.inspect('target')
      assert.deepEqual(asynchronous, synchronous)
      if (ambiguous || malformed) {
        assert.deepEqual(asynchronous, { kind: 'unknown', reason: 'invalid' })
        await assert.rejects(reader.resolve('target'), error => error.code === 'qqbot-identity-unavailable')
      } else {
        assert.equal(asynchronous.kind, 'qqbot')
        assert.equal(asynchronous.identity.key, first)
        assert.equal((await reader.resolve('target')).key, first)
      }
      assert.deepEqual(await reader.inspect('missing'), { kind: 'dsh' })
    }), { seed: SEED, numRuns: 100 })
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('generated QQ data directories accept absolute paths and fall back for relative paths', () => {
  const home = join(tmpdir(), 'dsh-qq-test-home')
  fc.assert(fc.property(token, token, (first, second) => {
    const absolute = resolve(home, first, second)
    assert.equal(resolveQqbotHome(`  ${absolute}  `, home), absolute)
    assert.equal(resolveQqbotHome(join(first, second), home), join(home, '.dsh-qqbot'))
    assert.equal(resolveQqbotHome(' ', home), join(home, '.dsh-qqbot'))
  }), { seed: SEED, numRuns: 500 })
})

test('QQ identity changes are observed even when file size and modification time are unchanged', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-qq-identity-refresh-'))
  const file = join(directory, 'model-prefs.json')
  const timestamp = new Date('2024-01-01T00:00:00Z')
  try {
    await fc.assert(fc.asyncProperty(token, token, fc.boolean(), async (suffix, session, syncFirst) => {
      const before = `qqbot:bot:c2c:a${suffix}`
      const after = `qqbot:bot:c2c:b${suffix}`
      const save = async key => {
        await writeFile(file, JSON.stringify({ sessionIds: { [key]: session } }))
        await utimes(file, timestamp, timestamp)
      }
      await save(before)
      const reader = new QqIdentityReader(file)
      const first = syncFirst ? reader.inspectSync(session) : await reader.inspect(session)
      assert.equal(first.kind, 'qqbot')
      assert.equal(first.identity.key, before)
      await save(after)
      const second = syncFirst ? await reader.inspect(session) : reader.inspectSync(session)
      assert.equal(second.kind, 'qqbot')
      assert.equal(second.identity.key, after)
    }), { seed: SEED, numRuns: 50 })
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('an unchanged timestamp cannot hide a malformed mapping or a later recovery', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-qq-identity-invalid-'))
  const file = join(directory, 'model-prefs.json')
  const timestamp = new Date('2024-01-01T00:00:00Z')
  try {
    const valid = JSON.stringify({ sessionIds: { 'qqbot:bot:c2c:peer': 'target' } })
    const save = async content => { await writeFile(file, content); await utimes(file, timestamp, timestamp) }
    await save(valid)
    const reader = new QqIdentityReader(file)
    assert.equal(reader.inspectSync('target').kind, 'qqbot')
    await save(valid.slice(0, -1) + ']')
    assert.deepEqual(reader.inspectSync('target'), { kind: 'unknown', reason: 'invalid' })
    assert.deepEqual(await reader.inspect('target'), { kind: 'unknown', reason: 'invalid' })
    await save(valid)
    assert.equal((await reader.inspect('target')).kind, 'qqbot')
    const signal = new AbortController()
    signal.abort()
    await assert.rejects(reader.inspect('target', signal.signal), { name: 'AbortError' })
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('mutating returned identities or lists never changes later identity checks', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-qq-identity-snapshot-'))
  const file = join(directory, 'model-prefs.json')
  try {
    await fc.assert(fc.asyncProperty(token, token, token, fc.boolean(), async (app, peer, mutation, listFirst) => {
      const key = `qqbot:${app}:c2c:${peer}`
      await writeFile(file, JSON.stringify({ sessionIds: { [key]: 'target' } }))
      const reader = new QqIdentityReader(file), expected = parseQqIdentity(key)
      const first = listFirst ? (await reader.list())[0] : reader.inspectSync('target').identity
      first.key = `qqbot:wrong:c2c:${mutation}`
      first.appId = mutation
      first.peerId = mutation
      first.scope = 'group'
      assert.deepEqual(reader.inspectSync('target'), { kind: 'qqbot', identity: expected })
      assert.deepEqual(await reader.inspect('target'), { kind: 'qqbot', identity: expected })
      const listing = await reader.list()
      assert.deepEqual(listing, [expected])
      listing[0].key = 'corrupted'
      listing.pop()
      assert.deepEqual(await reader.list(), [expected])
      assert.deepEqual(await reader.resolve('target'), expected)
    }), { seed: SEED + 1, numRuns: 80 })
  } finally { await unlink(file).catch(() => {}); await rmdir(directory) }
})

test('identity mappings remain readable after repeated file growth and shrinkage', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-qq-identity-sizes-'))
  const file = join(directory, 'model-prefs.json')
  try {
    const key = 'qqbot:bot:c2c:peer', expected = parseQqIdentity(key), reader = new QqIdentityReader(file)
    await fc.assert(fc.asyncProperty(
      fc.array(fc.constantFrom(0, 1, 4095, 8191, 8192, 8193, 16383, 65535), { minLength: 1, maxLength: 8 }),
      async sizes => {
        for (const size of sizes) {
          await writeFile(file, JSON.stringify({ sessionIds: { [key]: 'target' }, padding: 'x'.repeat(size) }))
          assert.deepEqual(reader.inspectSync('target'), { kind: 'qqbot', identity: expected })
          assert.deepEqual(await reader.inspect('target'), { kind: 'qqbot', identity: expected })
        }
      },
    ), { seed: SEED + 2, numRuns: 50 })
  } finally { await unlink(file).catch(() => {}); await rmdir(directory) }
})

test('identity mappings enforce the eight MiB limit and recover after an oversized file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-qq-identity-limit-'))
  const file = join(directory, 'model-prefs.json')
  const limit = 8 * 1024 * 1024, key = 'qqbot:bot:c2c:peer'
  const prefix = JSON.stringify({ sessionIds: { [key]: 'target' }, padding: '' }).slice(0, -2)
  const valid = `${prefix}${'x'.repeat(limit - Buffer.byteLength(prefix) - 2)}\"}`
  try {
    assert.equal(Buffer.byteLength(valid), limit)
    const reader = new QqIdentityReader(file)
    await writeFile(file, valid)
    assert.equal(reader.inspectSync('target').kind, 'qqbot')
    await writeFile(file, `${valid} `)
    assert.deepEqual(reader.inspectSync('target'), { kind: 'unknown', reason: 'invalid' })
    assert.deepEqual(await reader.inspect('target'), { kind: 'unknown', reason: 'invalid' })
    await writeFile(file, JSON.stringify({ sessionIds: { [key]: 'target' } }))
    assert.equal(reader.inspectSync('target').kind, 'qqbot')
  } finally { await unlink(file).catch(() => {}); await rmdir(directory) }
})

test('short synchronous reads preserve the mapping and read failures close their file handle', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-qq-identity-partial-'))
  const file = join(directory, 'model-prefs.json')
  const originalRead = fs.readSync, originalClose = fs.closeSync
  try {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 100, max: 12000 }), fc.integer({ min: 1, max: 500 }), fc.boolean(),
      async (size, chunkSize, fail) => {
        const key = 'qqbot:bot:c2c:peer', expected = parseQqIdentity(key)
        await writeFile(file, JSON.stringify({ sessionIds: { [key]: 'target' }, padding: 'x'.repeat(size) }))
        const reader = new QqIdentityReader(file)
        let handle, reads = 0, closes = 0, result
        t.mock.method(fs, 'readSync', (fd, buffer, offset, length, position) => {
          handle ??= fd
          reads += 1
          if (fail && reads === 2) throw Object.assign(new Error('injected read failure'), { code: 'EIO' })
          return originalRead(fd, buffer, offset, Math.min(length, chunkSize), position)
        })
        t.mock.method(fs, 'closeSync', fd => { if (fd === handle) closes += 1; return originalClose(fd) })
        syncBuiltinESMExports()
        try { result = reader.inspectSync('target') } finally { t.mock.restoreAll(); syncBuiltinESMExports() }
        assert.equal(closes, 1)
        if (fail) assert.deepEqual(result, { kind: 'unknown', reason: 'invalid' })
        else assert.deepEqual(result, { kind: 'qqbot', identity: expected })
        assert.deepEqual(reader.inspectSync('target'), { kind: 'qqbot', identity: expected })
      },
    ), { seed: SEED + 3, numRuns: 40 })
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); await unlink(file).catch(() => {}); await rmdir(directory) }
})
