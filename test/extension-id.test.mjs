import assert from 'node:assert/strict'
import test from 'node:test'
import './support/host-fixtures.mjs'

const { prepareProviderTtsText, applyTtsReadScope } = await import('../src/text/index.ts')
const id = 'gpicamghociapjjgepenjjjcclgblpop'

test('extension ID notes leave the installation announcement intact', () => {
  const title = '已经装好了 Chrome 扩展 **「BreezeBlue 每日自动签到」**'
  const expected = '已经装好了 Chrome 扩展 BreezeBlue 每日自动签到.'
  for (const note of ['（扩展 ID：`' + id + '`）', '（扩展 ID：\\`' + id + '\\`）', '(Extension ID: ' + id + ')']) {
    const markdown = title + note + '。'
    for (const provider of ['xiaomi', 'breeze', 'fish', 'doubao']) {
      assert.equal(prepareProviderTtsText(markdown, { provider }), expected)
    }
    assert.equal(applyTtsReadScope(markdown, 'concise'), expected)
  }
})

test('only standalone extension IDs are silent and ordinary details stay audible', () => {
  const prepare = text => prepareProviderTtsText(text, {})
  assert.equal(prepare(id + ' 和 `' + id + '`'), '和')
  assert.equal(prepare('每天 08:00 领取 400 积分（余额 88995.8）。'), '每天 08:00 领取 400 积分（余额 88995.8）.')
  const details = 'ID: 12345, BreezeBlue, v1.2.3, ' + id.slice(1) + ', ' + id + 'z'
  assert.equal(prepare(details), details)
})
