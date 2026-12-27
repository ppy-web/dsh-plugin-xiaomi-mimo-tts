import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import * as React from 'react'
import * as ReactDOM from 'react-dom'
import * as jsx from 'react/jsx-runtime'

const id = 'dsh-xiaomi-tts'
const wrapKey = Symbol.for('@dsh-plugin/dsh-loader:load-wrap')
const entryUrl = 'plugins/??dsh-xiaomi-tts/client.js&rev=1'
const modulesCode = readFileSync(new URL(import.meta.resolve('@deepseek-ai/dsh-client-modules/client')), 'utf8')

function runBundle(context, file) {
  vm.runInContext(readFileSync(new URL('../lib/' + file, import.meta.url), 'utf8'), context, { filename: file })
}

// Reproduce dsh-loader 1.3.5 forwarding only id/factory and replacing require with a sync-only alias.
function installWrapper(loader) {
  const original = loader.load
  function wrapped({ id, factory }) {
    return original.call(loader, { id, factory: require => factory(spec => require(spec)) })
  }
  loader[wrapKey] = { original, ours: wrapped }
  loader.load = wrapped
}

for (const timing of ['before entry', 'after entry']) {
  test('DSH loads settings and Studio with dsh-loader installed ' + timing, async t => {
    const loader = { mode: 'queue', pendingQueue: [], load(spec) { this.pendingQueue.push(spec) } }
    const context = vm.createContext({ window: { __ModuleLoader__: loader }, console, URL, TextEncoder, TextDecoder, AbortController })
    vm.runInContext(modulesCode, context)
    const bootstrap = loader.pendingQueue.shift()
    const api = bootstrap.factory()
    const loaded = []
    const modules = api.createClientModuleSystem(loader, { id: bootstrap.id, exports: api }, {
      boot: {
        rev: '1',
        entries: [{ id, url: entryUrl, rev: '1' }],
        batches: [{ phase: 'application', entries: [id], url: entryUrl, rev: '1' }],
      },
      staticModules: Object.entries({
        react: React, 'react/jsx-runtime': jsx, 'react-dom': ReactDOM, '@deepseek-ai/cordis': { Service: class {} },
        '@deepseek-ai/dsh-client-ui-primitives': {}, '@deepseek-ai/dsh-client-ui-slots': {},
      }).map(([id, value]) => ({ id, factory: () => value })),
      async loadBundle(url) {
        const file = url.includes('/??') ? 'client.js' : new URL(url, 'http://localhost/').pathname.split('/').at(-1)
        loaded.push(file)
        runBundle(context, file)
      },
    })
    t.after(() => modules.dispose())

    // Capture the entry's real package-scoped require, including its async transport.
    const register = loader.load
    let entryRequire
    loader.load = function (spec) {
      assert.equal(this, loader)
      if (spec.chunk) return register(spec)
      register({ ...spec, factory(require) { entryRequire = require; return spec.factory(require) } })
    }
    if (timing === 'before entry') installWrapper(loader)
    const entry = await modules.import(id)
    assert.equal(typeof entry.apply, 'function')
    assert.deepEqual(loaded, ['client.js'])
    if (timing === 'after entry') installWrapper(loader)
    const wrapped = loader[wrapKey].ours
    assert.equal(loader.load, wrapped)
    const settings = './client.voice-settings-page.js'
    const [page, same] = await Promise.all([entryRequire.async(settings), entryRequire.async(settings)])
    assert.equal(page, same)
    assert.equal(typeof page.SettingsCard, 'function')
    assert.equal(typeof page.VoiceReadingSection, 'function')
    const studio = await entryRequire.async('./client.studio-page.js')
    assert.equal(typeof studio.StudioPage, 'function')
    assert.deepEqual(loaded, ['client.js', 'client.voice-settings-page.js', 'client.studio-page.js'])
    assert.equal(loader.load, wrapped)
    modules.invalidate(id, '2')
    assert.notEqual(await modules.import(id), entry)
    assert.notEqual(await entryRequire.async(settings), page)
    assert.equal(loader.load, wrapped)
  })
}

test('client registrations respect the current loader when wrapper metadata is stale or incomplete', () => {
  const seen = new Set()
  const loader = {
    load(spec) {
      assert.equal(this, loader)
      assert.equal(spec.id, id)
      assert.ok(!seen.has(spec.chunk))
      seen.add(spec.chunk)
    },
  }
  const context = vm.createContext({ window: { __ModuleLoader__: loader } })
  loader[wrapKey] = { original: () => assert.fail('stale original'), ours: () => {} }
  runBundle(context, 'client.js')
  assert.ok(seen.has(undefined))
  loader[wrapKey] = { original: null, ours: loader.load }
  runBundle(context, 'client.voice-settings-page.js')
  assert.ok(seen.has('client.voice-settings-page.js'))
})
