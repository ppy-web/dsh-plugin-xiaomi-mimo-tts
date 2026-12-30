import assert from 'node:assert/strict'
import test from 'node:test'
import './support/host-fixtures.mjs'

test('workbench navigation groups subpages and makes the archive conditional', async () => {
  const { workbenchSections, workbenchSection, WORKBENCH_GROUPS, WORKBENCH_UTILITIES, SECTION_LABELS, PAGE_DESCRIPTIONS } = await import('../src/client/settings/workbench-navigation.ts')
  const { workbenchZh, workbenchEn } = await import('../src/client/settings/workbench-copy.ts')
  const { studioZh, studioEn } = await import('../src/client/studio/studio-copy.ts')
  const entries = workbenchSections(true)
  assert.deepEqual(['overview', ...WORKBENCH_GROUPS.flatMap(group => group.items), ...WORKBENCH_UTILITIES], entries)
  assert.deepEqual(WORKBENCH_UTILITIES, ['appearance', 'settings'])
  assert.deepEqual(entries, ['overview', 'voices', 'playback', 'call', 'studio', 'archive', 'providers', 'connections', 'appearance', 'settings'])
  assert.deepEqual(workbenchSections(false), entries.filter(section => section !== 'archive'))
  for (const hasArchive of [true, false]) {
    assert.deepEqual(workbenchSections(hasArchive).slice(-WORKBENCH_UTILITIES.length), WORKBENCH_UTILITIES)
  }
  assert.equal(workbenchZh[SECTION_LABELS.connections], '连接与扩展')
  assert.equal(workbenchZh[SECTION_LABELS.voices], '音色设置')
  assert.equal(workbenchZh[SECTION_LABELS.providers], '服务商')
  assert.equal(workbenchZh[SECTION_LABELS.appearance], '偏好设置')
  assert.equal(workbenchZh[SECTION_LABELS.settings], '帮助与关于')
  assert.equal(workbenchZh[SECTION_LABELS.playback], '语音播报')
  assert.equal(workbenchZh[SECTION_LABELS.call], '实时通话')
  for (const [page, parent] of [['call', 'call'], ['playback', 'playback'], ['providers', 'providers'], ['api', 'connections']]) {
    assert.equal(workbenchSection(page), parent)
  }
  for (const dict of [{ ...workbenchZh, ...studioZh }, { ...workbenchEn, ...studioEn }]) {
    for (const key of [...Object.values(SECTION_LABELS), ...Object.values(PAGE_DESCRIPTIONS)]) assert.ok(dict[key], key)
  }
})

test('phone navigation keeps four shortcuts and exposes the other available pages once in More', async () => {
  const { MOBILE_PRIMARY, mobileMoreSections, workbenchSections, workbenchSection } = await import('../src/client/settings/workbench-navigation.ts')
  const { workbenchZh, workbenchEn } = await import('../src/client/settings/workbench-copy.ts')
  const shortcuts = MOBILE_PRIMARY.map(([id]) => id)
  assert.deepEqual(shortcuts, ['overview', 'voices', 'playback', 'call'])
  assert.deepEqual(MOBILE_PRIMARY.map(([, key]) => workbenchZh[key]), ['总览', '音色', '播报', '通话'])
  for (const [, key] of MOBILE_PRIMARY) assert.ok(workbenchEn[key])
  for (const hasArchive of [true, false]) {
    const sections = workbenchSections(hasArchive)
    const more = mobileMoreSections(sections)
    assert.deepEqual([...shortcuts, ...more], sections)
    assert.equal(more.includes('archive'), hasArchive)
    assert.ok(more.includes(workbenchSection('api')))
  }
})

test('search can open every translated page and excludes the archive when the host omits it', async () => {
  const { PAGE_LABELS } = await import('../src/client/settings/workbench-navigation.ts')
  const { searchSettings } = await import('../src/client/settings/settings-search.ts')
  const { workbenchZh, workbenchEn } = await import('../src/client/settings/workbench-copy.ts')
  const { studioZh, studioEn } = await import('../src/client/studio/studio-copy.ts')
  for (const dict of [{ ...workbenchZh, ...studioZh }, { ...workbenchEn, ...studioEn }]) {
    const t = key => dict[key] ?? key
    const context = { provider: 'xiaomi', hasArchive: true }
    for (const [page, label] of Object.entries(PAGE_LABELS)) assert.ok(searchSettings(t(label), t, context).pages.includes(page), page)
    const result = searchSettings(t(PAGE_LABELS.archive), t, { ...context, hasArchive: false })
    assert.ok(!result.visible.has('history'))
    assert.ok(!result.pages.includes('archive'))
    assert.ok(searchSettings(t('workbench.guide'), t, context).pages.includes('settings'))
  }
})

test('workbench search directs providers, calls, playback and API controls to their own pages', async () => {
  const { searchSettings } = await import('../src/client/settings/settings-search.ts')
  const { coreZh, coreEn } = await import('../src/client/core-localization.ts')
  const { workbenchZh, workbenchEn } = await import('../src/client/settings/workbench-copy.ts')
  for (const dict of [{ ...coreZh, ...workbenchZh }, { ...coreEn, ...workbenchEn }]) {
    const t = key => dict[key] ?? key
    const search = (key, voiceCallEnabled = true) => searchSettings(t(key), t, { provider: 'xiaomi', voiceCallEnabled, maintenance: true })
    for (const query of ['settings.passportComponent', 'AI Passport', 'aipassport', 'WhaleTalk', '鲸语']) {
      assert.ok(search(query).visible.has('passport'), query)
    }
    assert.deepEqual(search('workbench.providers').pages, ['providers'])
    assert.deepEqual(search('settings.manageProviders').pages, ['providers'])
    assert.deepEqual(search('workbench.voicePolicy').pages, ['providers'])
    const playback = search('workbench.playback')
    assert.deepEqual(playback.pages, ['playback'])
    assert.equal(playback.groups.has('calls'), false)
    const call = search('workbench.call')
    assert.deepEqual(call.pages, ['call'])
    assert.ok(call.visible.has('voiceCallEnabled'))
    assert.equal(call.visible.has('autoPlay'), false)
    for (const key of ['workbench.callLook', 'workbench.callStyle', 'call.avatar', 'call.immersive', 'call.modelSelect', 'call.randomExpressions']) {
      const window = search(key, false)
      assert.deepEqual(window.pages, ['call'], key)
      assert.ok(window.groups.has('callWindow'), key)
      assert.ok(!window.groups.has('portraits'), key)
    }
    assert.ok(search('call.modelSelect', false).visible.has('voiceCallAvatar'))
    assert.ok(search('call.randomExpressions', false).visible.has('voiceCallRandomExpressions'))
    assert.ok(search('call.immersive', false).visible.has('voiceCallImmersive'))
    assert.ok(search('call.companionMode', false).visible.has('voiceCallCompanion'))
    assert.ok(search('dsh-meme').visible.has('dsh-meme'))
    assert.ok(search('dsh-meme').groups.has('integrations'))
    const api = search('workbench.api')
    assert.deepEqual(api.pages, ['api'])
    assert.ok(api.visible.has('openApi'))
    assert.ok(!api.groups.has('maintenance'))
    assert.ok(!search('maintenance.title').groups.has('api'))
    assert.ok(search('多音色').visible.has('openApi'))
    assert.ok(search('提示词').visible.has('openApi'))
    assert.deepEqual(search('workbench.connectionTab').pages, ['connections'])
    assert.deepEqual(search('workbench.cards').pages, ['overview'])
    for (const [key, tab] of [['workbench.prefsDisplay', 'display'], ['workbench.prefsSound', 'sound'],
      ['workbench.prefsGeneral', 'general'], ['workbench.interface', 'general'], ['workbench.maintenance', 'general']]) {
      const result = search(key)
      assert.ok(result.pages.includes('appearance'), key)
      assert.equal(result.prefsTab, tab, key)
    }
    assert.equal(search('workbench.appearance').prefsTab, undefined)
    assert.ok(search('workbench.cloudVoice').pages.includes('providers'))
    assert.ok(searchSettings('breeze-tts-2.6', t, { provider: 'breeze', maintenance: true }).visible.has('model'))
  }
})

test('only enabled providers with a recognized saved key count as ready', async () => {
  const { providerStatus } = await import('../src/client/settings/api-key-state.ts')
  assert.equal(providerStatus(true, 'recognized').ready, true)
  assert.equal(providerStatus(false, 'recognized').ready, false)
  for (const status of ['loading', 'missing', 'unrecognized', 'unavailable', 'pending-invalid', 'pending-save']) {
    const view = providerStatus(true, status)
    assert.equal(view.ready, false)
    assert.notEqual(view.label, 'workbench.configured')
  }
})

test('editing a different provider key saves just that key and leaves playback on the active provider', async () => {
  const { resolveTtsSettings } = await import('../src/utils/settings.ts')
  const { editApiKeyDraft, EMPTY_DRAFT } = await import('../src/client/settings/draft.ts')
  const { saveSettingsDraft } = await import('../src/client/settings/save-settings.ts')
  const base = resolveTtsSettings({ provider: 'xiaomi', doubaoEnabled: true })
  const writes = []
  const scope = {
    getSnapshot: () => ({ value: base, base, user: {}, revision: 1 }),
    mutate: async ops => { writes.push(...ops); return true },
  }
  const save = draft => saveSettingsDraft(scope, base, draft.changes, draft.keys)
  const pending = editApiKeyDraft(EMPTY_DRAFT, 'doubao', ' test-key ')
  await save(editApiKeyDraft(pending, 'doubao', ''))
  await assert.rejects(save(editApiKeyDraft(pending, 'xiaomi', 'invalid')), { code: 'api-key-rejected' })
  assert.equal(writes.length, 0)
  await save(pending)
  assert.deepEqual(writes, [{ op: 'set', path: ['doubaoApiKey'], value: 'test-key' }])
})

test('host services, ringtone, microphone and avatar edits save together and respect call changes from other windows', async () => {
  const { resolveTtsSettings } = await import('../src/utils/settings.ts')
  const { editDraft, EMPTY_DRAFT } = await import('../src/client/settings/draft.ts')
  const { saveSettingsDraft } = await import('../src/client/settings/save-settings.ts')
  const base = resolveTtsSettings()
  const changes = {
    voiceSynthesisService: !base.voiceSynthesisService,
    voiceRecognitionService: !base.voiceRecognitionService,
    voiceCallBargeIn: !base.voiceCallBargeIn,
    voiceCallWaitForReply: !base.voiceCallWaitForReply,
    voiceCallPause: 'short', voiceCallSensitivity: 'medium', voiceCallRingtone: 'streaming',
    voiceCallAvatar: 'live2d-bust', voiceCallModel: 'sample.livliv', voiceCallRandomExpressions: false, voiceCallImmersive: true,
  }
  const draft = editDraft(EMPTY_DRAFT, changes, 'set', { accepted: field => base[field], overridden: () => false })
  const writes = []
  let value = { ...base, voiceCallSensitivity: 'high' }
  const scope = {
    getSnapshot: () => ({ value, base, user: {}, revision: 1 }),
    mutate: async ops => { writes.push(...ops); return true },
  }
  const save = () => saveSettingsDraft(scope, { ...base, ...draft.values }, draft.changes, draft.keys, false, '', draft.baselines)
  await assert.rejects(save(), { code: 'host-rejected' })
  assert.equal(writes.length, 0)
  value = base
  await save()
  assert.deepEqual(Object.fromEntries(writes.map(op => [op.path[0], op.value])), changes)
})

test('preview text replaces the default locally until cleared and tolerates unavailable storage', async t => {
  const { readPreviewText, writePreviewText } = await import('../src/client/settings/preview-text.ts')
  const original = globalThis.window
  t.after(() => { if (original) globalThis.window = original; else delete globalThis.window })
  const values = new Map()
  globalThis.window = { localStorage: {
    setItem: (key, value) => values.set(key, value), getItem: key => values.get(key) ?? null, removeItem: key => values.delete(key),
  } }
  assert.equal(readPreviewText(), null)
  writePreviewText('第一句')
  writePreviewText('[轻笑] 第二句')
  assert.equal(readPreviewText(), '[轻笑] 第二句')
  writePreviewText(' ')
  assert.equal(readPreviewText(), null)
  globalThis.window = { get localStorage() { throw new Error('disabled') } }
  writePreviewText('临时编辑')
  assert.equal(readPreviewText(), null)
})

function previewStorage(t, initial = null) {
  const original = globalThis.window
  t.after(() => { if (original) globalThis.window = original; else delete globalThis.window })
  let saved = initial
  const writes = []
  globalThis.window = { localStorage: {
    getItem: () => saved,
    setItem(_key, value) { writes.push(value); saved = value },
    removeItem() { writes.push(null); saved = null },
  } }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  return writes
}

test('typing immediately updates the preview but only saves the last value after a pause', async t => {
  const { createPreviewTextDraft } = await import('../src/client/settings/preview-text.ts')
  const writes = previewStorage(t)
  const draft = createPreviewTextDraft()
  assert.equal(draft.getSnapshot(), null)
  assert.equal(draft.hasText(), true, 'the initial localized greeting is playable')
  const seen = []
  const off = draft.subscribe(() => seen.push(draft.getSnapshot()))
  for (const value of ['听', '听我', '听我说']) {
    draft.change(value)
    t.mock.timers.tick(300)
    assert.equal(draft.getSnapshot(), value)
  }
  assert.deepEqual(seen, ['听', '听我', '听我说'])
  t.mock.timers.tick(299)
  assert.deepEqual(writes, [])
  t.mock.timers.tick(1)
  assert.deepEqual(writes, ['听我说'])
  draft.flush()
  off()
  draft.change('听我说呀')
  draft.change('听我说')
  t.mock.timers.tick(1000)
  assert.equal(seen.length, 3)
  assert.deepEqual(writes, ['听我说'], 'undoing an edit should not rewrite the same text')
})

test('preview composition, immediate exits and clearing keep only the committed draft', async t => {
  const { createPreviewTextDraft } = await import('../src/client/settings/preview-text.ts')
  const writes = previewStorage(t, '上次的试听')
  const draft = createPreviewTextDraft()
  assert.equal(draft.getSnapshot(), '上次的试听')
  draft.change('你好')
  draft.setComposing(true)
  draft.change('你好shi')
  t.mock.timers.tick(2000)
  assert.deepEqual(writes, [])
  draft.change('你好世界')
  draft.setComposing(false)
  t.mock.timers.tick(600)
  assert.deepEqual(writes, ['你好世界'])
  draft.change('[轻笑] 新文案')
  draft.flush()
  assert.equal(createPreviewTextDraft().getSnapshot(), '[轻笑] 新文案')
  draft.change('临时编辑')
  draft.change('  ')
  assert.equal(draft.hasText(), false)
  draft.flush()
  draft.flush()
  t.mock.timers.tick(2000)
  assert.deepEqual(writes, ['你好世界', '[轻笑] 新文案', null])
  assert.equal(createPreviewTextDraft().getSnapshot(), null)
})

test('an interrupted composition saves only confirmed characters and a failed save can be retried', async t => {
  const { createPreviewTextDraft } = await import('../src/client/settings/preview-text.ts')
  const writes = previewStorage(t)
  const draft = createPreviewTextDraft()
  draft.change('听')
  draft.setComposing(true)
  draft.change('听wo')
  draft.endEditing()
  assert.equal(draft.getSnapshot(), '听')
  assert.deepEqual(writes, ['听'])
  const storage = window.localStorage
  window.localStorage = { setItem() { throw new Error('quota') } }
  draft.change('听我说')
  t.mock.timers.tick(1000)
  assert.equal(draft.getSnapshot(), '听我说')
  window.localStorage = storage
  draft.flush()
  assert.deepEqual(writes, ['听', '听我说'])
})

test('preview validation errors clear on stop after a provider change or key save', async () => {
  const { PreviewPlayer } = await import('../src/client/playback/preview-player.ts')
  const views = []
  const player = new PreviewPlayer(view => views.push(view))
  try {
    for (const [source, reason] of [['mimo', 'save-key-first'], ['doubao', 'voice-required']]) {
      player.rejectPreview(source, reason)
      assert.deepEqual(views.at(-1), { status: 'error', error: reason, source })
      player.stop()
      assert.deepEqual(views.at(-1), { status: 'idle', source: null, error: null })
    }
  } finally { await player.dispose() }
})

test('studio library preserves drafts, searches full scripts and includes older entries', async () => {
  const { studioLibrary, filterStudioLibrary } = await import('../src/client/studio/studio-library.ts')
  const scripts = Array.from({ length: 9 }, (_, i) => ({
    id: 'saved-' + i, description: 'Sample', title: 'Script ' + i, createdAt: 1, updatedAt: i + 2, lines: [{ roleId: 'n', text: 'line ' + i }],
  }))
  const current = { selectedId: 'saved-8', dirty: true, editorMode: 'text', textDirty: true, title: 'Current', lines: [], rawText: '未保存原文' }
  const other = { ...current, draftId: 'temp', selectedId: '', title: 'Other', rawText: 'Second draft' }
  const rows = studioLibrary(scripts, [other], current, [{ id: 'n', name: 'Alice' }])
  assert.equal(rows.length, 10)
  assert.equal(rows.filter(item => item.id === current.selectedId).length, 1)
  assert.equal(filterStudioLibrary(rows, '未保存原文')[0].title, 'Current')
  assert.equal(filterStudioLibrary(rows, 'other DRAFT')[0].id, 'temp')
  assert.equal(filterStudioLibrary(rows, 'alice ０')[0].id, 'saved-0')
})

test('recent recordings combine the latest archive clips and completed studio tasks with distinct playback IDs', async () => {
  const { recentRecordings } = await import('../src/client/history/history-list.ts')
  const entries = [{ id: 'same', createdAt: 40, status: 'partial' }, { id: 'old', createdAt: 10 }]
  const tasks = [
    { id: 'same', status: 'completed', completedAt: 30, updatedAt: 60 },
    { id: 'latest', status: 'completed', updatedAt: 50 },
    ...['queued', 'running', 'failed', 'canceled'].map(status => ({ id: status, status, updatedAt: 80 })),
  ]
  const latest = recentRecordings(entries, tasks)
  assert.deepEqual(latest.map(item => item.id), ['studio:latest', 'history:same', 'studio:same'])
  assert.equal(latest[1].entry, entries[0])
  assert.equal(latest[2].task, tasks[0])
  assert.equal(recentRecordings([], tasks).length, 2)
  assert.deepEqual(recentRecordings([], []), [])
})

test('archive filters compose without hiding older recordings and show the actual storage limits', async () => {
  const { filterAudioHistory } = await import('../src/client/history/history-list.ts')
  const { audioHistoryCapacity } = await import('../src/client/history/audio-history.ts')
  const entries = ['partial', 'failed', 'recording', 'complete'].map((status, i) => ({
    id: String(i), createdAt: i, text: 'Test clip', configLabel: i ? 'MiMo' : 'Fish', status, source: i === 1 ? 'preview' : 'conversation',
  }))
  const ids = (...args) => filterAudioHistory(entries, ...args).map(entry => entry.id)
  assert.deepEqual(ids('', 'all'), ['3', '2', '1', '0'])
  assert.deepEqual(ids('mimo', 'conversation', 'incomplete'), ['2'])
  assert.deepEqual(ids('TEST', 'all', 'complete'), ['3'])
  assert.deepEqual(ids('clip', 'preview', 'incomplete'), ['1'])
  assert.deepEqual(audioHistoryCapacity('ready'), { entries: 300, bytes: 512 * 1024 * 1024 })
  assert.deepEqual(audioHistoryCapacity('fallback'), { entries: 100, bytes: 100 * 1024 * 1024 })
})

test('author game promo links to the game, provides bilingual copy, and persists dismissal', async () => {
  const { AUTHOR_GAME_URL } = await import('../src/client/settings/plugin-links.ts')
  const { workbenchZh, workbenchEn } = await import('../src/client/settings/workbench-copy.ts')
  assert.equal(AUTHOR_GAME_URL, 'https://ppy-web.github.io/traffic-accident/')
  for (const key of ['workbench.authorGame', 'workbench.authorGameHot', 'workbench.authorGameTitle', 'workbench.authorGameDismiss']) {
    assert.ok(workbenchZh[key], key)
    assert.ok(workbenchEn[key], key)
  }

  const store = new Map()
  const listeners = new Map()
  const prevWindow = globalThis.window
  globalThis.window = {
    localStorage: {
      getItem: key => store.get(key) ?? null,
      setItem: (key, value) => { store.set(key, String(value)) },
    },
    addEventListener: (type, fn) => { listeners.set(type, fn) },
    removeEventListener: type => { listeners.delete(type) },
  }
  try {
    const promo = await import('../src/client/settings/game-promo.ts')
    assert.equal(promo.readGamePromoDismissed(), false)
    let notifications = 0
    const off = promo.subscribeGamePromoDismissed(() => { notifications += 1 })
    promo.dismissGamePromo()
    assert.equal(promo.readGamePromoDismissed(), true)
    assert.equal(store.get(promo.GAME_PROMO_DISMISSED_STORAGE_KEY), 'true')
    assert.equal(notifications, 1)

    // Cross-tab clearing re-enables the card for subscribed listeners.
    store.delete(promo.GAME_PROMO_DISMISSED_STORAGE_KEY)
    listeners.get('storage')?.({ key: promo.GAME_PROMO_DISMISSED_STORAGE_KEY })
    assert.equal(promo.readGamePromoDismissed(), false)
    assert.equal(notifications, 2)
    off()
    assert.equal(listeners.size, 0)
  } finally {
    globalThis.window = prevWindow
  }
})

test('troubleshooting FAQ and Doubao activation link expose valid URLs and bilingual copy', async () => {
  const { DOUBAO_ACTIVATE_URL, COKECLOUD_URL } = await import('../src/client/settings/plugin-links.ts')
  const { workbenchZh, workbenchEn } = await import('../src/client/settings/workbench-copy.ts')
  assert.equal(DOUBAO_ACTIVATE_URL, 'https://console.volcengine.com/speech/new/setting/activate?projectName=default')
  assert.equal(COKECLOUD_URL, 'https://vip.ih004.com/#/register?code=UHKslrCy')
  for (const key of [
    'workbench.helpFaqKeyQ',
    'workbench.helpFaqKeyIntro',
    'workbench.helpFaqKeyDoubaoBefore',
    'workbench.helpFaqKeyDoubaoLink',
    'workbench.helpFaqKeyDoubaoAfter',
    'workbench.helpFaqKeyOverseasBefore',
    'workbench.helpFaqKeyOverseasLink',
    'workbench.helpFaqKeyOverseasAfter',
    'settings.activateDoubaoService',
  ]) {
    assert.ok(workbenchZh[key], key)
    assert.ok(workbenchEn[key], key)
  }
})
