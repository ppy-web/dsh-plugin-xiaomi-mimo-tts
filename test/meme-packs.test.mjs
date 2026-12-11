import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { crc32, deflateRawSync } from 'node:zlib'

const sourceRoot = new URL('../src/', import.meta.url).href
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(sourceRoot) && specifier.startsWith('.') && specifier.endsWith('.js')) {
      return next(specifier.slice(0, -3) + '.ts', context)
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.startsWith(sourceRoot) || !url.endsWith('.ts')) return next(url, context)
    const { source } = next(url, { ...context, format: 'module' })
    return { format: 'module', source: stripTypeScriptTypes(String(source), { mode: 'transform', sourceUrl: url }) }
  },
})

const { TTS_DESKTOP_WRITE_HEADER } = await import('../src/constants.ts')
const { MemeCatalogClient, parseMemeCatalog } = await import('../src/host/qqbot-meme-catalog.ts')
const { buildLocalMemeCatalog, readLocalMemeCatalog, readSharedDshMemePacks } = await import('../src/host/qqbot-meme-index.ts')
const { buildMemePromptSummary, normalizeMemeMood, pickMemeFromList } = await import('../src/host/qqbot-meme-moods.ts')
const { handleMemePacksRequest } = await import('../src/host/qqbot-meme-routes.ts')
const { QqbotMemeStore } = await import('../src/host/qqbot-meme-store.ts')
const { buildStoreZip, extractSafeMemeZip } = await import('../src/host/qqbot-meme-zip.ts')
const { cachedWhalePersona } = await import('../src/host/whale-persona.ts')
const { DEFAULT_WHALE_SETTINGS } = await import('../src/types/whale.ts')

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function buildDeflateZip(files) {
  const localParts = []
  const centralParts = []
  let offset = 0
  for (const file of files) {
    const raw = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data)
    const compressed = deflateRawSync(raw)
    const nameBuf = Buffer.from(file.name, 'utf8')
    const checksum = crc32(raw) >>> 0

    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(0x0800, 6)
    lh.writeUInt16LE(8, 8)
    lh.writeUInt32LE(checksum, 14)
    lh.writeUInt32LE(compressed.length, 18)
    lh.writeUInt32LE(raw.length, 22)
    lh.writeUInt16LE(nameBuf.length, 26)
    localParts.push(lh, nameBuf, compressed)

    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(20, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(0x0800, 8)
    ch.writeUInt16LE(8, 10)
    ch.writeUInt32LE(checksum, 16)
    ch.writeUInt32LE(compressed.length, 20)
    ch.writeUInt32LE(raw.length, 24)
    ch.writeUInt16LE(nameBuf.length, 28)
    ch.writeUInt32LE(offset, 42)
    centralParts.push(ch, nameBuf)

    offset += lh.length + nameBuf.length + compressed.length
  }
  const cdSize = centralParts.reduce((sum, part) => sum + part.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(cdSize, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, ...centralParts, eocd])
}

async function createSamplePackZip(tempDir, options = {}) {
  const id = options.id ?? 'whale-girl-emoji'
  const version = options.version ?? '1.0.1'
  const name = options.name ?? '鲸鱼娘表情包'
  const dbFile = join(tempDir, `${id}-${version}-${Math.random().toString(16).slice(2)}.db`)
  const db = new DatabaseSync(dbFile)
  try {
    db.exec(`CREATE TABLE memes (
      path TEXT PRIMARY KEY,
      tag TEXT,
      file_name TEXT,
      caption TEXT,
      keywords TEXT
    )`)
    const insert = db.prepare('INSERT INTO memes (path, tag, file_name, caption, keywords) VALUES (?, ?, ?, ?, ?)')
    const rows = options.rows ?? [
      ['memes/happy/ok.webp', 'happy', 'ok.webp', '比心得意', '开心 点赞'],
      ['memes/like/love.jpg', 'like', 'love.jpg', '超级喜欢贴贴', '比心 喜欢'],
      ['memes/confused/what.png', 'confused', 'what.png', '满头问号懵了', '疑惑 问号'],
    ]
    for (const row of rows) insert.run(...row)
  } finally {
    db.close()
  }
  const dbBytes = readFileSync(dbFile)
  const manifest = JSON.stringify({
    id,
    name,
    version,
    description: options.description ?? '测试社区表情包',
    maintainer: options.maintainer ?? 'Luocheng114',
    license: options.license ?? 'noncommercial-fan',
  })
  const entries = [
    { name: 'manifest.json', data: manifest },
    { name: 'index.db', data: dbBytes },
    ...(options.images ?? [
      { name: 'memes/happy/ok.webp', data: Buffer.from('RIFFtestwebp') },
      { name: 'memes/like/love.jpg', data: Buffer.from('FFD8testjpg') },
      { name: 'memes/confused/what.png', data: Buffer.from('PNGtestpng') },
    ]),
  ]
  return options.deflate ? buildDeflateZip(entries) : buildStoreZip(entries)
}

async function startLocalServer(handler) {
  const server = http.createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve())),
  }
}

test('extractSafeMemeZip supports STORE & DEFLATE and blocks traversal, symlinks, scripts, and bad CRC', () => {
  const storeZip = buildStoreZip([
    { name: 'manifest.json', data: '{"id":"demo"}' },
    { name: 'memes/happy/hi.webp', data: Buffer.from('img-webp') },
    { name: '__MACOSX/._hi.webp', data: Buffer.from('junk') },
    { name: 'README.md', data: 'ignored doc' },
  ])
  const storeEntries = extractSafeMemeZip(storeZip)
  assert.deepEqual(storeEntries.map(entry => entry.path), ['manifest.json', 'memes/happy/hi.webp'])

  const deflateZip = buildDeflateZip([
    { name: 'manifest.json', data: '{"id":"demo"}' },
    { name: 'memes/sad/cry.gif', data: Buffer.from('gif-data-repeated-'.repeat(20)) },
  ])
  const deflateEntries = extractSafeMemeZip(deflateZip)
  assert.equal(deflateEntries.length, 2)
  assert.equal(deflateEntries[1].data.toString(), 'gif-data-repeated-'.repeat(20))

  const traversalZip = buildStoreZip([{ name: '../evil.webp', data: 'x' }])
  assert.throws(() => extractSafeMemeZip(traversalZip), { code: 'pack-invalid' })

  const absZip = buildStoreZip([{ name: '/etc/passwd', data: 'x' }])
  assert.throws(() => extractSafeMemeZip(absZip), { code: 'pack-invalid' })

  const symlinkZip = buildStoreZip([{ name: 'memes/happy/link.webp', data: 'x', externalAttrs: (0o120777 << 16) >>> 0 }])
  assert.throws(() => extractSafeMemeZip(symlinkZip), { code: 'pack-invalid' })

  const scriptZip = buildStoreZip([{ name: 'memes/happy/evil.js', data: 'alert(1)' }])
  assert.throws(() => extractSafeMemeZip(scriptZip), { code: 'pack-invalid' })

  const badCrcZip = buildStoreZip([{ name: 'memes/happy/hi.webp', data: 'real', crcOverride: 0x12345678 }])
  assert.throws(() => extractSafeMemeZip(badCrcZip), { code: 'pack-invalid' })

  const hugeZip = buildStoreZip([{ name: 'memes/happy/big.webp', data: Buffer.alloc(1024) }])
  assert.throws(() => extractSafeMemeZip(hugeZip, { maxEntryBytes: 128 }), { code: 'pack-too-large' })
})

test('index conversion reads SQLite safely, skips unsafe paths, falls back to directory scan, and builds compact summary', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-meme-index-'))
  try {
    mkdirSync(join(dir, 'memes', 'like'), { recursive: true })
    writeFileSync(join(dir, 'memes', 'like', 'a.webp'), 'ok')
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ id: 'pack-a', name: '测试包', version: '1.2.0' }))
    const db = new DatabaseSync(join(dir, 'index.db'))
    try {
      db.exec('CREATE TABLE memes (path TEXT PRIMARY KEY, tag TEXT, file_name TEXT, caption TEXT, keywords TEXT, use_when TEXT)')
      db.prepare('INSERT INTO memes VALUES (?, ?, ?, ?, ?, ?)').run('memes/like/a.webp', 'like', 'a.webp', '开心比心', '点赞', '感谢对方')
      db.prepare('INSERT INTO memes VALUES (?, ?, ?, ?, ?, ?)').run('../escape.webp', 'happy', 'escape.webp', '越界', '', '')
      db.prepare('INSERT INTO memes VALUES (?, ?, ?, ?, ?, ?)').run('memes/like/missing.webp', 'happy', 'missing.webp', '缺失', '', '')
    } finally {
      db.close()
    }

    const catalog = buildLocalMemeCatalog(dir, { id: 'pack-a' })
    assert.equal(catalog.memes.length, 1)
    assert.equal(catalog.memes[0].tag, 'happy')
    assert.equal(catalog.memes[0].fineTag, 'like')
    assert.equal(normalizeMemeMood('sigh'), 'sad')
    assert.equal(normalizeMemeMood('', '好困想睡觉'), 'daily')

    await writeFile(join(dir, 'catalog.json'), JSON.stringify(catalog))
    const loaded = readLocalMemeCatalog(dir)
    assert.ok(loaded)
    assert.equal(loaded.memes.length, 1)

    const summary = buildMemePromptSummary(loaded.memes, loaded.meta.name)
    assert.match(summary, /测试包/)
    assert.match(summary, /happy/)

    // 避开最近发过的图
    const two = [
      { id: '1', tag: 'happy', fineTag: 'happy', caption: '图一', keywords: '', path: '/a.webp', packId: 'p' },
      { id: '2', tag: 'happy', fineTag: 'happy', caption: '图二', keywords: '', path: '/b.webp', packId: 'p' },
    ]
    assert.equal(pickMemeFromList(two, { tag: 'happy', excludePaths: ['/a.webp'] }, () => 0)?.path, '/b.webp')

    // 共享目录只读扫描
    const sharedRoot = join(dir, 'shared')
    const sharedPack = join(sharedRoot, 'dafeiyu-001')
    mkdirSync(join(sharedPack, 'memes', 'happy'), { recursive: true })
    writeFileSync(join(sharedPack, 'memes', 'happy', 'ok.jpg'), 'jpg')
    const sdb = new DatabaseSync(join(sharedPack, 'index.db'))
    try {
      sdb.exec('CREATE TABLE memes (path TEXT PRIMARY KEY, tag TEXT, file_name TEXT, caption TEXT, keywords TEXT)')
      sdb.prepare('INSERT INTO memes VALUES (?, ?, ?, ?, ?)').run('memes/happy/ok.jpg', 'happy', 'ok.jpg', '好耶', '开心')
    } finally {
      sdb.close()
    }
    const shared = readSharedDshMemePacks(sharedRoot)
    assert.equal(shared.packs.length, 1)
    assert.equal(shared.memes.length, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('parseMemeCatalog keeps only verified ZIP entries and skips manifest-only packs', () => {
  const validSha = 'a'.repeat(64)
  const parsed = parseMemeCatalog({
    schemaVersion: 1,
    packs: [
      { id: 'whale-girl-emoji', name: '鲸鱼娘表情包', version: '1.0.1', count: 91, archiveUrl: 'https://example.com/a.zip', sha256: validSha },
      { id: 'deepseek-chan', name: '无ZIP包', version: '1.0.2', count: 128, manifestUrl: 'https://example.com/m.json' },
      { id: 'bad-sha', name: '坏校验', archiveUrl: 'https://example.com/b.zip', sha256: 'short' },
    ],
  })
  assert.deepEqual(parsed.map(pack => pack.id), ['whale-girl-emoji'])
})

test('QqbotMemeStore handles full install, sha256 mirror failover, update, remove, persona refresh, and dsh-meme delegation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-meme-store-'))
  const packsRoot = join(root, 'packs')
  const sharedRoot = join(root, 'shared-empty')
  const zipV1 = await createSamplePackZip(root, { id: 'whale-girl-emoji', version: '1.0.0', deflate: true })
  const zipV2 = await createSamplePackZip(root, {
    id: 'whale-girl-emoji',
    version: '1.0.1',
    rows: [
      ['memes/happy/ok.webp', 'happy', 'ok.webp', '新版开心比心', '开心'],
      ['memes/angry/hmph.webp', 'angry', 'hmph.webp', '哼生气了', '生气'],
    ],
    images: [
      { name: 'memes/happy/ok.webp', data: Buffer.from('RIFFnew1') },
      { name: 'memes/angry/hmph.webp', data: Buffer.from('RIFFnew2') },
    ],
  })
  let serveV2 = false
  let corruptFirstMirror = true

  const server = await startLocalServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname === '/catalog.json') {
      const currentZip = serveV2 ? zipV2 : zipV1
      const currentVersion = serveV2 ? '1.0.1' : '1.0.0'
      const currentCount = serveV2 ? 2 : 3
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        schemaVersion: 1,
        packs: [{
          id: 'whale-girl-emoji',
          name: '鲸鱼娘表情包',
          version: currentVersion,
          count: currentCount,
          maintainer: 'Luocheng114',
          license: 'noncommercial-fan',
          archiveUrl: `${server.baseUrl}/archive/${currentVersion}.zip`,
          sha256: sha256Hex(currentZip),
        }],
      }))
      return
    }
    if (url.pathname === '/mirror-bad/archive/1.0.0.zip') {
      res.writeHead(200, { 'content-type': 'application/zip' })
      res.end(Buffer.from('corrupted-mirror-bytes'))
      return
    }
    if (url.pathname === '/archive/1.0.0.zip') {
      res.writeHead(200, { 'content-type': 'application/zip', 'content-length': String(zipV1.length) })
      res.end(zipV1)
      return
    }
    if (url.pathname === '/archive/1.0.1.zip') {
      res.writeHead(200, { 'content-type': 'application/zip', 'content-length': String(zipV2.length) })
      res.end(zipV2)
      return
    }
    res.writeHead(404)
    res.end()
  })

  try {
    let externalService = undefined
    const client = new MemeCatalogClient({
      cacheDir: packsRoot,
      allowHttp: true,
      catalogTiers: [[`${server.baseUrl}/missing`, `${server.baseUrl}/catalog.json`]],
      archiveMirrorUrls: url => corruptFirstMirror && url.endsWith('/1.0.0.zip')
        ? [`${server.baseUrl}/mirror-bad/archive/1.0.0.zip`, url]
        : [url],
    })
    const store = new QqbotMemeStore({
      root: packsRoot,
      sharedRoot,
      externalService: () => externalService,
      catalogClient: client,
    })

    // 初始未安装
    assert.equal(store.available(), false)
    assert.equal(store.snapshot().installed, null)

    const persona = cachedWhalePersona(
      () => DEFAULT_WHALE_SETTINGS,
      () => ({ signature: store.promptSignature(), available: store.available(), summary: store.promptSummary() }),
    )
    assert.equal(persona().includes('qqbot_send_meme'), false)

    // 安装 v1（首镜像损坏应自动切换到下一个镜像并校验通过）
    const afterInstall = await store.install('whale-girl-emoji')
    assert.equal(afterInstall.installed?.id, 'whale-girl-emoji')
    assert.equal(afterInstall.installed?.version, '1.0.0')
    assert.equal(afterInstall.installed?.count, 3)
    assert.equal(store.available(), true)
    assert.equal(persona().includes('qqbot_send_meme'), true)
    assert.equal(persona().includes('鲸鱼娘表情包'), true)

    // 运行时不残留 index.db
    const currentPointer = JSON.parse(readFileSync(join(packsRoot, 'current.json'), 'utf8'))
    assert.equal(existsSync(join(packsRoot, currentPointer.dir, 'index.db')), false)
    assert.equal(existsSync(join(packsRoot, currentPointer.dir, 'catalog.json')), true)

    const picked = store.pick({ tag: 'happy', query: '贴贴' })
    assert.ok(picked)
    assert.equal(picked.source, 'local')
    assert.match(picked.caption, /贴贴/)

    // 服务端升级到 v1.0.1，检查更新并覆盖升级，旧目录应被清理
    serveV2 = true
    corruptFirstMirror = false
    const checked = await store.checkCatalog()
    assert.equal(checked.availableUpdate?.version, '1.0.1')

    const oldDirPath = join(packsRoot, currentPointer.dir)
    const afterUpdate = await store.install('whale-girl-emoji')
    assert.equal(afterUpdate.installed?.version, '1.0.1')
    assert.equal(afterUpdate.availableUpdate, null)
    assert.equal(existsSync(oldDirPath), false)

    // 接入外部 dsh-meme 服务后，完全委托给外部服务
    const extImage = join(root, 'ext-happy.webp')
    await writeFile(extImage, 'RIFFext')
    externalService = {
      contractVersion: 1,
      packs: () => [{ id: 'ext-pack', name: '外部图库', count: 50 }],
      search: ({ tag }) => ({
        ok: true,
        memes: [{ path: extImage, tag: tag || 'happy', caption: '外部大肥鱼', pack: 'ext-pack', packName: '外部图库' }],
      }),
      pick: ({ tag }) => ({
        ok: true,
        path: extImage,
        tag: tag || 'happy',
        caption: '外部大肥鱼',
        pack: 'ext-pack',
        packName: '外部图库',
      }),
    }
    assert.equal(store.isManagedByExternal(), true)
    assert.equal(store.snapshot().managedByExternal, true)
    assert.equal(store.snapshot().externalPackCount, 1)
    assert.equal(store.pick({ tag: 'happy' })?.source, 'dsh-meme')
    assert.equal(persona().includes('由 dsh-meme 管理'), true)
    await assert.rejects(() => store.install('whale-girl-emoji'), { code: 'pack-external-managed' })

    // 卸载 dsh-meme 后自动切回本地，再移除本地包
    externalService = undefined
    assert.equal(store.isManagedByExternal(), false)
    assert.equal(store.available(), true)

    await store.remove()
    assert.equal(store.available(), false)
    assert.equal(store.snapshot().installed, null)
    assert.equal(persona().includes('qqbot_send_meme'), false)

    // 离线时仍能从磁盘缓存读到目录
    await server.close()
    const offlineCheck = await store.checkCatalog()
    assert.equal(offlineCheck.catalogCached, true)
    assert.equal(offlineCheck.catalog?.[0]?.id, 'whale-girl-emoji')

    store.dispose()
  } finally {
    await server.close().catch(() => {})
    await rm(root, { recursive: true, force: true })
  }
})

test('handleMemePacksRequest enforces same-origin, content-type, and routes actions cleanly', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-meme-route-'))
  const store = new QqbotMemeStore({ root: join(root, 'packs'), sharedRoot: join(root, 'shared') })
  const routeServer = await startLocalServer((req, res) => { void handleMemePacksRequest(req, res, store) })
  try {
    // GET 同源返回 200
    const getRes = await fetch(routeServer.baseUrl)
    assert.equal(getRes.status, 200)
    const snap = await getRes.json()
    assert.equal(snap.managedByExternal, false)
    assert.equal(snap.installed, null)

    // 缺少桌面写头且无 Origin 的 POST 被拒绝 403
    const denied = await fetch(routeServer.baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'remove' }),
    })
    assert.equal(denied.status, 403)

    // 非法 content-type 返回 415
    const badType = await fetch(routeServer.baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'text/plain', [TTS_DESKTOP_WRITE_HEADER]: '1' },
      body: 'hi',
    })
    assert.equal(badType.status, 415)

    // 未知 action 返回 400
    const badAction = await fetch(routeServer.baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [TTS_DESKTOP_WRITE_HEADER]: '1' },
      body: JSON.stringify({ action: 'unknown' }),
    })
    assert.equal(badAction.status, 400)

    // 合法 remove 返回 200
    const removed = await fetch(routeServer.baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [TTS_DESKTOP_WRITE_HEADER]: '1' },
      body: JSON.stringify({ action: 'remove' }),
    })
    assert.equal(removed.status, 200)

    store.dispose()
  } finally {
    await routeServer.close()
    await rm(root, { recursive: true, force: true })
  }
})
