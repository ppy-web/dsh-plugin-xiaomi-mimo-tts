import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(import.meta.url)
const buildPersona = require('../skills/qqbot-whale-girl/persona.cjs')
const catalog = Object.entries(JSON.parse(await readFile(new URL('../skills/qqbot-whale-girl/memes.json', import.meta.url), 'utf8')))
const skill = (await readFile(new URL('../skills/qqbot-whale-girl/SKILL.md', import.meta.url), 'utf8')).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
const imageTemplate = /!\[[^\]\n]*\]\(<([^>\n]+\/)编号\.webp>\)/u

function webpSize(data) {
  assert.equal(data.toString('ascii', 0, 4), 'RIFF')
  assert.equal(data.toString('ascii', 8, 12), 'WEBP')
  assert.equal(data.readUInt32LE(4) + 8, data.length)
  for (let offset = 12; offset + 8 <= data.length;) {
    const kind = data.toString('ascii', offset, offset + 4)
    const size = data.readUInt32LE(offset + 4)
    const start = offset + 8
    assert.ok(start + size <= data.length)
    if (kind === 'VP8X') return [data.readUIntLE(start + 4, 3) + 1, data.readUIntLE(start + 7, 3) + 1]
    if (kind === 'VP8 ') {
      assert.deepEqual([...data.subarray(start + 3, start + 6)], [0x9d, 0x01, 0x2a])
      return [data.readUInt16LE(start + 6) & 0x3fff, data.readUInt16LE(start + 8) & 0x3fff]
    }
    if (kind === 'VP8L') {
      assert.equal(data[start], 0x2f)
      const bits = data.readUInt32LE(start + 1)
      return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]
    }
    offset = start + size + (size % 2)
  }
  assert.fail('Missing WebP image chunk')
}

test('QQ Whale Girl persona indexes the 20 bundled WebP meme images', async () => {
  assert.equal(catalog.length, 20)
  const persona = buildPersona(root)
  assert.ok(!imageTemplate.test(persona))
  const directory = join(root, 'skills', 'qqbot-whale-girl', 'meme')
  const rows = new Set(persona.split('\n'))
  for (const [id, label] of catalog) {
    assert.ok(rows.has(`${id} ${label}`), `meme ${id} must be selectable by label`)
    const data = await readFile(join(directory, `${id}.webp`))
    const [width, height] = webpSize(data)
    assert.ok(width > 0 && height > 0, `${id}.webp`)
  }
})

test('installation paths with spaces work and damaged optional resources keep the base persona', async () => {
  const directory = await mkdtemp(join(root, 'tmp-whale memes-'))
  try {
    const skillDir = join(directory, 'skills', 'qqbot-whale-girl')
    await mkdir(join(skillDir, 'meme'), { recursive: true })
    await writeFile(join(skillDir, 'SKILL.md'), skill)
    for (const file of ['memory-instructions.md', 'meme-instructions.md']) {
      await writeFile(join(skillDir, file), await readFile(join(root, 'skills', 'qqbot-whale-girl', file)))
    }
    const base = buildPersona(directory)
    assert.ok(base.trim())
    await writeFile(join(skillDir, 'memes.json'), '{broken')
    assert.equal(buildPersona(directory), base)
    const manifest = join(skillDir, 'memes.json')
    await writeFile(manifest, JSON.stringify({ 1: '庆祝图' }))
    assert.equal(buildPersona(directory), base)
    await writeFile(join(skillDir, 'meme', '1.webp'), 'fixture')
    await writeFile(join(skillDir, 'outside.webp'), 'outside image')
    await mkdir(join(skillDir, 'meme', '3.webp'))
    await writeFile(manifest, JSON.stringify({ 1: '庆祝图', 2: '缺失图片', 3: '目录冒充图片', '../outside': '目录外图片' }))
    const persona = buildPersona(directory)
    assert.ok(!imageTemplate.test(persona))
    assert.ok(persona.includes('\n1 庆祝图\n'))
    for (const label of ['缺失图片', '目录冒充图片', '目录外图片']) assert.ok(!persona.includes(label))
    await writeFile(manifest, JSON.stringify(['庆祝图', '其他图片']))
    assert.equal(buildPersona(directory), base)
  } finally {
    assert.ok(resolve(directory).startsWith(`${resolve(root)}${sep}tmp-whale memes-`))
    await rm(directory, { recursive: true, force: true })
  }
})

test('QQ Whale Girl persona includes custom settings and only enabled capabilities', () => {
  const persona = { name: '自定义小鲸', selfReference: '我', userAddress: '朋友', relationship: '助手', personality: '认真', replyStyle: '简短', likes: '绘画', boundaries: '不嘲笑' }
  const [id, label] = catalog[0]
  for (const memoryEnabled of [false, true]) {
    for (const memesEnabled of [false, true]) {
      const prompt = buildPersona(root, { persona, memoryEnabled, memesEnabled })
      assert.ok(prompt.includes(JSON.stringify(persona)))
      for (const value of Object.values(persona)) assert.ok(prompt.includes(value))
      assert.equal(prompt.includes('qqbot_memory'), memoryEnabled)
      assert.equal(prompt.split('\n').includes(`${id} ${label}`), memesEnabled)
    }
  }
})
