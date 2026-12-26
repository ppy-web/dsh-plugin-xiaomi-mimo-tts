import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import semver from 'semver'

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

test('host and peer requirements accept the supported old and current DSH versions', () => {
  const baseline = manifest.devDependencies['@deepseek-ai/dsh-session']
  for (const [name, version] of Object.entries(manifest.devDependencies)) {
    if (name.startsWith('@deepseek-ai/dsh-')) assert.equal(version, baseline, name)
  }
  const ranges = [manifest.engines.dsh, ...Object.entries(manifest.peerDependencies).filter(([name]) => name.startsWith('@deepseek-ai/dsh-')).map(([, range]) => range)]
  for (const range of ranges) {
    for (const version of ['0.2.3-alpha.4', '0.2.3', '0.3.0-alpha.1', '0.3.0-rc.1', '0.3.0-rc.3', '0.4.0-alpha.1', baseline, '0.3.0']) {
      assert.equal(semver.satisfies(version, range), true, `${range} should accept ${version}`)
    }
    assert.equal(semver.satisfies('0.2.3-alpha.3', range), false, `${range} should reject older hosts`)
  }
  for (const [name, versions] of Object.entries({
    '@deepseek-ai/cordis': ['4.2.0-alpha.3', '4.2.1', '4.2.2-alpha.3', '4.2.2-alpha.4'],
    '@deepseek-ai/cordis-plugin-loader': ['1.2.0-alpha.3', '1.2.1', '1.2.2-alpha.3', '1.2.2-alpha.4'],
    '@deepseek-ai/schemastery': ['3.20.0-alpha.3', '3.20.1', '3.20.2-alpha.3', '3.20.2-alpha.4'],
  })) {
    for (const version of versions) assert.equal(semver.satisfies(version, manifest.peerDependencies[name]), true, `${name} should accept ${version}`)
  }
})
