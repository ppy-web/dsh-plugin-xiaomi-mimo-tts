import assert from 'node:assert/strict'
import test from 'node:test'
import { createPreviewRoute } from '../tools/preview/preview-route.ts'

const status = '/plugins/xiaomi-mimo-tts/api-key-status'
const duplex = '/plugins/xiaomi-mimo-tts/synthesize-duplex'

test('preview matches HTTP and WebSocket routes at the root and under a Pages project', () => {
  for (const [base, directory, socketOrigin] of [
    ['http://localhost:5173/#voice', 'http://localhost:5173', 'ws://localhost:5173'],
    ['https://example.test/studio/#workbench', 'https://example.test/studio', 'wss://example.test/studio'],
    ['https://example.test/a/b/index.html?demo=1#voice', 'https://example.test/a/b', 'wss://example.test/a/b'],
  ]) {
    const route = createPreviewRoute(base)
    assert.equal(route(new URL(directory + status + '?provider=xiaomi')), status)
    assert.equal(route(new URL(socketOrigin + duplex + '?voice=default')), duplex)
  }
})

test('preview leaves other origins, ports and projects alone', () => {
  const route = createPreviewRoute('https://example.test/studio/')
  for (const other of [
    'https://example.test', 'https://example.test/studio-copy', 'https://other.test/studio',
    'https://example.test:8080/studio', 'http://example.test/studio', 'ws://example.test/studio',
  ]) {
    assert.equal(route(new URL(other + status)), undefined)
  }
  assert.equal(route(new URL('wss://other.test/studio' + duplex)), undefined)
})
