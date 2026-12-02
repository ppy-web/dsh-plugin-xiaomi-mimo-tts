import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { loadClientModule } from './helpers/client-modules.mjs'

const { HostSpeechStudioService } = await loadClientModule('src/host/studio-service.ts')
const { StudioDiskStore } = await loadClientModule('src/host/studio-store.ts')
const { speechCapabilities } = await loadClientModule('src/host/capabilities.ts')
const { encodeWavMono16 } = await loadClientModule('src/host/wav-stitcher.ts')
const { resolveTtsSettings } = await loadClientModule('src/utils/settings.ts')
const audio = encodeWavMono16(new Int16Array(4800).fill(432), 24000)

async function setup(t, { config = {}, runtime, synthesize } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-studio-novel-'))
  const settings = resolveTtsSettings(config)
  const calls = []
  const speech = {
    capabilities: () => speechCapabilities(settings),
    synthesize: request => {
      calls.push(request)
      return synthesize?.(request) ?? Promise.resolve({ data: audio, format: request.format, contentType: 'audio/wav' })
    },
  }
  const moss = async (_url, voice, text, signal) => {
    calls.push({ provider: 'moss', voice, text, signal })
    return audio
  }
  const open = () => new HostSpeechStudioService(speech, () => settings, new StudioDiskStore(dir), moss, undefined, runtime)
  const studio = open()
  t.after(async () => { await studio.dispose(); await rm(dir, { recursive: true, force: true }) })
  return { studio, open, calls }
}

test('catalog readiness and live line audio cover configured engines without creating Studio tasks', async t => {
  const { studio, calls } = await setup(t, { config: { apiKey: 'sk-fixture', mossEnabled: true } })
  const moss = await studio.saveRole({ name: '本地男声', provider: 'moss', voice: 'moss-1' })
  await studio.setRoleEnabled('builtin-narrator', false)
  const roles = await studio.readiness()
  assert.equal(roles.ready, true)
  assert.equal(roles.hasVoiceDesign, true)
  assert.equal(roles.roles.find(row => row.role.id === 'builtin-narrator').unavailableReason, 'studio-role-disabled')
  assert.equal(roles.roles.find(row => row.role.id === 'builtin-empress').ready, false)
  assert.equal(roles.roles.find(row => row.role.id === 'builtin-bingtang').profile.gender, 'female')
  assert.equal(roles.roles.find(row => row.role.id === 'builtin-bingtang').profile.age, 'youth')
  assert.equal(roles.roles.find(row => row.role.id === moss.id).ready, true)

  const text = '屋里还亮着一盏灯。'
  const before = await studio.roleLineFingerprint({ roleId: 'builtin-bingtang', text })
  const spoken = await studio.synthesizeRoleLine({ roleId: 'builtin-bingtang', text })
  assert.equal(spoken.contentType, 'audio/wav')
  assert.equal(spoken.data.toString('ascii', 0, 4), 'RIFF')
  assert.equal(spoken.voiceFingerprint, before)
  assert.equal(spoken.roleVoiceRateApplied, true)
  assert.notEqual(await studio.roleLineFingerprint({ roleId: 'builtin-bingtang', text, speechInstruction: '轻声' }), before)
  await studio.synthesizeRoleLine({ roleId: moss.id, text })
  await studio.synthesizeRoleLine({ adHocVoiceDesign: { name: '临时旁白', voiceDesignPrompt: '舒缓男声' }, text })
  assert.deepEqual(calls.map(({ provider, model }) => [provider, model]), [
    ['xiaomi', 'mimo-v2.5-tts'], ['moss', undefined], ['xiaomi', 'mimo-v2.5-tts-voicedesign'],
  ])
  const snapshot = await studio.snapshot()
  assert.equal(snapshot.tasks.length, 0)
  assert.equal(snapshot.roles.some(role => role.name === '临时旁白'), false)
})

test('live cancellation reaches the selected provider', async t => {
  const started = Promise.withResolvers()
  const { studio } = await setup(t, { config: { apiKey: 'sk-fixture' }, synthesize: request => {
    started.resolve(request.signal)
    return new Promise(() => {})
  } })
  const caller = new AbortController()
  const work = studio.synthesizeRoleLine({ roleId: 'builtin-bingtang', text: '测试取消', signal: caller.signal })
  const upstream = await started.promise
  const reason = new Error('cancel line')
  caller.abort(reason)
  await assert.rejects(work, error => error === reason)
  assert.equal(upstream.aborted, true)
})

test('streams the first verified paragraph and falls back only on omitted or invented passages', async t => {
  const tail = Promise.withResolvers()
  const requests = []
  const runtime = {
    getDefaultModel: () => ({ provider: 'fixture', model: 'fast' }),
    getLlm: () => ({
      async prepareCall(route, _signal, configure) {
        const controls = configure({}, { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } })
        return {
          config: { ...route, ...controls },
          async *stream(request) {
            requests.push(request)
            yield { type: 'text-delta', text: '@CAST 林青 | F | youth | gentle\n@L 0 | 林青 | 轻声 | 110 | 灯还' }
            yield { type: 'text-delta', text: '亮着。\n' }
            await tail.promise
            yield { type: 'text-delta', text: '@L 2 | narrator | | 100 | 改写结果。\n@L 3 | 林青 | | 200 | 天快亮了。' }
          },
        }
      },
    }),
  }
  const { studio } = await setup(t, { config: { apiKey: 'sk-fixture' }, runtime })
  const paragraphs = ['灯还亮着。', '风吹过巷口。', '门还开着。', '天快亮了。']
  const iterator = studio.streamChapterAdaptation({ paragraphs })[Symbol.asyncIterator]()
  const cast = (await iterator.next()).value.cast
  const first = (await iterator.next()).value.cue
  assert.equal(first.text, paragraphs[0])
  assert.equal(first.roleName, '林青')
  assert.equal(first.pauseAfterMs, 110)
  assert.equal(requests[0].reasoningEffort, 'low')
  assert.equal(requests[0].sessionId, undefined)
  tail.resolve()
  const rest = []
  for (let event = await iterator.next(); !event.done; event = await iterator.next()) rest.push(event.value)
  const cues = rest.filter(event => event.type === 'cue').map(event => event.cue)
  assert.deepEqual(cues.map(cue => cue.text), paragraphs.slice(1))
  assert.deepEqual(cues.map(cue => cue.fallback), [true, true, undefined])
  assert.equal(cues.at(-1).roleId, first.roleId)
  assert.equal(rest.at(-1).strategyUsed, 'llm')
  const next = await Array.fromAsync(studio.streamChapterAdaptation({
    paragraphs: ['林青说道：“还没睡吗？”'], strategy: 'heuristic', existingCast: cast,
  }))
  assert.equal(next.find(event => event.type === 'cue' && event.cue.roleName === '林青').cue.roleId, first.roleId)
})

test('archives atomically and reads a completed line during and after parallel recording', async t => {
  const mossEntered = Promise.withResolvers()
  const releaseCloud = Promise.withResolvers()
  const { studio, open } = await setup(t, { config: { apiKey: 'sk-fixture', mossEnabled: true }, synthesize: async request => {
    mossEntered.resolve()
    await releaseCloud.promise
    return { data: audio, format: request.format, contentType: 'audio/wav' }
  } })
  t.after(() => { releaseCloud.resolve() })
  const moss = await studio.saveRole({ name: '本地男声', provider: 'moss', voice: 'moss-1' })
  const origin = { kind: 'novel', bookKey: 'book', chapterIndex: 1, chapterContentHash: 'a'.repeat(64) }
  const input = {
    title: '第一回', origin,
    lines: [
      { roleId: 'builtin-bingtang', text: '灯还亮着。', sourceParagraphIndex: 0, pauseAfterMs: 220 },
      { roleId: moss.id, text: '风吹过巷口。', sourceParagraphIndex: 1, pauseAfterMs: 0 },
    ],
  }
  const [queued, repeated] = await Promise.all([studio.saveAndStartArchive(input), studio.saveAndStartArchive(input)])
  assert.equal(queued.task.id, repeated.task.id)
  await mossEntered.promise
  const during = await until(async () => (await studio.snapshot()).tasks[0].lines[1].status === 'completed')
  assert.equal(during, true)
  assert.equal((await studio.getTaskLineAudio(queued.task.id, 1)).toString('ascii', 0, 4), 'RIFF')
  releaseCloud.resolve()
  await until(async () => (await studio.snapshot()).tasks[0].status === 'completed')
  const finished = await studio.findCompletedTaskByOrigin('book', 1, origin.chapterContentHash)
  assert.equal(finished.id, queued.task.id)
  assert.deepEqual(finished.lines.map(line => line.sourceParagraphIndex), [0, 1])
  assert.ok(finished.lines[1].startMs > finished.lines[0].startMs)
  assert.equal(await studio.findCompletedTaskByOrigin('book', 1, 'b'.repeat(64)), undefined)
  assert.equal((await studio.getTaskLineAudio(finished.id, 1)).toString('ascii', 0, 4), 'RIFF')
  await studio.dispose()
  const reopened = open()
  try { assert.equal((await reopened.findCompletedTaskByOrigin('book', 1)).origin.kind, 'novel') }
  finally { await reopened.dispose() }
})

async function until(read) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await read()) return true
    await new Promise(resolve => setTimeout(resolve, 15))
  }
  assert.fail('Timed out waiting for Studio state')
}
