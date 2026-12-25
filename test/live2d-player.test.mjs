import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { modelFiles } from '@livliv-dev/player'
import './support/host-fixtures.mjs'

const { stripLive2dWatermark, stripModelPackageWatermark } = await import('../src/client/call/live2d-player.ts')

test('stripLive2dWatermark disables v4 watermarks while preserving author and license metadata', () => {
  const author = { name: 'Tester' }
  const license = { id: 'CC-BY-NC-SA-4.0', url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/' }
  const samples = [
    { kind: 'livliv', center: false },
    { kind: 'livliv', center: true },
    { kind: 'text', text: 'Custom Mark' },
  ]
  for (const watermark of samples) {
    const model = {
      format: 'livliv-model',
      version: 4,
      watermark: 'LivLiv',
      meta: { author, license, watermark },
    }
    const updated = stripLive2dWatermark(model)
    assert.deepEqual(updated.meta.watermark, { kind: 'none' })
    assert.equal('watermark' in updated, false)
    assert.deepEqual(updated.meta.author, author)
    assert.deepEqual(updated.meta.license, license)
    // 原对象不被原地修改
    assert.deepEqual(model.meta.watermark, watermark)
    assert.equal(model.watermark, 'LivLiv')
  }
})

test('stripLive2dWatermark removes legacy v3 watermark without adding meta', () => {
  const legacy = { format: 'livemaker-puppet', version: 3, name: 'Old', watermark: 'LivLiv' }
  const updated = stripLive2dWatermark(legacy)
  assert.equal('watermark' in updated, false)
  assert.equal('meta' in updated, false)
  assert.equal(legacy.watermark, 'LivLiv')
  assert.equal(updated.name, 'Old')
})

test('stripModelPackageWatermark clears kujira.livliv watermark and preserves other files', async () => {
  const source = new Blob([await readFile(new URL('../assets/live2d/kujira.livliv', import.meta.url))])
  const files = await modelFiles(source)
  const originalMeta = JSON.parse(await files.get('model.json').text()).meta
  assert.equal(originalMeta.watermark.kind, 'livliv')

  const cleaned = await stripModelPackageWatermark(files)
  assert.equal(cleaned.size, files.size)
  for (const [key, blob] of files) {
    if (key === 'model.json') continue
    assert.equal(cleaned.get(key), blob)
  }

  const cleanedModel = JSON.parse(await cleaned.get('model.json').text())
  assert.deepEqual(cleanedModel.meta.watermark, { kind: 'none' })
  assert.deepEqual(cleanedModel.meta.author, originalMeta.author)
  assert.deepEqual(cleanedModel.meta.license, originalMeta.license)

  // 原始文件映射保持不变
  assert.equal(JSON.parse(await files.get('model.json').text()).meta.watermark.kind, 'livliv')
})

test('stripModelPackageWatermark handles nested model.json, missing manifest and invalid JSON', async () => {
  const nested = new Map([
    ['avatar/model.json', new Blob([JSON.stringify({ meta: { watermark: { kind: 'livliv', center: true } } })], { type: 'application/json' })],
    ['avatar/tex.webp', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' })],
  ])
  const cleanedNested = await stripModelPackageWatermark(nested)
  assert.deepEqual(JSON.parse(await cleanedNested.get('avatar/model.json').text()).meta.watermark, { kind: 'none' })
  assert.equal(cleanedNested.get('avatar/tex.webp'), nested.get('avatar/tex.webp'))

  const missing = new Map([['other.json', new Blob(['{}'], { type: 'application/json' })]])
  assert.equal(await stripModelPackageWatermark(missing), missing)

  const invalid = new Map([['model.json', new Blob(['{broken'], { type: 'application/json' })]])
  assert.equal(await stripModelPackageWatermark(invalid), invalid)
})
