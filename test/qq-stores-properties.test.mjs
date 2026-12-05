import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import { mkdtemp, mkdir, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import timers from 'node:timers/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { QqMemoryStore } = await loadClientModule('src/host/qqbot-memory.ts')
const { QqVoiceStore } = await loadClientModule('src/host/qqbot-voice-store.ts')
const { releaseFileLock } = await loadClientModule('src/host/file-lock.ts')
const { StudioDiskStore } = await loadClientModule('src/host/studio-store.ts')
const signal = () => new AbortController().signal
const hash = value => createHash('sha256').update(value).digest('hex')
const guardPath = (lock, holder) => lock.endsWith('.release') ? join(dirname(lock), `.dsh-release-${hash(holder)}.release`) : `${lock}.${hash(holder)}.release`

async function exitedChildPid() {
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true })
  const [code] = await once(child, 'exit')
  assert.equal(code, 0)
  return child.pid
}

async function sandbox(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-qq-store-properties-'))
  t.after(async () => {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()))
    assert.ok(basename(root).startsWith('dsh-qq-store-properties-'))
    await rm(root, { recursive: true, force: true })
  })
  return root
}

async function assertNoTemporaryFiles(store) {
  assert.deepEqual((await readdir(store.directory)).filter(name => /\.(?:lock|tmp|release)$/u.test(name)), [])
}

test('generated concurrent QQ memory and voice writes are serialized without losing completed updates', async t => {
  const root = await sandbox(t)
  let sequence = 0
  await fc.assert(fc.asyncProperty(fc.array(fc.string({ maxLength: 20 }), { minLength: 2, maxLength: 5 }), async values => {
    const key = `qqbot:bot:c2c:peer${sequence++}`
    const memories = values.map(() => new QqMemoryStore('profile', join(root, 'memory')))
    const voices = values.map(() => new QqVoiceStore('profile', join(root, 'voices')))
    const committed = []
    let validating = 0, peakValidating = 0
    await Promise.all([
      ...values.map((value, index) => memories[index].update(key, state => {
        state.entries.push({ id: `entry${index}`, kind: 'preference', text: `x${value}`, updatedAt: 1 })
      })),
      ...values.map((value, index) => voices[index].save(key, `voice${index}${value}`, signal(), async () => {
        peakValidating = Math.max(peakValidating, ++validating)
        await new Promise(resolveWait => setTimeout(resolveWait, 5))
        committed.push(index)
        validating -= 1
      })),
    ])
    const stored = await memories[0].load(key)
    assert.deepEqual(stored.entries.map(entry => entry.id).sort(), values.map((_value, index) => `entry${index}`).sort())
    for (const [index, value] of values.entries()) assert.equal(stored.entries.find(entry => entry.id === `entry${index}`).text, `x${value}`)
    assert.equal(await voices[0].load(key), `voice${committed.at(-1)}${values[committed.at(-1)]}`)
    assert.equal(peakValidating, 1)
    await assertNoTemporaryFiles(memories[0]); await assertNoTemporaryFiles(voices[0])
  }), { seed: 0x51570, numRuns: 8 })
})

test('failed validation and canceled lock wait leave both QQ stores unchanged and reusable', async t => {
  const root = await sandbox(t)
  let sequence = 0
  await fc.assert(fc.asyncProperty(fc.constantFrom('memory', 'voice'), fc.string({ maxLength: 30 }), async (kind, value) => {
    const key = `qqbot:bot:c2c:peer${sequence++}`
    const store = kind === 'memory' ? new QqMemoryStore('profile', root) : new QqVoiceStore('profile', root)
    const write = (text, controller, validate = async () => {}) => kind === 'memory'
      ? store.update(key, state => { state.entries = [{ id: 'id', kind: 'preference', text, updatedAt: 1 }] }, controller.signal)
      : store.save(key, text, controller.signal, validate)
    const read = async () => kind === 'memory' ? (await store.load(key)).entries[0]?.text : await store.load(key)
    await write('original', new AbortController())
    const failure = new Error('validation-rejected')
    if (kind === 'memory') {
      await assert.rejects(store.update(key, () => { throw failure }, signal()), error => error === failure)
    } else await assert.rejects(write('rejected', new AbortController(), async () => { throw failure }), error => error === failure)
    assert.equal(await read(), 'original')
    await assertNoTemporaryFiles(store)

    const path = kind === 'memory' ? store.path(key) : join(store.directory, `${hash(key)}.json`)
    const lock = `${path}.lock`, holder = `${process.pid}:test-holder`
    await writeFile(lock, holder, { flag: 'wx' })
    const controller = new AbortController(), pending = write('canceled', controller)
    await new Promise(resolveWait => setTimeout(resolveWait, 20))
    controller.abort()
    await assert.rejects(pending, { name: 'AbortError' })
    assert.equal(await read(), 'original')
    assert.equal(await readFile(lock, 'utf8'), holder)
    await rm(lock)
    await write(`x${value}`, new AbortController())
    assert.equal(await read(), `x${value}`)
    await assertNoTemporaryFiles(store)
  }), { seed: 0x51571, numRuns: 12 })
})

test('both QQ stores recover generated stale locks before committing', async t => {
  const root = await sandbox(t)
  let sequence = 0
  await fc.assert(fc.asyncProperty(fc.constantFrom('memory', 'voice'), fc.string({ maxLength: 30 }), async (kind, value) => {
    const key = `qqbot:bot:c2c:peer${sequence++}`
    const store = kind === 'memory' ? new QqMemoryStore('profile', root) : new QqVoiceStore('profile', root)
    const path = kind === 'memory' ? store.path(key) : join(store.directory, `${hash(key)}.json`)
    await mkdir(store.directory, { recursive: true })
    await writeFile(`${path}.lock`, `stale:${value}`, { flag: 'wx' })
    const old = new Date(Date.now() - 10 * 60 * 1000)
    await utimes(`${path}.lock`, old, old)
    if (kind === 'memory') {
      await store.update(key, state => { state.entries.push({ id: 'id', kind: 'preference', text: `x${value}`, updatedAt: 1 }) })
      assert.equal((await store.load(key)).entries[0].text, `x${value}`)
    } else {
      await store.save(key, `x${value}`, signal(), async () => {})
      assert.equal(await store.load(key), `x${value}`)
    }
    await assertNoTemporaryFiles(store)
  }), { seed: 0x51572, numRuns: 8 })
})

test('generated competing stale-lock removals never delete a replacement generation', async t => {
  const root = await sandbox(t)
  let sequence = 0
  const tokenArb = fc.array(fc.constantFrom('a', 'b', '中', '😀', '\n'), { maxLength: 30 }).map(chars => chars.join(''))
  await fc.assert(fc.asyncProperty(tokenArb, async token => {
    const lock = join(root, `guard-${sequence++}.lock`), stale = `old:${token}`, replacement = `new:${token}`
    await writeFile(lock, stale, { flag: 'wx' })
    const results = await Promise.all([releaseFileLock(lock, stale), releaseFileLock(lock, stale)])
    assert.equal(results.filter(Boolean).length, 1)
    await assert.rejects(readFile(lock), { code: 'ENOENT' })
    await writeFile(lock, replacement, { flag: 'wx' })
    assert.equal(await releaseFileLock(lock, stale), false)
    assert.equal(await readFile(lock, 'utf8'), replacement)
  }), { seed: 0xed30bb0, numRuns: 30 })
  assert.deepEqual((await readdir(root)).filter(name => name.endsWith('.release')), [])
})

test('old live or unidentifiable release guards are never reclaimed as abandoned', async t => {
  const root = await sandbox(t), holder = 'old-lock'
  const legacy = ['', 'unknown-holder', `${process.pid}:not-a-uuid`, `${process.pid}:${randomUUID()}`]
  for (const [index, owner] of legacy.entries()) {
    const lock = join(root, `held-${index}.lock`), guard = `${lock}.${hash(holder)}.release`
    await writeFile(lock, holder); await writeFile(guard, owner)
    const old = new Date(Date.now() - 10 * 60 * 1000)
    await utimes(guard, old, old)
    assert.equal(await releaseFileLock(lock, holder), false)
    assert.equal(await readFile(lock, 'utf8'), holder)
    assert.equal(await readFile(guard, 'utf8'), owner)
  }
})

test('a recently created guard is left alone even when its owner has exited', async t => {
  const root = await sandbox(t), deadPid = await exitedChildPid()
  const lock = join(root, 'fresh.lock'), holder = 'old-lock', guard = guardPath(lock, holder)
  const owner = `${deadPid}:${randomUUID()}`
  await writeFile(lock, holder); await writeFile(guard, owner)
  assert.equal(await releaseFileLock(lock, holder), false)
  assert.equal(await readFile(lock, 'utf8'), holder)
  assert.equal(await readFile(guard, 'utf8'), owner)
})

test('generated abandoned release guards from dead processes are recovered without deleting replacements', async t => {
  const root = await sandbox(t)
  const deadPid = await exitedChildPid()
  let sequence = 0
  const text = fc.array(fc.constantFrom('a', 'b', '中', '😀', '\n'), { maxLength: 20 }).map(chars => chars.join(''))
  await fc.assert(fc.asyncProperty(text, fc.integer({ min: 2, max: 5 }), async (part, count) => {
    const lock = join(root, `abandoned-${sequence++}.lock`), holder = `stale:${part}`
    const guard = `${lock}.${hash(holder)}.release`
    await writeFile(lock, holder)
    await writeFile(guard, `${deadPid}:${randomUUID()}`)
    const old = new Date(Date.now() - 10 * 60 * 1000)
    await utimes(guard, old, old)
    const results = await Promise.all(Array.from({ length: count }, () => releaseFileLock(lock, holder)))
    assert.equal(results.filter(Boolean).length, 1)
    await assert.rejects(readFile(lock), { code: 'ENOENT' })
    await assert.rejects(readFile(guard), { code: 'ENOENT' })
    const replacement = `replacement:${part}`
    await writeFile(lock, replacement)
    assert.equal(await releaseFileLock(lock, holder), false)
    assert.equal(await readFile(lock, 'utf8'), replacement)
  }), { seed: 0x136bb0, numRuns: 12 })
  assert.deepEqual((await readdir(root)).filter(name => name.endsWith('.release')), [])
})

test('a process exiting immediately after creating its release guard can be recovered', async t => {
  const root = await sandbox(t), lock = join(root, 'crashed.lock'), holder = 'stale-holder'
  const guard = guardPath(lock, holder)
  await writeFile(lock, holder)
  const script = `
    import fs from 'node:fs/promises'
    import { syncBuiltinESMExports } from 'node:module'
    import { loadClientModule } from ${JSON.stringify(new URL('./helpers/client-modules.mjs', import.meta.url).href)}
    const [lock, holder, guard] = process.argv.slice(1)
    const { releaseFileLock } = await loadClientModule('src/host/file-lock.ts')
    const write = fs.writeFile
    fs.writeFile = async (path, ...args) => {
      const result = await write(path, ...args)
      if (path === guard) process.exit(0)
      return result
    }
    syncBuiltinESMExports()
    await releaseFileLock(lock, holder)
    process.exit(1)
  `
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, lock, holder, guard], { stdio: 'ignore', windowsHide: true })
  const [code] = await once(child, 'exit')
  assert.equal(code, 0)
  assert.match(await readFile(guard, 'utf8'), new RegExp(`^${child.pid}:`))
  const old = new Date(Date.now() - 10 * 60 * 1000)
  await utimes(guard, old, old)
  assert.equal(await releaseFileLock(lock, holder), true)
  await assert.rejects(readFile(lock), { code: 'ENOENT' })
  await assert.rejects(readFile(guard), { code: 'ENOENT' })
})

test('an empty guard left by a crash during creation is preserved as unidentifiable', async t => {
  const root = await sandbox(t), lock = join(root, 'partial.lock'), holder = 'stale-holder'
  const guard = guardPath(lock, holder)
  await writeFile(lock, holder)
  const script = `
    import fs from 'node:fs/promises'
    import { syncBuiltinESMExports } from 'node:module'
    import { loadClientModule } from ${JSON.stringify(new URL('./helpers/client-modules.mjs', import.meta.url).href)}
    const [lock, holder, guard] = process.argv.slice(1)
    const { releaseFileLock } = await loadClientModule('src/host/file-lock.ts')
    const write = fs.writeFile
    fs.writeFile = async (path, ...args) => {
      if (path === guard) { const file = await fs.open(path, 'wx', 0o600); await file.close(); process.exit(0) }
      return write(path, ...args)
    }
    syncBuiltinESMExports()
    await releaseFileLock(lock, holder)
    process.exit(1)
  `
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, lock, holder, guard], { stdio: 'ignore', windowsHide: true })
  const [code] = await once(child, 'exit')
  assert.equal(code, 0)
  assert.equal(await readFile(guard, 'utf8'), '')
  const old = new Date(Date.now() - 10 * 60 * 1000)
  await utimes(guard, old, old)
  assert.equal(await releaseFileLock(lock, holder), false)
  assert.equal(await readFile(lock, 'utf8'), holder)
  assert.equal(await readFile(guard, 'utf8'), '')
})

test('independent processes serialize recovery of the same abandoned guard', async t => {
  const root = await sandbox(t), deadPid = await exitedChildPid()
  const lock = join(root, 'multiprocess.lock'), holder = 'stale-holder', guard = guardPath(lock, holder)
  await writeFile(lock, holder); await writeFile(guard, `${deadPid}:${randomUUID()}`)
  const old = new Date(Date.now() - 10 * 60 * 1000)
  await utimes(guard, old, old)
  const script = `
    import { loadClientModule } from ${JSON.stringify(new URL('./helpers/client-modules.mjs', import.meta.url).href)}
    const { releaseFileLock } = await loadClientModule('src/host/file-lock.ts')
    process.stdout.write(await releaseFileLock(process.argv[1], process.argv[2]) ? '1' : '0')
  `
  const run = async () => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, lock, holder], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let output = '', errors = ''
    child.stdout.setEncoding('utf8'); child.stdout.on('data', chunk => { output += chunk })
    child.stderr.setEncoding('utf8'); child.stderr.on('data', chunk => { errors += chunk })
    const [code] = await once(child, 'close')
    assert.equal(code, 0, errors)
    return output
  }
  const results = await Promise.all([run(), run(), run()])
  assert.deepEqual(results.sort(), ['0', '0', '1'])
  await assert.rejects(readFile(lock), { code: 'ENOENT' })
  await assert.rejects(readFile(guard), { code: 'ENOENT' })
  await writeFile(lock, 'replacement')
  assert.deepEqual(await Promise.all([run(), run()]), ['0', '0'])
  assert.equal(await readFile(lock, 'utf8'), 'replacement')
})

test('concurrent guard recovery preserves a replacement acquired immediately after removal', async t => {
  const root = await sandbox(t), deadPid = await exitedChildPid()
  let sequence = 0
  await fc.assert(fc.asyncProperty(fc.string({ maxLength: 20 }), fc.integer({ min: 2, max: 5 }), async (text, count) => {
    const lock = join(root, `racing-${sequence++}.lock`), holder = `old:${text}`, replacement = `new:${text}`
    const guard = guardPath(lock, holder), old = new Date(Date.now() - 10 * 60 * 1000)
    await writeFile(lock, holder); await writeFile(guard, `${deadPid}:${randomUUID()}`); await utimes(guard, old, old)
    const originalRemove = fs.rm, originalWrite = fs.writeFile
    let removals = 0
    fs.rm = async (path, ...args) => {
      await originalRemove(path, ...args)
      if (path === lock) { removals += 1; await originalWrite(lock, replacement, { flag: 'wx' }) }
    }
    syncBuiltinESMExports()
    try {
      const results = await Promise.all(Array.from({ length: count }, () => releaseFileLock(lock, holder)))
      assert.equal(results.filter(Boolean).length, 1)
      assert.equal(removals, 1)
      assert.equal(await readFile(lock, 'utf8'), replacement)
    } finally { fs.rm = originalRemove; syncBuiltinESMExports() }
  }), { seed: 0x136bb2, numRuns: 15 })
})

test('failed lock removal cleans its guard and a transient guard-read failure cannot strand it', async t => {
  const root = await sandbox(t), lock = join(root, 'failure.lock'), holder = 'old-owner'
  const guard = guardPath(lock, holder), failure = Object.assign(new Error('removal-failed'), { code: 'EIO' })
  const originalRemove = fs.rm, originalRead = fs.readFile
  await writeFile(lock, holder)
  fs.rm = async (path, ...args) => {
    if (path === lock) throw failure
    return originalRemove(path, ...args)
  }
  syncBuiltinESMExports()
  try {
    await assert.rejects(releaseFileLock(lock, holder), error => error === failure)
    assert.equal(await readFile(lock, 'utf8'), holder)
    await assert.rejects(readFile(guard), { code: 'ENOENT' })
  } finally { fs.rm = originalRemove; syncBuiltinESMExports() }

  fs.readFile = async (path, ...args) => {
    if (path === guard) throw Object.assign(new Error('guard-read-denied'), { code: 'EACCES' })
    return originalRead(path, ...args)
  }
  syncBuiltinESMExports()
  try { assert.equal(await releaseFileLock(lock, holder), true) }
  finally { fs.readFile = originalRead; syncBuiltinESMExports() }
  await assert.rejects(readFile(guard), { code: 'ENOENT' })
})

test('abandoned guard chains recover within their limit without touching live guards', async t => {
  const root = await sandbox(t), deadPid = await exitedChildPid()
  const old = new Date(Date.now() - 10 * 60 * 1000)
  let sequence = 0
  const createChain = async (depth, liveLast = false) => {
    const primary = join(root, `nested-${sequence++}.lock`), firstHolder = 'stale-primary'
    await writeFile(primary, firstHolder)
    const guards = []
    let path = primary, holder = firstHolder
    for (let index = 0; index < depth; index += 1) {
      const guard = guardPath(path, holder)
      holder = `${liveLast && index === depth - 1 ? process.pid : deadPid}:${randomUUID()}`
      await writeFile(guard, holder); await utimes(guard, old, old)
      guards.push({ path: guard, holder }); path = guard
    }
    return { primary, firstHolder, guards }
  }
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 5 }), async depth => {
    const chain = await createChain(depth)
    assert.equal(await releaseFileLock(chain.primary, chain.firstHolder), true)
    for (const file of [chain.primary, ...chain.guards.map(guard => guard.path)]) await assert.rejects(readFile(file), { code: 'ENOENT' })
  }), { seed: 0x136bb1, numRuns: 10 })
  for (const chain of [await createChain(3, true), await createChain(9)]) {
    assert.equal(await releaseFileLock(chain.primary, chain.firstHolder), false)
    assert.equal(await readFile(chain.primary, 'utf8'), chain.firstHolder)
    for (const guard of chain.guards) assert.equal(await readFile(guard.path, 'utf8'), guard.holder)
  }
})

test('QQ memory, voice and Studio recover a dead owner’s abandoned release guard', async t => {
  const root = await sandbox(t), deadPid = await exitedChildPid(), key = 'qqbot:bot:c2c:peer'
  const old = new Date(Date.now() - 10 * 60 * 1000)
  const memory = new QqMemoryStore('profile', join(root, 'memory')), voice = new QqVoiceStore('profile', join(root, 'voice'))
  const studio = new StudioDiskStore(join(root, 'studio'))
  for (const [kind, directory, lock] of [
    ['memory', memory.directory, `${memory.path(key)}.lock`],
    ['voice', voice.directory, join(voice.directory, `${hash(key)}.json.lock`)],
    ['studio', studio.root, join(studio.root, 'manifest.lock')],
  ]) {
    await mkdir(directory, { recursive: true })
    const holder = `${deadPid}:${randomUUID()}`, guard = guardPath(lock, holder)
    await writeFile(lock, holder); await writeFile(guard, `${deadPid}:${randomUUID()}`)
    await Promise.all([utimes(lock, old, old), utimes(guard, old, old)])
    if (kind === 'memory') {
      await memory.update(key, state => { state.memoryEnabled = false })
      assert.equal((await memory.load(key)).memoryEnabled, false)
    } else if (kind === 'voice') {
      await voice.save(key, 'voice', signal(), async () => {})
      assert.equal(await voice.load(key), 'voice')
    } else {
      const release = await studio.open()
      await assert.rejects(new StudioDiskStore(studio.root).open(), { code: 'studio-store-busy' })
      await release()
    }
    await assert.rejects(readFile(guard), { code: 'ENOENT' })
    await assertNoTemporaryFiles({ directory })
  }
})

test('an old but live lock returns each store’s busy error and never removes the holder', async t => {
  const root = await sandbox(t), key = 'qqbot:bot:c2c:locked'
  const memory = new QqMemoryStore('profile', join(root, 'memory')), voice = new QqVoiceStore('profile', join(root, 'voice'))
  const memoryLock = `${memory.path(key)}.lock`, voiceLock = join(voice.directory, `${hash(key)}.json.lock`)
  const holder = `${process.pid}:held-by-test`
  await Promise.all([mkdir(memory.directory, { recursive: true }), mkdir(voice.directory, { recursive: true })])
  await Promise.all([writeFile(memoryLock, holder, { flag: 'wx' }), writeFile(voiceLock, holder, { flag: 'wx' })])
  const old = new Date(Date.now() - 10 * 60 * 1000)
  await Promise.all([utimes(memoryLock, old, old), utimes(voiceLock, old, old)])
  const pendingMemory = assert.rejects(memory.update(key, state => { state.memoryEnabled = false }), { code: 'qqbot-memory-busy', status: 409 })
  const pendingVoice = assert.rejects(voice.save(key, 'voice', signal(), async () => {}), { code: 'qqbot-voice-store-busy', status: 502 })
  await Promise.all([pendingMemory, pendingVoice])
  assert.equal(await readFile(memoryLock, 'utf8'), holder)
  assert.equal(await readFile(voiceLock, 'utf8'), holder)
  assert.equal((await memory.load(key)).memoryEnabled, true)
  assert.equal(await voice.load(key), null)
  await Promise.all([rm(memoryLock), rm(voiceLock)])
  await memory.update(key, state => { state.memoryEnabled = false })
  await voice.save(key, 'voice', signal(), async () => {})
  assert.equal((await memory.load(key)).memoryEnabled, false)
  assert.equal(await voice.load(key), 'voice')
  await assertNoTemporaryFiles(memory); await assertNoTemporaryFiles(voice)
})

test('a shared custom directory cannot silently overwrite saved memory with a voice preference', async t => {
  const root = await sandbox(t), key = 'qqbot:bot:c2c:peer'
  const memory = new QqMemoryStore('profile', root), voice = new QqVoiceStore('profile', root)
  await memory.update(key, state => { state.entries.push({ id: 'id', kind: 'preference', text: 'kept', updatedAt: 1 }) })
  const outcome = await voice.save(key, 'new-voice', signal(), async () => {}).then(() => null, error => error)
  if (outcome) assert.equal(outcome.code, 'qqbot-voice-store-corrupt')
  else assert.equal(await voice.load(key), 'new-voice')
  assert.equal((await memory.load(key)).entries[0].text, 'kept')
})

test('Windows lock permission exhaustion preserves each store’s existing error contract', { skip: process.platform !== 'win32' }, async t => {
  const root = await sandbox(t), key = 'qqbot:bot:c2c:permission'
  const memory = new QqMemoryStore('profile', join(root, 'memory')), voice = new QqVoiceStore('profile', join(root, 'voice'))
  const memoryLock = `${memory.path(key)}.lock`, voiceLock = join(voice.directory, `${hash(key)}.json.lock`)
  const memoryPermission = Object.assign(new Error('memory-lock-denied'), { code: 'EPERM' })
  const voicePermission = Object.assign(new Error('voice-lock-denied'), { code: 'EPERM' })
  const originalWrite = fs.writeFile, originalDelay = timers.setTimeout
  fs.writeFile = async (path, ...args) => {
    if (path === memoryLock) throw memoryPermission
    if (path === voiceLock) throw voicePermission
    return originalWrite(path, ...args)
  }
  timers.setTimeout = async () => undefined
  syncBuiltinESMExports()
  try {
    await Promise.all([
      assert.rejects(memory.update(key, state => { state.memoryEnabled = false }), error => error === memoryPermission),
      assert.rejects(voice.save(key, 'voice', signal(), async () => {}), { code: 'qqbot-voice-store-busy', status: 502 }),
    ])
    assert.equal((await memory.load(key)).memoryEnabled, true)
    assert.equal(await voice.load(key), null)
  } finally {
    fs.writeFile = originalWrite; timers.setTimeout = originalDelay; syncBuiltinESMExports()
  }
})
