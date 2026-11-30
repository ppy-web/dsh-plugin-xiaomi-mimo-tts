import assert from 'node:assert/strict'
import test from 'node:test'
import { Children, createElement, isValidElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Switch } from './fixtures/plain-text.ts'
import { loadClientModule } from './helpers/client-modules.mjs'

const { ProviderSettings } = await loadClientModule('src/client/settings/provider-settings.tsx')
const { SwitchModule } = await loadClientModule('src/client/settings/switch-module.tsx')
const { engineStateStore } = await loadClientModule('src/client/engine-state.ts')

const externalSwitchProps = { acceptExternalProviders: true, onAcceptExternalProvidersChange() {} }

test('external takeover leaves its opt-out switch and local MOSS available', () => {
  const controls = switches(ProviderSettings({
    ...externalSwitchProps,
    t: key => key, writable: true, providerLocked: true, doubaoEnabled: true, breezeEnabled: true, mossEnabled: false,
    onMossEnabledChange() {}, onProviderEnabledChange() {},
  }))
  const local = controls.find(control => control.props.label === 'settings.mossProvider')
  const external = controls.find(control => control.props.label === 'settings.acceptExternalProviders')
  assert.equal(local.props.disabled, false)
  assert.equal(external.props.checked, true)
  assert.equal(external.props.disabled, false)
  for (const control of controls.filter(control => control !== local && control !== external)) assert.equal(control.props.disabled, true)
})

function switches(node) {
  if (!isValidElement(node)) return []
  return node.type === Switch ? [node] : Children.toArray(node.props.children).flatMap(switches)
}

test('MOSS availability is independent from cloud providers and respects read-only settings', () => {
  for (const writable of [true, false]) {
    for (const enabled of [true, false]) {
      let next
      const controls = switches(ProviderSettings({
        ...externalSwitchProps,
        t: key => key, writable, doubaoEnabled: true, breezeEnabled: false, mossEnabled: enabled,
        onMossEnabledChange: value => { next = value }, onProviderEnabledChange: () => {},
      }))
      const local = controls.find(control => control.props.label === 'settings.mossProvider')
      assert.ok(local)
      assert.equal(local.props.checked, enabled)
      assert.equal(local.props.disabled, !writable)
      assert.equal(controls.find(control => control.props.label === 'settings.acceptExternalProviders').props.disabled, !writable)
      if (writable) {
        local.props.onChange(!enabled)
        assert.equal(next, !enabled)
      }
    }
  }
})

test('all optional cloud providers can be switched independently while Xiaomi remains enabled', () => {
  for (const optional of [
    { doubaoEnabled: false, fishEnabled: false, breezeEnabled: false },
    { doubaoEnabled: true, fishEnabled: false, breezeEnabled: false },
    { doubaoEnabled: false, fishEnabled: true, breezeEnabled: false },
    { doubaoEnabled: false, fishEnabled: false, breezeEnabled: true },
    { doubaoEnabled: true, fishEnabled: true, breezeEnabled: false },
    { doubaoEnabled: true, fishEnabled: false, breezeEnabled: true },
    { doubaoEnabled: false, fishEnabled: true, breezeEnabled: true },
    { doubaoEnabled: true, fishEnabled: true, breezeEnabled: true },
  ]) {
    const calls = []
    const controls = switches(ProviderSettings({
      ...externalSwitchProps,
      t: key => key, writable: true, ...optional, mossEnabled: false,
      onMossEnabledChange: () => {},
      onProviderEnabledChange: (provider, enabled) => calls.push({ provider, enabled }),
    }))
    assert.equal(controls.find(control => control.props.label === 'settings.acceptExternalProviders').props.disabled, false)
    assert.ok(controls.some(control => control.props.label === 'XiaoMi Mimo' && control.props.checked && control.props.disabled))
    const checks = new Map()
    for (const control of controls) {
      const count = calls.length
      control.props.onChange(!control.props.checked)
      const change = calls[count]
      if (change) checks.set(change.provider, control)
    }
    for (const [provider, field] of [['doubao', 'doubaoEnabled'], ['fish', 'fishEnabled'], ['breeze', 'breezeEnabled']]) {
      const control = checks.get(provider)
      assert.ok(control, `expected a switch for ${provider}`)
      assert.equal(control.props.checked, optional[field])
      assert.equal(control.props.disabled, false)
      assert.equal(calls.find(call => call.provider === provider).enabled, !optional[field])
    }
  }
})

test('the workbench provider switch stops offering a built-in cycle when only Xiaomi remains', () => {
  const props = {
    t: key => key, provider: 'xiaomi', doubaoEnabled: false, fishEnabled: false, breezeEnabled: false,
    enabled: true, autoPlay: false, soundEnabled: false, minimal: true, writable: true,
    onProviderChange() {}, onEnabledChange() {}, onAutoPlayChange() {}, onSoundEnabledChange() {},
  }
  const button = html => [...html.matchAll(/<button\b[^>]*>/g)].map(match => match[0])
    .find(tag => tag.includes('aria-label="settings.provider:'))
  const single = button(renderToStaticMarkup(createElement(SwitchModule, props)))
  assert.ok(single)
  assert.match(single, /\bdisabled(?:\s|=|>)/)
  assert.doesNotMatch(single, /settings\.switchProvider/)
  const multiple = button(renderToStaticMarkup(createElement(SwitchModule, { ...props, breezeEnabled: true })))
  assert.ok(multiple)
  assert.doesNotMatch(multiple, /\bdisabled(?:\s|=|>)/)
  assert.match(multiple, /settings\.switchProvider/)

  engineStateStore.accept({ provider: 'external:test', revision: 10, name: 'External one', ready: true,
    formats: ['wav'], maxTextLength: 1000, streaming: false, configurationSwitchable: true,
    configurationId: 'first', configurations: [{ id: 'first', name: 'External one' }, { id: 'second', name: 'External two' }] })
  try {
    const external = button(renderToStaticMarkup(createElement(SwitchModule, props)))
    assert.ok(external)
    assert.doesNotMatch(external, /\bdisabled(?:\s|=|>)/)
    assert.match(external, /External two/)
  } finally {
    engineStateStore.accept({ provider: 'xiaomi', revision: 11, name: 'Xiaomi', ready: true,
      formats: ['wav'], maxTextLength: 1000, streaming: false })
  }
})
