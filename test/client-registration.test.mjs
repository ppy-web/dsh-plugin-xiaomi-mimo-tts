import assert from 'node:assert/strict'
import { checkClientBundles } from '../tools/scripts/check-client-bundles.mjs'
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
  test('DSH loads independent voice panels with dsh-loader installed ' + timing, async t => {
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
    // Request by name without any preload hints. The chunk manifest must declare
    // all static dependencies, even when another view has never been opened.
    const load = name => entryRequire.async('./client.' + name + '.js')
    const first = timing === 'before entry' ? 'voice-reading-section' : 'call-views'
    const view = await load(first)
    assert.equal(typeof view[first === 'call-views' ? 'CallWindow' : 'VoiceReadingSection'], 'function')
    assert.ok(!loaded.includes('client.voice-settings-page.js'))
    assert.ok(!loaded.includes(first === 'call-views' ? 'client.voice-reading-section.js' : 'client.call-views.js'))
    assert.ok(!loaded.includes('client.generated-voice-avatar.js'))
    const [reading, calls] = await Promise.all([load('voice-reading-section'), load('call-views')])
    assert.equal(typeof reading.VoiceReadingSection, 'function')
    for (const key of ['CallWindow', 'IncomingWindow', 'CallWindowPreview']) assert.equal(typeof calls[key], 'function', key)
    const settings = './client.voice-settings-page.js'
    const [page, same] = await Promise.all([entryRequire.async(settings), entryRequire.async(settings)])
    assert.equal(page, same)
    assert.equal(typeof page.SettingsCard, 'function')
    assert.equal(typeof page.VoiceSettingsPage, 'function')
    const panels = {
      'open-api-settings': 'OpenApiSettings',
      'audio-tag-catalog': 'tagGroups',
      'studio-page': 'StudioPage',
      'archive-migration': 'runLegacyArchiveMigration',
      'audio-history-page': 'AudioHistoryPage',
      'call-preferences': 'CallPreferencesPanel',
      concise: 'prepareConciseTtsText',
    }
    for (const name of Object.keys(panels)) assert.ok(!loaded.includes('client.' + name + '.js'), name)
    await Promise.all(Object.entries(panels).map(async ([name, key]) => {
      const panel = await load(name)
      assert.equal(typeof panel[key], 'function', name)
    }))
    const { tagGroups } = await load('audio-tag-catalog')
    const translate = key => key
    const singing = tagGroups('xiaomi', 'zh', translate).find(group => group.placement === 'start')
    assert.ok(singing.tags.includes('(唱歌)'))
    assert.ok(tagGroups('doubao', 'en', translate).flatMap(group => group.tags).includes('[happy]'))
    assert.ok(tagGroups('fish', 'zh', translate).flatMap(group => group.tags).includes('[laughing]'))
    assert.ok(tagGroups('breeze', 'ja', translate).flatMap(group => group.tags).includes('[笑い]'))
    assert.equal(tagGroups('external', 'zh', translate, [{ value: 'custom' }])[0].tags[0], 'custom')
    assert.equal(new Set(loaded).size, loaded.length, 'concurrent requests share each download')
    assert.equal(await load('call-views'), calls)
    assert.equal(loader.load, wrapped)
    modules.invalidate(id, '2')
    assert.notEqual(await modules.import(id), entry)
    assert.notEqual(await entryRequire.async(settings), page)
    assert.notEqual(await load('voice-reading-section'), reading)
    assert.notEqual(await load('call-views'), calls)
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

test('entry and settings bundles stay within budget and exclude deferred code', () => {
  checkClientBundles()
})
