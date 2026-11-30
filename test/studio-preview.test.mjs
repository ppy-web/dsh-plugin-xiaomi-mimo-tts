import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadClientModule, settle } from './helpers/client-modules.mjs'
import { withBrowserPlayback } from './helpers/browser-playback.mjs'

const { PreviewPlayer } = await loadClientModule('src/client/playback/preview-player.ts')
const { StudioRolesTab } = await loadClientModule('src/client/studio/studio-roles-tab.tsx')
const { studioWorkspaceStore } = await loadClientModule('src/client/studio/studio-workspace-store.ts')
const { createBuiltinStudioRoles } = await loadClientModule('src/types/studio.ts')

test('role samples expose which role is currently playing', () => {
  studioWorkspaceStore.reset()
  const roles = createBuiltinStudioRoles(1_760_000_000_000).filter(role => role.provider === 'xiaomi').slice(0, 2)
  assert.equal(roles.length, 2)
  const html = renderToStaticMarkup(createElement(StudioRolesTab, {
    t: key => key,
    roles,
    keyStatuses: { xiaomi: 'recognized', doubao: 'missing', fish: 'missing', breeze: 'missing' },
    mossEnabled: false,
    settings: {
      doubaoVoice: '', doubaoClonedVoice: '', fishVoice: '', breezeVoice: '',
      mossVoice: '', mossVoiceName: '', voiceDesignPrompt: '', voiceDesignCustomPrompt: '',
    },
    playingRoleId: roles[1].id,
    onSampleRole: () => {},
    onError: () => {},
  }))
  const firstRole = html.indexOf(roles[0].name)
  const secondRole = html.indexOf(roles[1].name)
  assert.ok(firstRole >= 0 && secondRole > firstRole)
  assert.match(html.slice(firstRole, secondRole), /aria-label="studio\.roles\.testListen"/)
  assert.match(html.slice(secondRole), /aria-label="studio\.roles\.testListening"/)
})

test('studio preview reports loading, playing and completion at the real playback boundaries', async () => {
  await withBrowserPlayback(async state => {
    const player = new PreviewPlayer(() => {})
    try {
      const playing = player.playWavRequest('/preview', { roleId: 'first', text: '试听' })
      assert.equal(player.getView().status, 'loading')
      await settle()
      assert.equal(player.getView().status, 'playing')
      state.media[0].onended()
      await playing
      assert.equal(player.getView().status, 'idle')
    } finally { await player.dispose() }
  })
})

test('studio preview failures and cancelled requests do not report playback', async () => {
  let finishRequest
  await withBrowserPlayback(async state => {
    const player = new PreviewPlayer(() => {})
    try {
      const pending = player.playWavRequest('/preview', { roleId: 'first', text: '试听' })
      assert.equal(player.getView().status, 'loading')
      player.stop()
      assert.equal(state.requests[0].signal.aborted, true)
      finishRequest(new Response('audio'))
      await pending
      assert.equal(player.getView().status, 'idle')
      assert.equal(state.media.length, 0)

      const failing = player.playWavRequest('/preview', { roleId: 'second', text: '试听' })
      finishRequest(new Response(null, { status: 500 }))
      await failing
      assert.equal(player.getView().status, 'error')
      assert.equal(state.media.length, 0)
    } finally { await player.dispose() }
  }, { fetch: () => new Promise(resolve => { finishRequest = resolve }) })
})
