import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'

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

export function checkClientBundles() {
  // Compare emitted minified bytes. Gzip and source maps do not count towards these budgets.
  for (const [file, limit] of Object.entries(budgets)) {
    const size = statSync(new URL(file, lib)).size
    assert.ok(size <= limit, file + ' is ' + size + ' bytes (budget ' + limit + ')')
  }
  const entry = sources('client.js')
  const workbench = sources('client.voice-settings-page.js')
  const studio = sources('client.studio-page.js')
  assert.ok(entry.has('src/client/index.tsx'))
  assert.ok(workbench.has('src/client/settings/voice-settings-page.tsx'))

  const studioOnly = [
    'src/studio-presets.ts', 'src/studio-presets/battle-through-heavens.ts',
    'src/text/studio-script-parser.ts', 'src/client/studio/studio-client-store.ts', 'src/client/studio/studio-copy.ts',
  ]
  for (const file of studioOnly) assert.ok(studio.has(file), file + ' must load with Studio')
  const deferred = [
    ...studioOnly,
    'src/text/concise.ts', 'src/client/history/archive-migration.ts',
    'src/client/settings/open-api-catalog.ts', 'src/client/settings/open-api-settings.tsx',
    'src/client/settings/controls/audio-tag-catalog.ts', 'src/client/settings/controls/generated-voice-avatar.tsx',
  ]
  for (const file of deferred) {
    assert.ok(!entry.has(file) && !workbench.has(file), file + ' must stay lazy')
  }
  for (const file of ['src/doubao-voices.ts', 'src/client/icons.tsx', 'src/client/settings/call-settings.tsx', 'src/client/playback/preview-player.ts']) {
    assert.ok(!entry.has(file), file + ' leaked into client.js')
  }
  for (const file of entry) {
    assert.doesNotMatch(file, /^src\/client\/call\/call(?:-[^/]+)?\.css$|react-icons\/lu\//u)
  }
}
