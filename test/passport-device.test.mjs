import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { WebSocket } from 'ws'
import './support/host-fixtures.mjs'

const { PassportBridge } = await import('../src/passport/bridge.ts')
const { DEFAULT_PASSPORT_SETTINGS } = await import('../src/types/passport.ts')
const phone = 'android_10e44c7c-7724-4cb7-b83e-7e1ea1c975d1'
const hardware = 'bean_102030abcdef'

async function listen(t, allowed = '') {
  const bridge = new PassportBridge(
    { ...DEFAULT_PASSPORT_SETTINGS, port: 0, accessToken: '0357', deviceId: allowed },
    { acquire: async () => ({ agent: { id: 'test' } }) },
    { check() {}, create() { throw new Error('No audio expected') } },
    {},
  )
  t.after(() => bridge.dispose())
  await bridge.listen()
  return bridge
}

async function handshake(bridge, id, rejection) {
  const ws = new WebSocket('ws://127.0.0.1:' + bridge.address.port + '/api/realtime', {
    headers: { Authorization: 'Bearer 0357' },
  })
  await once(ws, 'open')
  const result = once(ws, rejection ? 'close' : 'message')
  ws.send(JSON.stringify({
    type: 'session.hello', client: { type: 'dsh-passport', instance_id: id },
    protocol: { min: '7.0.0', max: '7.0.0' }, capabilities: ['input.audio', 'playback.receipts'],
  }))
  const [first] = await result
  if (rejection) assert.equal(first, rejection)
  else assert.equal(JSON.parse(first.toString()).type, 'session.ready')
  return ws
}

test('Connector exposes only the active device kind and clears it on disconnect', { timeout: 8000 }, async t => {
  const bridge = await listen(t)
  assert.equal(bridge.status.deviceKind, undefined)
  for (const [id, kind] of [[phone, 'android'], [hardware, 'passport'], ['android_unrelated', undefined], ['legacy', undefined]]) {
    const ws = await handshake(bridge, id)
    assert.equal(bridge.status.connected, true)
    assert.equal(bridge.status.deviceKind, kind)
    assert.ok(!JSON.stringify(bridge.status).includes(id))
    if (id === phone) {
      await handshake(bridge, hardware, 4002)
      assert.equal(bridge.status.deviceKind, 'android')
    }
    const closed = once(ws, 'close')
    ws.close()
    await closed
    // The client's close event can precede the server's close handler on Windows.
    await t.waitFor(() => assert.equal(bridge.status.connected, false), { timeout: 1000, interval: 10 })
    assert.equal(bridge.status.deviceKind, undefined)
    assert.equal(bridge.status.activity, undefined)
  }
})

test('A rejected phone never switches the diagram or bypasses the hardware allowlist', { timeout: 8000 }, async t => {
  const bridge = await listen(t, hardware)
  await handshake(bridge, phone, 4003)
  assert.equal(bridge.status.connected, false)
  assert.equal(bridge.status.deviceKind, undefined)
  await handshake(bridge, hardware)
  assert.equal(bridge.status.deviceKind, 'passport')
})
