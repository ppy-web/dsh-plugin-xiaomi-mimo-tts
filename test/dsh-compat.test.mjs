import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import semver from 'semver'

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

test('host and peer requirements require the DSH 0.4 baseline', () => {
  const baseline = manifest.devDependencies['@deepseek-ai/dsh-session']
  for (const [name, version] of Object.entries(manifest.devDependencies)) {
    if (name.startsWith('@deepseek-ai/dsh-')) assert.equal(version, baseline, name)
  }
  const ranges = [manifest.engines.dsh, ...Object.entries(manifest.peerDependencies).filter(([name]) => name.startsWith('@deepseek-ai/dsh-')).map(([, range]) => range)]
  for (const range of ranges) {
    assert.equal(range, '>=0.4.0-0')
    for (const version of ['0.4.0-0', '0.4.0-alpha.1', baseline, '0.4.0', '0.4.1']) {
      assert.equal(semver.satisfies(version, range), true, `${range} should accept ${version}`)
    }
    for (const version of ['0.2.3-alpha.4', '0.2.3', '0.3.0-rc.3', '0.3.0', '0.3.99']) {
      assert.equal(semver.satisfies(version, range), false, `${range} should reject ${version}`)
    }
  }
  for (const [name, versions] of Object.entries({
    '@deepseek-ai/cordis': ['4.2.0-alpha.3', '4.2.1', '4.2.2-alpha.3', '4.2.2-alpha.4'],
    '@deepseek-ai/cordis-plugin-loader': ['1.2.0-alpha.3', '1.2.1', '1.2.2-alpha.3', '1.2.2-alpha.4'],
    '@deepseek-ai/schemastery': ['3.20.0-alpha.3', '3.20.1', '3.20.2-alpha.3', '3.20.2-alpha.4'],
  })) {
    for (const version of versions) assert.equal(semver.satisfies(version, manifest.peerDependencies[name]), true, `${name} should accept ${version}`)
  }
})
