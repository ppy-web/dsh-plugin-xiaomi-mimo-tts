import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { Config } from '../lib/index.js'
import { resolveTtsSettings } from '../lib/shared.js'
import { loadClientModule, settle } from './helpers/client-modules.mjs'

const { manageStudioDirectorCommand } = await loadClientModule('src/host/studio-director-command.ts')
const { saveSettingsDraft } = await loadClientModule('src/client/settings/save-settings.ts')
const { StudioPage } = await loadClientModule('src/client/studio/studio-page.tsx')
const { AnnouncementSettings, ANNOUNCEMENT_TOGGLE_FIELDS } = await loadClientModule('src/client/settings/announcement-settings.tsx')

test('director setting defaults on and saves or resets independently', async () => {
  assert.equal(resolveTtsSettings().directorModeEnabled, true)
  assert.equal(resolveTtsSettings({ directorModeEnabled: false }).directorModeEnabled, false)
  const user = { showReadingCaptions: true }
  const scope = { getSnapshot: () => ({ value: user, user }), async mutate(ops) {
    for (const op of ops) {
      if (op.op === 'set') user[op.path[0]] = op.value
      else delete user[op.path[0]]
    }
    return true
  } }
  const keys = { xiaomi: '', doubao: '', fish: '', breeze: '' }
  await saveSettingsDraft(scope, resolveTtsSettings({ ...user, directorModeEnabled: false }), { directorModeEnabled: { kind: 'set' } }, keys)
  assert.deepEqual(user, { showReadingCaptions: true, directorModeEnabled: false })
  await saveSettingsDraft(scope, resolveTtsSettings(user), { directorModeEnabled: { kind: 'clear' } }, keys)
  assert.deepEqual(user, { showReadingCaptions: true })
})

test('saved switch withdraws and restores the command, session tools and prompts without restarting', async () => {
  const ctx = new Context(), commands = new Map(), sections = new Map(), registries = new Set(), finished = []
  let releaseBegin
  let delayBegin = false
  ctx.provide('speechStudio', {
    async beginDirectorRequest() {
      if (delayBegin) await new Promise(resolve => { releaseBegin = resolve })
      return true
    },
    async finishDirectorRequest(id, outcome) { finished.push({ id, outcome }) },
  })
  ctx.provide('speechSynthesis', {})
  ctx.provide('commands', { register(command) {
    assert.equal(commands.has(command.name), false)
    commands.set(command.name, command)
    return () => commands.delete(command.name)
  } })
  ctx.provide('systemPrompt', { section(section) {
    sections.set(section.name, section)
    return () => sections.delete(section.name)
  } })
  ctx.provide('tools', { include(registry) { registries.add(registry); return () => registries.delete(registry) } })
  ctx.provide('agents', { list: () => [], get: () => undefined })
  await ctx.plugin(Loader).await()
  ctx.loader.internal = { version: 'v2', async import() { return {
    Config,
    apply(child, config) {
      manageStudioDirectorCommand(child, () => config.directorModeEnabled.get(), listener => child.on('loader/volatile-update', listener))
    },
  } } }
  const signal = new AbortController().signal
  const steered = []
  const agent = { id: 'director-test', session: { id: 'director-test', snapshotEvents: () => [] }, steer: message => steered.push(message) }
  const lookup = name => [...registries].find(registry => registry.get(name, agent))?.get(name, agent)
  try {
    await ctx.loader.root.update([{ id: 'director-test', name: 'test-director', config: { directorModeEnabled: false } }])
    await ctx.loader.await(); await settle()
    const entry = ctx.loader.resolve('director-test'), fiber = entry.fiber
    assert.equal(commands.has('director'), false)
    assert.equal(lookup('studio_inspect'), undefined)

    await entry.update({ config: { directorModeEnabled: true } }); await ctx.loader.await(); await settle()
    assert.equal(entry.fiber, fiber)
    assert.ok(commands.has('director'))
    assert.equal(lookup('studio_inspect'), undefined)
    await commands.get('director').handler({ agent, rawInput: '', attachments: [], signal })
    assert.ok(lookup('studio_inspect'))
    assert.ok(sections.get('studio-director:policy').text({ agent }))

    const request = await commands.get('director').handler({ agent, rawInput: '--request-id request-1 write a script', attachments: [], signal })
    assert.equal(request.kind, 'success')
    await entry.update({ config: { directorModeEnabled: false } }); await ctx.loader.await(); await settle()
    assert.equal(entry.fiber, fiber)
    assert.equal(commands.has('director'), false)
    assert.equal(lookup('studio_inspect'), undefined)
    assert.equal(sections.size, 0)
    assert.deepEqual(finished, [{ id: 'request-1', outcome: 'interrupted' }])

    await entry.update({ config: { directorModeEnabled: true } }); await ctx.loader.await(); await settle()
    assert.ok(commands.has('director'))
    assert.equal(lookup('studio_inspect'), undefined)
    delayBegin = true
    const pending = commands.get('director').handler({ agent, rawInput: '--request-id request-2 write a script', attachments: [], signal })
    await settle()
    assert.equal(typeof releaseBegin, 'function')
    const priorMessages = steered.length
    await entry.update({ config: { directorModeEnabled: false } }); await ctx.loader.await(); await settle()
    releaseBegin()
    assert.equal((await pending).kind, 'error')
    assert.equal(steered.length, priorMessages)
    assert.deepEqual(finished, [{ id: 'request-1', outcome: 'interrupted' }, { id: 'request-2', outcome: 'interrupted' }])
  } finally { await ctx.fiber.dispose() }
  assert.equal(commands.size, 0)
  assert.equal(registries.size, 0)
})

test('host settings expose the switch and Studio uses its saved value for the launch button', () => {
  const toggles = Object.fromEntries(ANNOUNCEMENT_TOGGLE_FIELDS.map(field => [field, {
    value: field === 'directorModeEnabled', overridden: false, onChange() {}, onReset() {},
  }]))
  const settings = renderToStaticMarkup(createElement(AnnouncementSettings, {
    t: key => key, writable: true, sources: [], sourcesOverridden: false, toggles,
  }))
  const control = (settings.match(/<input\b[^>]*>/gu) ?? []).find(input => input.includes('aria-label="settings.directorMode"'))
  assert.ok(control?.includes('checked=""'))

  const renderStudio = savedDirectorModeEnabled => renderToStaticMarkup(createElement(StudioPage, {
    t: key => key, volume: 1, settings: resolveTtsSettings(), savedDirectorModeEnabled,
    onConfigureProvider() {}, beforePlayback: () => true, onBack() {},
  }))
  const enabled = renderStudio(true), disabled = renderStudio(false)
  assert.match(enabled, /<button\b[^>]*>[\s\S]*?studio\.writeWithDsh[\s\S]*?<\/button>/u)
  assert.doesNotMatch(disabled, /studio\.writeWithDsh/u)
  assert.match(disabled, /studio\.copyDirectorPrompt/u)
})
