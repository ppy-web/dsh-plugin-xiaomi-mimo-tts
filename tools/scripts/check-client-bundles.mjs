import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const lib = new URL('../../lib/', import.meta.url)
const budgets = {
  'client.js': 340_000,
  'client.voice-settings-page.js': 460_000,
  'client.voice-reading-section.js': 50_000,
}

function sources(file) {
  const map = JSON.parse(readFileSync(new URL(file + '.map', lib), 'utf8'))
  return new Set(map.sources.map(path => path.replaceAll('\\', '/').replace(/^.*?src\//u, 'src/').split('?')[0]))
}

// A direct chunk can shrink while its shared dependencies grow. Read the DSH
// registrations without invoking factories, counting each cold download once.
function coldPanel(file, limit) {
  const chunks = new Set()
  const files = new Set()
  let size = 0
  function visit(name) {
    if (chunks.has(name)) return
    chunks.add(name)
    const code = readFileSync(new URL(name, lib))
    size += code.length
    // Rolldown's synthetic runtime has no source map. Its bytes still count.
    if (name !== 'client.rolldown-runtime.js') {
      for (const source of sources(name)) files.add(source)
    }
    let registration
    const loader = { load(spec) { registration = spec } }
    runInNewContext(code.toString(), { window: { __ModuleLoader__: loader } }, { filename: name })
    assert.equal(registration?.chunk, name)
    for (const dep of registration.deps) {
      assert.match(dep, /^\.\/client\.[\w.-]+\.js$/u)
      visit(dep.slice(2))
    }
  }
  visit(file)
  assert.ok(size <= limit, file + ' plus shared dependencies is ' + size + ' bytes (budget ' + limit + ')')
  return files
}

export function checkClientBundles() {
  // Compare emitted minified bytes. Gzip and source maps do not count towards these budgets.
  for (const [file, limit] of Object.entries(budgets)) {
    const size = statSync(new URL(file, lib)).size
    assert.ok(size <= limit, file + ' is ' + size + ' bytes (budget ' + limit + ')')
  }
  const entry = sources('client.js')
  const workbench = coldPanel('client.voice-settings-page.js', 595_000)
  const reading = coldPanel('client.voice-reading-section.js', 90_000)
  const tagPicker = sources('client.audio-tag-catalog.js')
  const studio = sources('client.studio-page.js')
  assert.ok(entry.has('src/client/index.tsx'))
  assert.ok(workbench.has('src/client/settings/voice-settings-page.tsx'))

  assert.ok(reading.has('src/client/settings/voice-reading-section.tsx'))
  assert.ok(!reading.has('src/client/settings/voice-settings-page.tsx'))
  assert.ok(tagPicker.has('src/text/audio-tag-groups.ts'))

  const studioOnly = [
    'src/studio-presets.ts', 'src/studio-presets/battle-through-heavens.ts',
    'src/text/studio-script-parser.ts', 'src/client/studio/studio-client-store.ts', 'src/client/studio/studio-copy.ts',
  ]
  for (const file of studioOnly) assert.ok(studio.has(file), file + ' must load with Studio')
  const deferred = [
    ...studioOnly,
    'src/text/concise.ts', 'src/client/history/archive-migration.ts',
    'src/client/settings/open-api-catalog.ts', 'src/client/settings/open-api-settings.tsx',
    'src/text/audio-tag-groups.ts', 'src/client/settings/controls/audio-tag-catalog.ts', 'src/client/settings/controls/generated-voice-avatar.tsx',
  ]
  for (const file of deferred) {
    assert.ok(!entry.has(file) && !workbench.has(file) && !reading.has(file), file + ' must stay lazy')
  }
  for (const file of ['src/doubao-voices.ts', 'src/client/icons.tsx', 'src/client/settings/call-settings.tsx', 'src/client/playback/preview-player.ts']) {
    assert.ok(!entry.has(file), file + ' leaked into client.js')
  }
  for (const file of entry) {
    assert.doesNotMatch(file, /^src\/client\/call\/call(?:-[^/]+)?\.css$|react-icons\/lu\//u)
  }
}
