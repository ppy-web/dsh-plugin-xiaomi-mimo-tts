import assert from 'node:assert/strict'
import test from 'node:test'
import './support/host-fixtures.mjs'

test('open api catalog exposes all five capabilities with localized copy in zh and en', async () => {
  const { OPEN_API_CAPABILITIES } = await import('../src/client/settings/open-api-catalog.ts')
  const { workbenchZh, workbenchEn } = await import('../src/client/settings/workbench-copy.ts')

  assert.deepEqual(
    OPEN_API_CAPABILITIES.map(item => item.id),
    ['capabilities', 'open-synthesize', 'export-audio', 'open-studio', 'calls'],
  )

  for (const item of OPEN_API_CAPABILITIES) {
    for (const key of [item.titleKey, item.badgeKey, item.summaryKey, item.hintKey]) {
      assert.ok(workbenchZh[key], `Missing zh key: ${key}`)
      assert.ok(workbenchEn[key], `Missing en key: ${key}`)
    }
    assert.ok(item.routes.length > 0, `Capability ${item.id} must define routes`)
  }
})

test('buildOpenApiDocs includes all routes, studio actions, token handling and passport info', async () => {
  const { buildOpenApiDocs } = await import('../src/client/settings/open-api-catalog.ts')
  const studioActions = [
    'save-role',
    'delete-role',
    'import-script',
    'save-script',
    'delete-script',
    'start-task',
    'pause-task',
    'resume-task',
    'cancel-task',
    'delete-task',
    'export-task-audio',
  ]

  for (const locale of ['zh', 'en']) {
    const withToken = buildOpenApiDocs({
      baseUrl: 'http://127.0.0.1:3080/plugins/xiaomi-mimo-tts///',
      token: 'tok-123456',
      locale,
      callsEnabled: false,
      passport: {
        url: 'http://127.0.0.1:3101/api/synthesize',
        listening: true,
        lanAddress: '192.168.1.20',
        token: '8842',
      },
    }, 'all')

    for (const expected of [
      'http://127.0.0.1:3080/plugins/xiaomi-mimo-tts',
      'Authorization: Bearer tok-123456',
      '/capabilities',
      '/open-synthesize',
      '/export-audio',
      '/audio/<audioId>',
      '/open-studio',
      '/calls',
      'http://127.0.0.1:3101/api/synthesize',
      'http://127.0.0.1:3101/api/health',
      '192.168.1.20',
      '8842',
      'unknown-request-field',
      ...studioActions,
    ]) {
      assert.ok(withToken.includes(expected), `[${locale}] expected docs to contain ${expected}`)
    }
    assert.ok(!withToken.includes('undefined'), `[${locale}] docs must not contain undefined`)

    const withoutToken = buildOpenApiDocs({
      baseUrl: 'http://127.0.0.1:3080/plugins/xiaomi-mimo-tts',
      locale,
    }, 'all')
    assert.ok(withoutToken.includes('<openApiToken>'), `[${locale}] expected token placeholder`)

    const studioOnly = buildOpenApiDocs({
      baseUrl: 'http://127.0.0.1:3080/plugins/xiaomi-mimo-tts',
      locale,
    }, 'open-studio')
    assert.ok(studioOnly.includes('/open-studio'))
    assert.ok(!studioOnly.includes('### 5.'), `[${locale}] scoped studio docs should omit calls section`)
  }
})

test('buildOpenApiAgentPrompt includes discovery rule and multi-voice 4-step workflow', async () => {
  const { buildOpenApiAgentPrompt } = await import('../src/client/settings/open-api-catalog.ts')

  for (const locale of ['zh', 'en']) {
    const prompt = buildOpenApiAgentPrompt({
      baseUrl: 'http://127.0.0.1:3080/plugins/xiaomi-mimo-tts',
      token: 'secret-token',
      locale,
      passport: {
        url: 'http://127.0.0.1:3101/api/synthesize',
        listening: true,
        token: '1234',
      },
    }, 'all')

    for (const expected of [
      '/capabilities',
      '/open-synthesize',
      '/export-audio',
      '/open-studio',
      '/calls',
      'save-role',
      'import-script',
      'start-task',
      'taskId',
      'export-task-audio',
      'Bearer secret-token',
      'http://127.0.0.1:3101/api/synthesize',
      'http://127.0.0.1:3101/api/health',
    ]) {
      assert.ok(prompt.includes(expected), `[${locale}] expected prompt to contain ${expected}`)
    }
    assert.ok(!prompt.includes('undefined'), `[${locale}] prompt must not contain undefined`)

    const studioPrompt = buildOpenApiAgentPrompt({
      baseUrl: 'http://127.0.0.1:3080/plugins/xiaomi-mimo-tts',
      locale,
    }, 'open-studio')
    assert.ok(studioPrompt.includes('<openApiToken>'))
    assert.ok(studioPrompt.includes('save-role'))
    assert.ok(studioPrompt.includes('import-script'))
    assert.ok(studioPrompt.includes('start-task'))
    assert.ok(studioPrompt.includes('export-task-audio'))
    assert.ok(!studioPrompt.includes('### 外部主动来电'))
  }
})

test('buildCapabilityCurl and buildPassportAgentPrompt cover all endpoints and placeholders', async () => {
  const {
    OPEN_API_CAPABILITIES,
    buildCapabilityCurl,
    buildPassportAgentPrompt,
    resolvePassportHealthUrl,
  } = await import('../src/client/settings/open-api-catalog.ts')

  for (const item of OPEN_API_CAPABILITIES) {
    const cmd = buildCapabilityCurl(item.id, {
      baseUrl: 'http://127.0.0.1:3080/plugins/xiaomi-mimo-tts/',
      locale: 'zh',
    })
    assert.ok(cmd.includes('curl'), `Expected curl command for ${item.id}`)
    assert.ok(cmd.includes('<openApiToken>'), `Expected token placeholder for ${item.id}`)
    assert.ok(cmd.includes(`/${item.id === 'export-audio' ? 'export-audio' : item.id}`))
  }

  assert.equal(resolvePassportHealthUrl({ host: '0.0.0.0', port: 3101 }), 'http://127.0.0.1:3101/api/health')
  assert.equal(resolvePassportHealthUrl({ host: '192.168.1.9', port: 4200 }), 'http://192.168.1.9:4200/api/health')

  const passportZh = buildPassportAgentPrompt('http://127.0.0.1:3101/api/synthesize', '192.168.1.50', '', 'zh')
  assert.ok(passportZh.includes('/api/health'))
  assert.ok(passportZh.includes('192.168.1.50:3101/api/synthesize'))
  assert.ok(passportZh.includes('<Terminal Connector accessToken>'))

  const passportEn = buildPassportAgentPrompt('http://127.0.0.1:3101/api/synthesize', undefined, '4321', 'en')
  assert.ok(passportEn.includes('/api/health'))
  assert.ok(passportEn.includes('Bearer 4321'))
})
