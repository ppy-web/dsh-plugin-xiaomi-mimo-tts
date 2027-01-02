import assert from 'node:assert/strict'
import { mkdir, mkdtempDisposable, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { jsonHeaders, serveRoutes } from './support/host-fixtures.mjs'

const {
  ARCHIVE_MAX_BYTES,
  ARCHIVE_MAX_ENTRIES,
  TTS_ARCHIVE_ALL_ROUTE,
  TTS_ARCHIVE_AUDIO_ROUTE,
  TTS_ARCHIVE_ENTRY_AUDIO_ROUTE,
  TTS_ARCHIVE_ENTRY_FINALIZE_ROUTE,
  TTS_ARCHIVE_ENTRY_PARTS_ROUTE,
  TTS_ARCHIVE_ENTRY_ROUTE,
  TTS_ARCHIVE_LIST_ROUTE,
  TTS_ARCHIVE_STATS_ROUTE,
  TTS_DESKTOP_WRITE_HEADER,
  TTS_ROUTE,
  TTS_STREAM_ROUTE,
} = await import('../src/constants.ts')
const { ArchiveDiskStore, hashArchiveId } = await import('../src/host/archive-store.ts')
const { registerArchiveRoutes } = await import('../src/host/archive-routes.ts')
const { encodeWavMono16, decodeWavMono16 } = await import('../src/host/wav-stitcher.ts')
const { AudioHistory } = await import('../src/client/history/audio-history.ts')
const { ARCHIVE_MIGRATED_STORAGE_KEY } = await import('../src/client/history/archive-migration.ts')
const { PcmRecording } = await import('../src/client/history/pcm-recording.ts')
const { HistoryReplay } = await import('../src/client/history/history-replay.ts')
const { PlaybackController } = await import('../src/client/playback/playback-controller.ts')
const { LiveSpeechController } = await import('../src/client/playback/live-speech-controller.ts')
const { playCompletedReply, handleReadAloudClick } = await import('../src/client/playback/read-aloud-playback.ts')
const { coreZh, coreEn } = await import('../src/client/core-localization.ts')
const { searchSettings } = await import('../src/client/settings/settings-search.ts')
const { savingReplayWriteOps } = await import('../src/client/settings/voice-reading-options.ts')
const { resolveTtsSettings, makeReplyArchiveId } = await import('../src/shared.ts')
const { Config, readConfig } = await import('../lib/index.js')

function sampleWav(value, sampleCount = 240, sampleRate = 24000) {
  return encodeWavMono16(new Int16Array(sampleCount).fill(value), sampleRate)
}

function sampleMp3(body = 'mock-mp3-audio-bytes') {
  return Buffer.concat([Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00', 'binary'), Buffer.from(body)])
}

function installFakeAudioContext(t) {
  const original = globalThis.AudioContext
  globalThis.AudioContext = class FakeAudioContext {
    constructor() {
      this.state = 'running'
      this.currentTime = 0
      this.sampleRate = 24000
      this.destination = {}
    }
    addEventListener() {}
    removeEventListener() {}
    async resume() { this.state = 'running' }
    async suspend() { this.state = 'suspended' }
    async close() { this.state = 'closed' }
    createGain() {
      return {
        gain: { value: 1, setValueAtTime() {}, cancelScheduledValues() {}, linearRampToValueAtTime() {} },
        connect() {},
        disconnect() {},
      }
    }
    createBuffer(_channels, length, sampleRate) {
      const data = new Float32Array(length)
      return { duration: length / sampleRate, getChannelData: () => data }
    }
    createBufferSource() {
      const listeners = new Map()
      return {
        buffer: null,
        playbackRate: { value: 1 },
        addEventListener(type, fn) {
          const list = listeners.get(type) ?? []
          list.push(fn)
          listeners.set(type, list)
        },
        removeEventListener(type, fn) {
          listeners.set(type, (listeners.get(type) ?? []).filter(item => item !== fn))
        },
        connect() {},
        disconnect() {},
        stop() {},
        start() {
          setImmediate(() => {
            for (const fn of [...(listeners.get('ended') ?? [])]) fn()
          })
        },
      }
    }
  }
  t.after(() => {
    if (original) globalThis.AudioContext = original
    else delete globalThis.AudioContext
  })
}

function installFakeAudio(t, events = []) {
  const original = globalThis.Audio
  const originalWindow = globalThis.window
  const originalDoc = globalThis.document
  const instances = []
  globalThis.Audio = class FakeAudio {
    constructor(src) {
      this.src = src
      this.paused = true
      this.volume = 1
      this.playbackRate = 1
      this.currentTime = 0
      this.duration = 1.5
      this.preload = 'auto'
      this.listeners = new Map()
      instances.push(this)
    }
    addEventListener(type, fn) {
      const list = this.listeners.get(type) ?? []
      list.push(fn)
      this.listeners.set(type, list)
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type) ?? []
      this.listeners.set(type, list.filter(item => item !== fn))
    }
    emit(type) {
      for (const fn of [...(this.listeners.get(type) ?? [])]) fn()
    }
    async play() {
      this.paused = false
      events.push({ type: 'play', src: this.src })
    }
    pause() { this.paused = true }
    removeAttribute(name) { if (name === 'src') this.src = '' }
    load() {}
  }
  t.after(() => {
    if (original) globalThis.Audio = original
    else delete globalThis.Audio
    if (originalWindow !== undefined) globalThis.window = originalWindow
    else delete globalThis.window
    if (originalDoc !== undefined) globalThis.document = originalDoc
    else delete globalThis.document
  })
  return instances
}

function withBaseUrl(t, baseUrl, extraFetch) {
  const originalFetch = globalThis.fetch.bind(globalThis)
  const originalDoc = globalThis.document
  globalThis.document = { baseURI: `${baseUrl}/` }
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const resolved = raw.startsWith('http://') || raw.startsWith('https://') ? raw : `${baseUrl}${raw.startsWith('/') ? raw : `/${raw}`}`
    if (extraFetch) {
      const handled = await extraFetch(resolved, init, originalFetch)
      if (handled !== undefined) return handled
    }
    return originalFetch(resolved, init)
  })
  t.after(() => {
    if (originalDoc !== undefined) globalThis.document = originalDoc
    else delete globalThis.document
  })
}

async function waitFor(predicate, timeoutMs = 2000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('Timed out waiting for condition')
}

test('savingReplay defaults to false across host schema, readConfig, resolveTtsSettings, writeOps, and settings search', () => {
  const config = Config({})
  assert.equal(config.savingReplay.get(), false)
  assert.equal(readConfig(config).savingReplay, false)
  assert.equal(readConfig(Config({ savingReplay: true })).savingReplay, true)
  assert.equal(resolveTtsSettings(undefined).savingReplay, false)
  assert.equal(resolveTtsSettings({ savingReplay: true }).savingReplay, true)
  assert.deepEqual(savingReplayWriteOps(true), [{ op: 'set', path: ['savingReplay'], value: true }])

  for (const query of ['省流', '节流重播', '缓存', '重播', '重新生成', 'Shift', 'quota', 'replay']) {
    const dict = /^[a-z]/i.test(query) ? coreEn : coreZh
    const hit = searchSettings(query, key => dict[key] ?? key, {
      provider: 'xiaomi', voiceDesign: false, doubaoClone: false, soundEnabled: false,
      mossEnabled: false, mossSelected: false, maintenance: true,
    })
    assert.ok(hit.visible.has('settings.savingReplay'), `expected search "${query}" to match savingReplay`)
    assert.ok(hit.groups.has('host'))
  }
})

test('voice reading writes toggle savingReplay, inherit defaults via unset, and roll back failed saves', async () => {
  const { createVoiceReadingWrites } = await import('../src/client/settings/voice-reading-writes.ts')
  const base = { savingReplay: false }
  const path = ['savingReplay']
  const mutations = []
  let value = { ...base, autoPlay: true }
  let accept = true
  const writes = createVoiceReadingWrites({
    getSnapshot: () => ({ base, value }),
    mutate: async ops => {
      mutations.push(ops)
      if (accept) value = { ...value, savingReplay: ops[0].op === 'set' ? ops[0].value : base.savingReplay }
      return accept
    },
  }, () => true)
  writes.write(savingReplayWriteOps(true))
  assert.deepEqual(writes.getSnapshot().patch, { savingReplay: true })
  await tick()
  assert.deepEqual(mutations[0], [{ op: 'set', path, value: true }])
  writes.write(savingReplayWriteOps(false))
  await tick()
  assert.deepEqual(mutations[1], [{ op: 'unset', path }])
  accept = false
  writes.write(savingReplayWriteOps(true))
  await tick()
  assert.deepEqual(writes.getSnapshot(), { patch: {}, failed: true })
  assert.equal(value.savingReplay, false)
})

test('ArchiveDiskStore keeps the previous complete audio when a regeneration is interrupted or oversized', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'dsh-archive-preserve-'))
  let clock = 1_700_000_000_000
  const store = new ArchiveDiskStore({
    root: dir.path,
    maxEntryBytes: 8_000,
    recordingTimeoutMs: 1_000,
    minFreeDiskBytes: 0,
    now: () => clock,
    freeDiskBytes: async () => 10_000_000_000,
  })

  await store.upsertEntry({ id: 'reply-1', replyId: 'reply-1', source: 'conversation', text: '第一版', format: 'wav' })
  const original = await store.putAudio('reply-1', 'wav', sampleWav(4, 240))
  assert.equal(original.status, 'complete')

  // A regeneration that exceeds the single-entry limit must not destroy the previous audio
  clock += 1_000
  await store.upsertEntry({ id: 'reply-1', replyId: 'reply-1', source: 'conversation', text: '第二版', format: 'wav' })
  await assert.rejects(store.putAudio('reply-1', 'wav', sampleWav(5, 5_000)), { code: 'archive-entry-too-large', status: 413 })
  const preserved = await store.getEntry('reply-1')
  assert.equal(preserved?.status, 'complete')
  assert.equal(preserved?.bytes, original.bytes)
  assert.ok((await store.lookupCompleteReply('reply-1')) !== null, 'preserved audio must stay hittable')
  assert.equal((await store.getAudioFile('reply-1')).record.bytes, original.bytes)

  // An interrupted regeneration heals back to the previous complete record instead of dropping to partial
  clock += 1_000
  await store.upsertEntry({ id: 'reply-1', replyId: 'reply-1', source: 'conversation', text: '第三版', format: 'wav' })
  clock += 5_000
  const healed = (await store.list()).entries.find(item => item.id === 'reply-1')
  assert.equal(healed?.status, 'complete')
  assert.equal(healed?.bytes, original.bytes)
  assert.ok((await store.lookupCompleteReply('reply-1')) !== null)

  // A recording that never produced audio still heals to partial and stays un-hittable
  await store.upsertEntry({ id: 'reply-2', replyId: 'reply-2', source: 'conversation', text: '没有音频', format: 'wav' })
  clock += 5_000
  const noAudio = (await store.list()).entries.find(item => item.id === 'reply-2')
  assert.equal(noAudio?.status, 'partial')
  assert.equal(noAudio?.bytes, 0)
  assert.equal(await store.lookupCompleteReply('reply-2'), null)
})

test('completed host audio honors disk limits and queues before a subsequent delete', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'dsh-archive-host-'))
  const audio = sampleMp3()
  let available = 100 + audio.length
  const store = new ArchiveDiskStore({ root: dir.path, minFreeDiskBytes: 100, freeDiskBytes: async () => available })
  const input = { id: 'native', source: 'conversation', text: '已保存', format: 'mp3' }
  const saved = await store.saveCompleteAudio(input, audio)
  available--
  await assert.rejects(store.saveCompleteAudio({ ...input, text: '不应覆盖' }, audio), { code: 'archive-disk-low' })
  assert.deepEqual(await store.getEntry(input.id), saved)
  available++
  await assert.rejects(store.saveCompleteAudio({ ...input, id: 'invalid' }, Buffer.from('invalid')), { code: 'invalid-audio-format' })
  assert.equal(await store.getEntry('invalid'), null)
  const rewrite = store.saveCompleteAudio(input, audio)
  const deletion = store.deleteEntry(input.id)
  await Promise.all([rewrite, deletion])
  assert.equal((await store.list()).total, 0)
})

test('ArchiveDiskStore refreshes its cached index when another instance writes', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'dsh-archive-refresh-'))
  const storeA = new ArchiveDiskStore({ root: dir.path, freeDiskBytes: async () => 10_000_000_000 })
  const storeB = new ArchiveDiskStore({ root: dir.path, freeDiskBytes: async () => 10_000_000_000 })

  assert.equal((await storeA.list()).total, 0)
  await storeB.upsertEntry({ id: 'foreign-1', source: 'conversation', text: '另一个实例', format: 'wav' })
  await storeB.putAudio('foreign-1', 'wav', sampleWav(2, 240))
  assert.equal((await storeA.list()).total, 1, 'foreign writes must invalidate the cached index')
  assert.equal((await storeA.getStats()).count, 1)
})

test('interleaved stores preserve foreign entries when updating their own cached index and enforcing quota', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'dsh-archive-interleaved-'))
  const options = { root: dir.path, maxEntries: 2, minFreeDiskBytes: 0 }
  const first = new ArchiveDiskStore(options)
  const second = new ArchiveDiskStore(options)
  await first.list()
  await second.upsertEntry({ id: 'remote', source: 'conversation', text: 'remote', createdAt: 1 })
  await second.putAudio('remote', 'wav', sampleWav(1, 120))
  await first.upsertEntry({ id: 'local', source: 'conversation', text: 'local', createdAt: 2 })
  await first.putAudio('local', 'wav', sampleWav(2, 120))
  assert.deepEqual((await first.list()).entries.map(entry => entry.id), ['local', 'remote'])
  await second.upsertEntry({ id: 'newest', source: 'conversation', text: 'third', createdAt: 3 })
  await second.putAudio('newest', 'wav', sampleWav(3, 120))
  assert.equal(await first.getEntry('remote'), null)
  assert.deepEqual((await first.list()).entries.map(entry => entry.id), ['newest', 'local'])
})

test('a slow archive stream cannot block deletion or resurrect the deleted record', { timeout: 5000 }, async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'dsh-archive-slow-'))
  const first = new ArchiveDiskStore({ root: dir.path, minFreeDiskBytes: 0 })
  const second = new ArchiveDiskStore({ root: dir.path, minFreeDiskBytes: 0 })
  const started = Promise.withResolvers()
  const resume = Promise.withResolvers()
  async function* pending() {
    started.resolve()
    await resume.promise
    yield sampleWav(3, 120)
  }
  await first.upsertEntry({ id: 'slow', source: 'conversation', text: 'slow' })
  const upload = first.putAudio('slow', 'wav', pending())
  await started.promise
  try {
    assert.equal(await second.deleteEntry('slow'), true)
  } finally {
    resume.resolve()
  }
  await assert.rejects(upload, { code: 'archive-entry-not-found' })
  assert.equal((await first.list()).total, 0)
})

test('ArchiveDiskStore enforces atomic writes, hashed path safety, quotas, disk-space guard, size limits, and self-healing', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'dsh-archive-store-'))
  let clock = 1_700_000_000_000
  let freeBytes = 2 * 1024 * 1024 * 1024
  const warnings = []
  const store = new ArchiveDiskStore({
    root: dir.path,
    maxEntries: 3,
    maxBytes: 20_000,
    maxEntryBytes: 8_000,
    minFreeDiskBytes: 1_000_000,
    recordingTimeoutMs: 10 * 60 * 1000,
    now: () => clock,
    freeDiskBytes: async () => freeBytes,
    logger: { warn: (...args) => warnings.push(args) },
  })

  // Path traversal IDs are safely hashed inside entries/
  const dangerousId = '../../etc/passwd:msg-1'
  await store.upsertEntry({ id: dangerousId, replyId: dangerousId, source: 'conversation', text: '安全测试', format: 'wav' })
  const saved = await store.putAudio(dangerousId, 'wav', sampleWav(7, 240))
  assert.equal(saved.status, 'complete')
  assert.ok(saved.bytes > 44)
  assert.equal(saved.durationMs, 10)
  const hit = await store.lookupCompleteReply(dangerousId)
  assert.equal(hit?.id, dangerousId)

  // Missing audio file makes entry partial & un-hittable while keeping list healthy
  const audioInfo = await store.getAudioFile(dangerousId)
  await rm(audioInfo.path)
  assert.equal(await store.lookupCompleteReply(dangerousId), null)
  const listedAfterDelete = await store.list()
  assert.equal(listedAfterDelete.entries.length, 1)
  assert.equal(listedAfterDelete.entries[0].status, 'partial')
  assert.equal(listedAfterDelete.entries[0].bytes, 0)
  await assert.rejects(store.getAudioFile(dangerousId), { code: 'archive-audio-not-found' })

  // Corrupt sidecar is skipped with warning and never breaks list
  await writeFile(join(store.entriesDir, 'corrupt-sidecar.json'), '{not-valid-json')
  assert.equal((await store.list()).entries.length, 1)
  assert.ok(warnings.length >= 1)
  await rm(join(store.entriesDir, 'corrupt-sidecar.json'))

  // Single-entry size limit (> maxEntryBytes) rejects with 413 and marks partial
  clock += 1000
  await store.upsertEntry({ id: 'too-big', source: 'conversation', text: '超长音频', format: 'wav' })
  await assert.rejects(store.putAudio('too-big', 'wav', sampleWav(1, 5000)), { code: 'archive-entry-too-large', status: 413 })
  assert.equal((await store.getEntry('too-big'))?.status, 'partial')
  assert.equal((await store.getEntry('too-big'))?.bytes, 0)

  // Disk free space guard (< minFreeDiskBytes) rejects new writes while preserving existing entries
  freeBytes = 500_000
  await assert.rejects(store.upsertEntry({ id: 'disk-full', source: 'conversation', text: '空间不足', format: 'wav' }), { code: 'archive-disk-low', status: 507 })
  freeBytes = 2 * 1024 * 1024 * 1024

  // Eviction skips recording entries and evicts oldest createdAt entries first
  await store.clearAll()
  clock = 1_700_000_010_000
  await store.upsertEntry({ id: 'old-1', source: 'conversation', text: '1', format: 'wav' })
  await store.putAudio('old-1', 'wav', sampleWav(1, 100))
  clock += 1000
  await store.upsertEntry({ id: 'active-rec', source: 'conversation', status: 'recording', text: 'recording', format: 'wav' })
  clock += 1000
  await store.upsertEntry({ id: 'mid-2', source: 'conversation', text: '2', format: 'wav' })
  await store.putAudio('mid-2', 'wav', sampleWav(2, 100))
  clock += 1000
  await store.upsertEntry({ id: 'new-3', source: 'conversation', text: '3', format: 'wav' })
  await store.putAudio('new-3', 'wav', sampleWav(3, 100))

  const afterEvict = await store.list()
  assert.equal(afterEvict.entries.length, 3)
  assert.ok(!afterEvict.entries.some(item => item.id === 'old-1'), 'oldest complete entry should be evicted')
  assert.ok(afterEvict.entries.some(item => item.id === 'active-rec'), 'recording entry must not be evicted')

  // Stale recording (> 10 min) heals to partial automatically on scan
  clock += 11 * 60 * 1000
  const healed = await store.getEntry('active-rec')
  assert.equal(healed?.status, 'partial')

  // Byte-budget eviction evicts oldest entries when totalBytes exceeds maxBytes
  await store.clearAll()
  const byteStore = new ArchiveDiskStore({
    root: dir.path,
    maxEntries: 50,
    maxBytes: 1200,
    maxEntryBytes: 8_000,
    minFreeDiskBytes: 0,
    now: () => clock,
  })
  for (let idx = 0; idx < 3; idx += 1) {
    clock += 1000
    await byteStore.upsertEntry({ id: `byte-${idx}`, source: 'conversation', text: `b${idx}`, format: 'wav' })
    await byteStore.putAudio(`byte-${idx}`, 'wav', sampleWav(idx + 1, 240)) // 524 bytes each -> 3 * 524 = 1572 > 1200
  }
  const byteList = await byteStore.list()
  assert.equal(byteList.total, 2)
  assert.ok(byteList.bytes <= 1200)
  assert.ok(!byteList.entries.some(item => item.id === 'byte-0'), 'oldest entry must be evicted on byte budget')
})

test('ArchiveDiskStore stitches multipart WAVs in seq order with overwrite support (fast path and mixed-rate fallback)', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'dsh-archive-stitch-'))
  const store = new ArchiveDiskStore({ root: dir.path, freeDiskBytes: async () => 10_000_000_000 })

  // Fast path: out-of-order seq (1 then 0), duplicate seq 0 overwrite
  await store.upsertEntry({ id: 's1:m1', replyId: 's1:m1', source: 'conversation', text: '第一段。第二段。', format: 'wav' })
  await store.putPart('s1:m1', 1, sampleWav(20, 240, 24000))
  await store.putPart('s1:m1', 0, sampleWav(99, 240, 24000))
  await store.putPart('s1:m1', 0, sampleWav(10, 240, 24000))
  const fastResult = await store.finalizeEntry('s1:m1', { status: 'complete' })
  assert.equal(fastResult.skipped, false)
  assert.equal(fastResult.entry.status, 'complete')
  assert.equal(fastResult.entry.partCount, 2)
  assert.equal(fastResult.entry.durationMs, 20)
  const fastAudio = await store.getAudioFile('s1:m1')
  const { readFile } = await import('node:fs/promises')
  const decodedFast = decodeWavMono16(await readFile(fastAudio.path))
  assert.equal(decodedFast.sampleRate, 24000)
  assert.equal(decodedFast.samples.length, 480)
  assert.equal(decodedFast.samples[0], 10)
  assert.equal(decodedFast.samples[240], 20)

  // Mixed sample-rate fallback path (16 kHz + 24 kHz)
  await store.upsertEntry({ id: 's1:m2', replyId: 's1:m2', source: 'conversation', text: '混采样率', format: 'wav' })
  await store.putPart('s1:m2', 0, sampleWav(5, 160, 16000))
  await store.putPart('s1:m2', 1, sampleWav(15, 240, 24000))
  const mixedResult = await store.finalizeEntry('s1:m2', { status: 'complete' })
  assert.equal(mixedResult.entry.status, 'complete')
  assert.equal(mixedResult.entry.partCount, 2)
  const mixedAudio = await store.getAudioFile('s1:m2')
  const decodedMixed = decodeWavMono16(await readFile(mixedAudio.path))
  assert.equal(decodedMixed.sampleRate, 24000)
  assert.equal(decodedMixed.samples.length, 480)
  assert.equal(decodedMixed.samples[0], 5)
  assert.equal(decodedMixed.samples[479], 15)
})

test('ArchiveDiskStore handles concurrent multi-instance writes cleanly', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'dsh-archive-multi-'))
  const storeA = new ArchiveDiskStore({ root: dir.path, freeDiskBytes: async () => 10_000_000_000 })
  const storeB = new ArchiveDiskStore({ root: dir.path, freeDiskBytes: async () => 10_000_000_000 })

  // Concurrent writes from two instances (both distinct IDs and contending same ID)
  await Promise.all([
    ...Array.from({ length: 12 }, (_, idx) => (async () => {
      const store = idx % 2 === 0 ? storeA : storeB
      const id = `concurrent-${idx}`
      await store.upsertEntry({ id, source: 'conversation', text: `entry ${idx}`, format: 'wav' })
      await store.putAudio(id, 'wav', sampleWav(idx + 1, 120))
    })()),
    (async () => {
      await storeA.upsertEntry({ id: 'shared-reply', replyId: 'shared-reply', source: 'conversation', text: 'A', format: 'wav' })
      await storeA.putAudio('shared-reply', 'wav', sampleWav(11, 120))
    })(),
    (async () => {
      await storeB.upsertEntry({ id: 'shared-reply', replyId: 'shared-reply', source: 'conversation', text: 'B', format: 'wav' })
      await storeB.putAudio('shared-reply', 'wav', sampleWav(22, 120))
    })(),
  ])

  const listed = await storeA.list()
  assert.equal(listed.entries.length, 13)
  assert.ok(listed.entries.every(item => item.status === 'complete' && item.bytes > 44))
})

test('ArchiveDiskStore scans 500 entries and reuses its cached index', async t => {
  // Cold filesystem I/O varies with disk contention. Report the target separately from the regression limit.
  const coldTargetMs = 500
  const coldLimitMs = 2000
  await using perfDir = await mkdtempDisposable(join(tmpdir(), 'dsh-archive-perf-'))
  const perfStore = new ArchiveDiskStore({ root: perfDir.path, freeDiskBytes: async () => 10_000_000_000 })
  await mkdir(perfStore.entriesDir, { recursive: true })
  const dummyWav = sampleWav(1, 24)
  await Promise.all(Array.from({ length: 500 }, async (_, idx) => {
    const id = `perf-entry-${idx}`
    const hash = hashArchiveId(id)
    await Promise.all([
      writeFile(join(perfStore.entriesDir, `${hash}.json`), JSON.stringify({
        version: 1, id, source: 'conversation', status: 'complete',
        createdAt: 1_700_000_000_000 + idx, updatedAt: 1_700_000_000_000 + idx,
        text: `第 ${idx} 条归档测试文本`, textLength: 10, format: 'wav', bytes: dummyWav.length,
        voiceRateApplied: false, configLabel: '小米 MiMo · 冰糖 · 1.0×',
      })),
      writeFile(join(perfStore.entriesDir, `${hash}.wav`), dummyWav),
    ])
  }))
  // Prime filesystem metadata so first-write antivirus scanning does not skew the read benchmark.
  await perfStore.list()
  const freshColdStore = new ArchiveDiskStore({ root: perfDir.path, freeDiskBytes: async () => 10_000_000_000 })
  const startedAt = performance.now()
  const perfList = await freshColdStore.list()
  const coldElapsedMs = performance.now() - startedAt
  assert.equal(perfList.total, 500)
  if (coldElapsedMs >= coldTargetMs) t.diagnostic(`500-entry cold scan took ${coldElapsedMs.toFixed(1)}ms (target < ${coldTargetMs}ms)`)
  assert.ok(coldElapsedMs < coldLimitMs, `expected 500-entry cold scan < ${coldLimitMs}ms, got ${coldElapsedMs.toFixed(1)}ms`)
  const warmStart = performance.now()
  const warmList = await freshColdStore.list()
  const warmElapsedMs = performance.now() - warmStart
  assert.equal(warmList.total, 500)
  assert.ok(warmElapsedMs < 50, `expected 500-entry cached scan < 50ms, got ${warmElapsedMs.toFixed(1)}ms`)
})

test('Host archive HTTP routes support CRUD, Range, HEAD, download headers, multipart finalize, stats, and write guards', async t => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'dsh-archive-routes-'))
  const store = new ArchiveDiskStore({ root: dir.path, freeDiskBytes: async () => 10_000_000_000 })
  const baseUrl = await serveRoutes(t, {}, ctx => registerArchiveRoutes(ctx, store))

  // Write without desktop header or same-origin header is denied (403)
  const denied = await fetch(`${baseUrl}${TTS_ARCHIVE_ENTRY_ROUTE}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'x', source: 'conversation', text: 'hi' }),
  })
  assert.equal(denied.status, 403)

  // Create + upload MP3 audio
  const createRes = await fetch(`${baseUrl}${TTS_ARCHIVE_ENTRY_ROUTE}`, {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify({
      id: 'sess-1:msg-1', replyId: 'sess-1:msg-1', sessionId: 'sess-1', messageId: 'msg-1',
      source: 'conversation', text: '测试归档音频', format: 'mp3', configLabel: '豆包 · 温柔女声 · 1.0×',
    }),
  })
  assert.equal(createRes.status, 201)

  // Still recording -> replyId lookup returns 404
  assert.equal((await fetch(`${baseUrl}${TTS_ARCHIVE_ENTRY_ROUTE}?replyId=${encodeURIComponent('sess-1:msg-1')}`)).status, 404)

  const mp3 = sampleMp3('0123456789abcdef')
  const uploadRes = await fetch(`${baseUrl}${TTS_ARCHIVE_ENTRY_AUDIO_ROUTE}?id=${encodeURIComponent('sess-1:msg-1')}`, {
    method: 'PUT',
    headers: { 'content-type': 'audio/mpeg', [TTS_DESKTOP_WRITE_HEADER]: '1' },
    body: mp3,
  })
  assert.equal(uploadRes.status, 200)

  // Complete -> replyId lookup returns 200
  const lookupRes = await fetch(`${baseUrl}${TTS_ARCHIVE_ENTRY_ROUTE}?replyId=${encodeURIComponent('sess-1:msg-1')}`)
  assert.equal(lookupRes.status, 200)
  const looked = await lookupRes.json()
  assert.equal(looked.status, 'complete')
  assert.equal(looked.configLabel, '豆包 · 温柔女声 · 1.0×')

  // HEAD, full GET, Range 206, invalid Range 416, and download Content-Disposition
  const audioUrl = `${baseUrl}${TTS_ARCHIVE_AUDIO_ROUTE}?id=${encodeURIComponent('sess-1:msg-1')}`
  const headRes = await fetch(audioUrl, { method: 'HEAD' })
  assert.equal(headRes.status, 200)
  assert.equal(headRes.headers.get('accept-ranges'), 'bytes')
  assert.equal(headRes.headers.get('content-type'), 'audio/mpeg')
  assert.equal(Number(headRes.headers.get('content-length')), mp3.length)

  const rangeRes = await fetch(audioUrl, { headers: { range: 'bytes=0-9' } })
  assert.equal(rangeRes.status, 206)
  assert.equal(rangeRes.headers.get('content-range'), `bytes 0-9/${mp3.length}`)
  assert.deepEqual(Buffer.from(await rangeRes.arrayBuffer()), mp3.subarray(0, 10))

  const badRange = await fetch(audioUrl, { headers: { range: 'bytes=9999-10000' } })
  assert.equal(badRange.status, 416)

  const dlRes = await fetch(`${audioUrl}&download=1`)
  assert.equal(dlRes.status, 200)
  assert.match(dlRes.headers.get('content-disposition') ?? '', /^attachment; filename="/u)

  // Multipart upload + finalize via HTTP
  await fetch(`${baseUrl}${TTS_ARCHIVE_ENTRY_ROUTE}`, {
    method: 'POST', headers: jsonHeaders,
    body: JSON.stringify({ id: 'sess-1:msg-2', replyId: 'sess-1:msg-2', source: 'conversation', text: '分段回复', format: 'wav' }),
  })
  assert.equal((await fetch(`${baseUrl}${TTS_ARCHIVE_ENTRY_PARTS_ROUTE}?id=${encodeURIComponent('sess-1:msg-2')}&seq=0`, {
    method: 'POST', headers: { 'content-type': 'audio/wav', [TTS_DESKTOP_WRITE_HEADER]: '1' }, body: sampleWav(3, 120),
  })).status, 200)
  assert.equal((await fetch(`${baseUrl}${TTS_ARCHIVE_ENTRY_PARTS_ROUTE}?id=${encodeURIComponent('sess-1:msg-2')}&seq=1`, {
    method: 'POST', headers: { 'content-type': 'audio/wav', [TTS_DESKTOP_WRITE_HEADER]: '1' }, body: sampleWav(4, 120),
  })).status, 200)
  const finRes = await fetch(`${baseUrl}${TTS_ARCHIVE_ENTRY_FINALIZE_ROUTE}?id=${encodeURIComponent('sess-1:msg-2')}`, {
    method: 'POST', headers: jsonHeaders, body: JSON.stringify({ status: 'complete' }),
  })
  assert.equal(finRes.status, 200)
  const finData = await finRes.json()
  assert.equal(finData.entry.status, 'complete')
  assert.equal(finData.entry.partCount, 2)

  // List & Stats
  const stats = await (await fetch(`${baseUrl}${TTS_ARCHIVE_STATS_ROUTE}`)).json()
  assert.equal(stats.count, 2)
  assert.equal(stats.directory, dir.path)
  assert.equal(stats.maxEntries, ARCHIVE_MAX_ENTRIES)
  assert.equal(stats.maxBytes, ARCHIVE_MAX_BYTES)

  const listPage = await (await fetch(`${baseUrl}${TTS_ARCHIVE_LIST_ROUTE}?limit=1&offset=0`)).json()
  assert.equal(listPage.total, 2)
  assert.equal(listPage.entries.length, 1)

  // Delete single & clear all
  assert.equal((await fetch(`${baseUrl}${TTS_ARCHIVE_ENTRY_ROUTE}?id=${encodeURIComponent('sess-1:msg-1')}`, {
    method: 'DELETE', headers: { [TTS_DESKTOP_WRITE_HEADER]: '1' },
  })).status, 200)
  assert.equal((await (await fetch(`${baseUrl}${TTS_ARCHIVE_STATS_ROUTE}`)).json()).count, 1)

  assert.equal((await fetch(`${baseUrl}${TTS_ARCHIVE_ALL_ROUTE}`, {
    method: 'DELETE', headers: { [TTS_DESKTOP_WRITE_HEADER]: '1' },
  })).status, 200)
  assert.equal((await (await fetch(`${baseUrl}${TTS_ARCHIVE_STATS_ROUTE}`)).json()).count, 0)
})

test('End-to-end savingReplay: off re-synthesizes and overwrites; on hits archive with zero TTS calls; partial misses; regenerate refreshes', async t => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'dsh-saving-replay-e2e-'))
  const store = new ArchiveDiskStore({ root: dir.path, freeDiskBytes: async () => 10_000_000_000 })
  const baseUrl = await serveRoutes(t, {}, ctx => registerArchiveRoutes(ctx, store))

  const playEvents = []
  const audioInstances = installFakeAudio(t, playEvents)
  let ttsCalls = 0
  let failSynthesis = false
  withBaseUrl(t, baseUrl, async (url) => {
    const pathname = new URL(url).pathname
    if (pathname === TTS_ROUTE) {
      ttsCalls += 1
      if (failSynthesis) return new Response('Unavailable', { status: 503 })
      return new Response(sampleWav(ttsCalls * 10, 240), { status: 200, headers: { 'content-type': 'audio/wav' } })
    }
    return undefined
  })

  const history = new AudioHistory({ disableMigration: true })
  await history.ensureLoaded()
  const playback = new PlaybackController(history)
  const stubController = {
    configure() {},
    activateSession() {},
    cancelSession() {},
    unlockAudio() {},
    playCompleted() {},
    stop() { return false },
  }
  playback.activateSession('s1')

  // 1) savingReplay OFF: 1st play synthesizes (1 TTS call), writes 1 complete record
  const offSettings = resolveTtsSettings({ provider: 'xiaomi', model: 'mimo-v2.5-tts-voicedesign', localSpeechMode: 'disabled', savingReplay: false })
  playCompletedReply({
    sessionId: 's1', messageId: 'm1', text: '第一段测试回复。', turn: 1,
    settings: offSettings, apiKeySupported: true, playback, live: stubController, local: stubController,
  }, false)
  await waitFor(async () => (await store.list()).total === 1 && playback.getSnapshot().status === 'playing')
  assert.equal(ttsCalls, 1)
  audioInstances.at(-1).emit('ended')

  // 2) savingReplay OFF: 2nd play STILL calls TTS and overwrites same record (total stays 1)
  playCompletedReply({
    sessionId: 's1', messageId: 'm1', text: '第一段测试回复。', turn: 1,
    settings: offSettings, apiKeySupported: true, playback, live: stubController, local: stubController,
  }, false)
  await waitFor(() => ttsCalls === 2 && playback.getSnapshot().status === 'playing')
  // Playback can start before the replacement is written. Time the read of a complete archive.
  assert.equal((await history.lookupReply('s1', 'm1'))?.entry.status, 'complete')
  assert.equal((await store.list()).total, 1)
  audioInstances.at(-1).emit('ended')

  // 3) savingReplay ON (even after changing voice/rate/readScope!): 0 TTS calls, < 200ms start, count unchanged
  const onSettings = resolveTtsSettings({
    provider: 'doubao', doubaoVoice: 'zh_male_other', voiceRate: 1.5, readScope: 'full',
    localSpeechMode: 'disabled', savingReplay: true,
  })
  const hitStart = performance.now()
  playCompletedReply({
    sessionId: 's1', messageId: 'm1', text: '第一段测试回复。', turn: 1,
    settings: onSettings, apiKeySupported: true, playback, live: stubController, local: stubController,
  }, false)
  await waitFor(() => playback.getSnapshot().status === 'playing')
  const hitElapsed = performance.now() - hitStart
  assert.equal(ttsCalls, 2, 'archive hit must not issue a TTS request')
  assert.equal(playback.getSnapshot().source, 'complete')
  assert.equal(playback.getSnapshot().fromArchive, true)
  assert.match(audioInstances.at(-1).src, /\/plugins\/xiaomi-mimo-tts\/archive\/audio\?id=s1%3Am1/)
  assert.ok(hitElapsed < 200, `expected archive hit playback < 200ms, got ${hitElapsed.toFixed(1)}ms`)
  assert.equal((await store.list()).total, 1)

  // Pause & resume archived playback via handleReadAloudClick works cleanly even if text > maxTextLength
  handleReadAloudClick({
    sessionId: 's1', messageId: 'm1', text: '很'.repeat(20000), turn: 1,
    settings: { ...onSettings, maxTextLength: 100 }, apiKeySupported: true, playback, live: stubController, local: stubController,
  }, playback.getSnapshot())
  assert.equal(playback.getSnapshot().status, 'paused')
  assert.equal(playback.getSnapshot().fromArchive, true)

  // 4) Shift-click on paused archived audio starts fresh instead of resuming or deleting it.
  const regenSettings = resolveTtsSettings({ provider: 'xiaomi', model: 'mimo-v2.5-tts-voicedesign', localSpeechMode: 'disabled', savingReplay: true })
  const regenerate = {
    sessionId: 's1', messageId: 'm1', text: '重新生成的回复', turn: 1, bypassArchive: true,
    settings: regenSettings, apiKeySupported: true, playback, live: stubController, local: stubController,
  }
  const remove = t.mock.method(history, 'remove')
  handleReadAloudClick(regenerate, playback.getSnapshot())
  await waitFor(() => ttsCalls === 3 && playback.getSnapshot().status === 'playing')
  assert.equal(playback.getSnapshot().fromArchive, undefined)
  assert.equal((await history.lookupReply('s1', 'm1')).entry.text, regenerate.text)
  assert.equal(remove.mock.callCount(), 0)
  assert.equal((await store.list()).total, 1)
  audioInstances.at(-1).emit('ended')

  // 5) Partial record is NOT hit even when savingReplay is ON; re-synthesizes and overwrites to complete
  await store.upsertEntry({ id: 's1:m-partial', replyId: 's1:m-partial', source: 'conversation', text: '残缺回复', format: 'wav' })
  await store.putAudio('s1:m-partial', 'wav', sampleWav(5, 120), { status: 'partial' })
  assert.equal((await store.getEntry('s1:m-partial'))?.status, 'partial')

  playCompletedReply({
    sessionId: 's1', messageId: 'm-partial', text: '残缺回复', turn: 2,
    settings: regenSettings, apiKeySupported: true, playback, live: stubController, local: stubController,
  }, false)
  await waitFor(() => ttsCalls === 4 && playback.getSnapshot().status === 'playing')
  assert.equal((await history.lookupReply('s1', 'm-partial'))?.entry.status, 'complete')
  assert.equal((await store.list()).total, 2)

  // Shift-click can also bypass the archive from idle, even before replaying that reply.
  playback.interrupt()
  const lookup = t.mock.method(history, 'lookupReply')
  failSynthesis = true
  const beforeFailure = ttsCalls
  handleReadAloudClick(regenerate, playback.getSnapshot())
  await waitFor(() => playback.getSnapshot().status === 'error')
  assert.equal(ttsCalls - beforeFailure, 2, '503 retries once before surfacing the failure')
  assert.equal(lookup.mock.callCount(), 0)
  assert.equal(remove.mock.callCount(), 0)
  assert.equal((await store.lookupCompleteReply('s1:m1'))?.text, regenerate.text)
  playback.interrupt()
  handleReadAloudClick({ ...regenerate, bypassArchive: false }, playback.getSnapshot())
  await waitFor(() => playback.getSnapshot().status === 'playing')
  assert.equal(playback.getSnapshot().fromArchive, true)
  assert.equal(ttsCalls - beforeFailure, 2, 'replaying the previous recording makes no further requests')

  playback.dispose()
  await history.dispose()
})

test('Segmented and streaming playback each produce 1 merged archive record on completion and partial on interruption', async t => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'dsh-merge-paths-'))
  const store = new ArchiveDiskStore({ root: dir.path, freeDiskBytes: async () => 10_000_000_000 })
  const baseUrl = await serveRoutes(t, {}, ctx => registerArchiveRoutes(ctx, store))

  const audioInstances = installFakeAudio(t)
  installFakeAudioContext(t)
  let segmentCount = 0
  let streamCount = 0
  const pcmChunk = Buffer.from(new Int16Array(240).fill(7).buffer)
  withBaseUrl(t, baseUrl, async (url) => {
    const pathname = new URL(url).pathname
    if (pathname === TTS_ROUTE) {
      segmentCount += 1
      return new Response(sampleWav(segmentCount, 240), { status: 200, headers: { 'content-type': 'audio/wav' } })
    }
    if (pathname === TTS_STREAM_ROUTE) {
      streamCount += 1
      return new Response(pcmChunk, { status: 200, headers: { 'content-type': 'application/octet-stream' } })
    }
    return undefined
  })

  const history = new AudioHistory({ disableMigration: true })
  await history.ensureLoaded()

  // Wait for the client to acknowledge each write before inspecting the files on disk.
  async function savedEntry(id, status) {
    await waitFor(() => history.getSnapshot().entries.some(entry => entry.id === id && entry.status === status))
    const entry = await store.getEntry(id)
    assert.equal(entry?.status, status)
    return entry
  }

  // A) Segmented playback (2 segments) -> 1 stitched complete record
  const playback = new PlaybackController(history)
  playback.configure(resolveTtsSettings({ provider: 'xiaomi', model: 'mimo-v2.5-tts-voicedesign', maxTextLength: 10 }))
  playback.activateSession('s-seg')
  const segPromise = playback.segmented('s-seg', 'm-seg', '第一段测试内容。第二段测试内容。', false)
  await waitFor(() => audioInstances.length === 1)
  audioInstances[0].emit('ended')
  await waitFor(() => audioInstances.length === 2)
  audioInstances[1].emit('ended')
  await segPromise
  const segEntry = await savedEntry('s-seg:m-seg', 'complete')
  assert.equal(segEntry.partCount, 2)
  assert.equal((await store.list()).total, 1)

  // B) Streaming playback (multi-sentence LiveSpeechController.playCompleted) -> 1 merged complete record
  const live = new LiveSpeechController(history)
  live.configure(resolveTtsSettings({ provider: 'xiaomi', model: 'mimo-v2.5-tts', maxTextLength: 10 }))
  live.activateSession('s-live')
  live.playCompleted('s-live', 'm-live', '第一句流式测试。第二句流式测试。第三句流式测试。')
  const liveEntry = await savedEntry('s-live:m-live', 'complete')
  assert.ok(streamCount >= 2, `expected multi-sentence stream requests, got ${streamCount}`)
  assert.equal(liveEntry.replyId, makeReplyArchiveId('s-live', 'm-live'))
  assert.equal(liveEntry.bytes, 44 + streamCount * pcmChunk.length)
  assert.equal((await store.list()).total, 2)

  // C) Interrupted streaming playback -> 1 partial record (playable, not hittable)
  const gate = Promise.withResolvers()
  let interruptCalls = 0
  withBaseUrl(t, baseUrl, async (url, init) => {
    const pathname = new URL(url).pathname
    if (pathname === TTS_STREAM_ROUTE) {
      interruptCalls += 1
      if (interruptCalls === 1) return new Response(pcmChunk, { status: 200, headers: { 'content-type': 'application/octet-stream' } })
      return new Promise((_, reject) => {
        gate.resolve()
        init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
      })
    }
    return undefined
  })
  live.playCompleted('s-live', 'm-interrupted', '第一句已完成。第二句会被中途打断。')
  await gate.promise
  live.stop('s-live')
  const partialEntry = await savedEntry('s-live:m-interrupted', 'partial')
  assert.ok(partialEntry.bytes > 44, 'interrupted stream should preserve partial playable WAV')
  assert.equal(await store.lookupCompleteReply('s-live:m-interrupted'), null)

  // D) PcmRecording overflow marks skipped + partial
  const overflowRec = new PcmRecording(100)
  overflowRec.appendBytes(new Uint8Array(120))
  assert.equal(overflowRec.isOverflow(), true)
  assert.equal(overflowRec.toWav(), null)
  overflowRec.save(history, { id: 's-live:m-overflow', replyId: 's-live:m-overflow', text: '超限', source: 'conversation', sessionId: 's-live', messageId: 'm-overflow' })
  await savedEntry('s-live:m-overflow', 'partial')
  assert.equal(history.getSnapshot().skipped, true)

  // E) Live streaming via observe() + finish() merges into 1 complete record keyed by sessionId:messageId
  let liveObserveCalls = 0
  withBaseUrl(t, baseUrl, async (url) => {
    const pathname = new URL(url).pathname
    if (pathname === TTS_STREAM_ROUTE) {
      liveObserveCalls += 1
      return new Response(pcmChunk, { status: 200, headers: { 'content-type': 'application/octet-stream' } })
    }
    return undefined
  })
  live.observe('s-live', 1, 0, '你好世界。')
  live.observe('s-live', 1, 0, '你好世界。第二句话也来了。')
  live.finish('s-live', { messageId: 'm-live-obs', turn: 1, step: 0, text: '你好世界。第二句话也来了。', interrupted: false })
  const observedEntry = await savedEntry('s-live:m-live-obs', 'complete')
  assert.ok(liveObserveCalls >= 1)
  assert.equal(observedEntry.replyId, 's-live:m-live-obs')

  // F) Segmented pause & resume still merges into 1 complete record; interrupted segmented finalizes as partial
  withBaseUrl(t, baseUrl, async (url) => {
    if (new URL(url).pathname === TTS_ROUTE) {
      return new Response(sampleWav(33, 240), { status: 200, headers: { 'content-type': 'audio/wav' } })
    }
    return undefined
  })
  const segPauseCountBefore = audioInstances.length
  const segPausePromise = playback.segmented('s-seg', 'm-seg-pause', '暂停前第一段。恢复后第二段。', false)
  await waitFor(() => audioInstances.length === segPauseCountBefore + 1)
  audioInstances[segPauseCountBefore].emit('ended')
  await waitFor(() => audioInstances.length === segPauseCountBefore + 2)
  playback.pauseSegmented('s-seg', 'm-seg-pause')
  await segPausePromise
  // Still recording while paused, not yet partial
  await waitFor(async () => (await store.getEntry('s-seg:m-seg-pause'))?.status === 'recording')
  const resumePromise = playback.segmented('s-seg', 'm-seg-pause', '暂停前第一段。恢复后第二段。', false)
  await waitFor(() => audioInstances.length === segPauseCountBefore + 3)
  audioInstances[segPauseCountBefore + 2].emit('ended')
  await resumePromise
  const resumedEntry = await savedEntry('s-seg:m-seg-pause', 'complete')
  assert.equal(resumedEntry.partCount, 2)

  playback.dispose()
  await live.dispose()
  await history.dispose()
})

test('archive and recent views share loads and refresh host-only recordings on return', async t => {
  const page = Object.assign(new EventTarget(), { hidden: false })
  const records = []
  const list = t.mock.fn(async () => records.slice())
  const history = new AudioHistory({ remote: { list, async remove() { throw new Error('offline') } }, disableMigration: true })
  t.after(() => history.dispose())
  const closeRecent = history.watchView(page)
  const closeGroup = history.watchView(page)
  await tick()
  assert.equal(list.mock.callCount(), 1)
  assert.deepEqual(history.getSnapshot().entries, [])

  records.push({ id: 's:m', source: 'conversation', status: 'complete', text: '原生朗读', format: 'wav', bytes: 100, updatedAt: 1 })
  page.hidden = true
  page.dispatchEvent(new Event('visibilitychange'))
  await tick()
  assert.equal(list.mock.callCount(), 1)
  page.hidden = false
  page.dispatchEvent(new Event('visibilitychange'))
  await tick()
  assert.equal(list.mock.callCount(), 2)
  assert.equal(history.getSnapshot().entries[0].text, '原生朗读')
  await assert.rejects(history.remove('s:m'), /offline/u)
  closeGroup()
  closeRecent()

  records[0] = { ...records[0], bytes: 120, updatedAt: 2 }
  page.dispatchEvent(new Event('visibilitychange'))
  await tick()
  assert.equal(list.mock.callCount(), 2)
  const closeArchive = history.watchView(page)
  await tick()
  assert.equal(list.mock.callCount(), 3)
  assert.equal(history.getSnapshot().totalBytes, 120)
  assert.match(history.getSnapshot().entries[0].audioUrl, /[?&]v=2$/u)
  closeArchive()
})

test('a completed migration never touches the legacy database, including manual retries', async () => {
  let reads = 0
  const history = new AudioHistory({
    remote: { list: async () => [] },
    migrationDriver: { readAll: async () => { reads += 1; return [] } },
    migrationFlagStorage: { getItem: key => key === ARCHIVE_MIGRATED_STORAGE_KEY ? '1' : null },
  })
  try {
    await history.ensureLoaded()
    history.startMigration()
    await history.waitForMigration()
    assert.equal(history.getSnapshot().status, 'ready')
    assert.equal(reads, 0)
  } finally {
    await history.dispose()
  }
})

test('deferred Doubao voice names resolve before storing single clips and multipart archive metadata', async () => {
  const { buildArchiveMetadata } = await import('../src/client/history/archive-metadata.ts')
  const metadata = buildArchiveMetadata({ provider: 'doubao', model: 'seed-tts-2.0', voice: 'zh_female_vv_uranus_bigtts' }, 1.2)
  const local = new AudioHistory({ load: async () => [], replace: async () => {}, close() {} })
  const writes = []
  const remote = new AudioHistory({
    remote: {
      list: async () => [],
      upsertEntry: async record => { writes.push(record); return { ...record, bytes: 0 } },
    },
    disableMigration: true,
  })
  try {
    const clip = { source: 'preview', text: '试音', ...metadata }
    await local.add({ ...clip, blob: new Blob([sampleWav(2, 60)]), format: 'wav' })
    await remote.beginMultipart(clip)
    const label = '豆包 · Vivi 2.0 · 1.2×'
    assert.equal(local.getSnapshot().entries[0]?.configLabel, label)
    assert.equal(writes[0]?.configLabel, label)
  } finally {
    await local.dispose()
    await remote.dispose()
  }
})

test('Background IndexedDB migration moves 100 legacy records to host archive and removes them from IndexedDB', async t => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'dsh-archive-migrate-'))
  const store = new ArchiveDiskStore({ root: dir.path, freeDiskBytes: async () => 10_000_000_000 })
  const baseUrl = await serveRoutes(t, {}, ctx => registerArchiveRoutes(ctx, store))
  withBaseUrl(t, baseUrl)

  const legacyRows = new Map()
  const wavBlob = new Blob([sampleWav(9, 120)], { type: 'audio/wav' })
  for (let index = 0; index < 100; index += 1) {
    const id = `legacy-${index}`
    legacyRows.set(id, {
      id,
      createdAt: 1_700_000_000_000 + index * 1000,
      text: `旧历史音频 ${index}`,
      source: index % 3 === 0 ? 'conversation' : index % 3 === 1 ? 'preview' : 'service',
      format: 'wav',
      ...(index % 3 === 0 ? { sessionId: 'legacy-s', messageId: `m-${index}` } : {}),
      voiceRateApplied: false,
      blob: wavBlob,
    })
  }
  const flags = new Map()
  const history = new AudioHistory({
    migrationDriver: {
      readAll: async () => [...legacyRows.values()],
      remove: async id => { legacyRows.delete(id) },
    },
    migrationFlagStorage: {
      getItem: key => flags.get(key) ?? null,
      setItem: (key, value) => { flags.set(key, value) },
    },
  })

  await history.ensureLoaded()
  await history.waitForMigration()

  assert.equal(legacyRows.size, 0, 'all 100 legacy records must be removed from IndexedDB')
  assert.equal(flags.get(ARCHIVE_MIGRATED_STORAGE_KEY), '1')
  assert.equal((await store.list()).total, 100)
  assert.equal(history.getSnapshot().entries.length, 100)
  assert.equal(history.getSnapshot().status, 'ready')

  // Legacy conversation clips are per-sentence/per-segment, so they must stay replay-only
  const migratedConversation = await store.getEntry('legacy-0')
  assert.equal(migratedConversation?.sessionId, 'legacy-s')
  assert.equal(migratedConversation?.messageId, 'm-0')
  assert.equal(migratedConversation?.replyId, undefined)
  assert.equal(await store.lookupCompleteReply('legacy-s:m-0'), null, 'migrated clips must not hit saving replay')

  // Verify HistoryReplay uses entry.audioUrl directly (no createObjectURL needed) and supports seek()
  const audioInstances = installFakeAudio(t)
  const replay = new HistoryReplay(history, () => true)
  replay.activate()
  const firstEntry = history.getSnapshot().entries[0]
  assert.ok(firstEntry.audioUrl)
  await replay.play(firstEntry)
  assert.equal(audioInstances[0].src, firstEntry.audioUrl)
  assert.equal(replay.getSnapshot().status, 'playing')
  audioInstances[0].duration = 12
  audioInstances[0].emit('loadedmetadata')
  replay.seek(5.5)
  assert.equal(audioInstances[0].currentTime, 5.5)
  assert.equal(replay.getSnapshot().currentTime, 5.5)
  replay.dispose()
  await history.dispose()
})

test('recent replay resumes a paused clip and switches sources without applying studio speed twice', async t => {
  const { isReplayPlaying } = await import('../src/client/history/history-replay.ts')
  const instances = installFakeAudio(t)
  const replay = new HistoryReplay(null, () => true)
  replay.activate()
  t.after(() => replay.dispose())
  replay.configure(0.6, 1.25, () => true)
  const archive = { id: 'history:same', audioUrl: '/archive.wav' }
  const studio = { id: 'studio:same', audioUrl: '/studio.wav', voiceRateApplied: true }
  await replay.toggle(archive)
  assert.equal(instances[0].playbackRate, 1.25)
  assert.equal(isReplayPlaying(replay.getSnapshot(), archive.id), true)
  await replay.toggle(archive)
  assert.equal(replay.getSnapshot().status, 'paused')
  assert.equal(isReplayPlaying(replay.getSnapshot(), archive.id), false)
  await replay.toggle(archive)
  assert.equal(instances.length, 1)
  assert.equal(instances[0].paused, false)
  await replay.toggle(studio)
  assert.equal(instances[0].paused, true)
  assert.equal(instances[1].src, studio.audioUrl)
  assert.equal(instances[1].playbackRate, 1)
  assert.equal(instances[1].volume, 0.6)
  replay.deactivate()
  assert.equal(instances[1].paused, true)
  assert.equal(replay.getSnapshot().status, 'idle')
})

test('waveform seeks during playback and resumes paused or ended audio at the selected position', async t => {
  const events = []
  const instances = installFakeAudio(t, events)
  let claims = 0
  const replay = new HistoryReplay(null, () => { claims += 1 })
  t.after(() => replay.dispose())
  const entry = { id: 'history:one', audioUrl: '/one.wav' }
  await replay.playAt(entry, 0.5)
  const audio = instances[0]
  assert.equal(audio.currentTime, 0.75)
  await replay.playAt(entry, 0.25)
  assert.equal(audio.currentTime, 0.375)
  assert.equal(replay.getSnapshot().currentTime, 0.375)
  assert.equal(events.length, 1)
  assert.equal(claims, 1)
  replay.pause()
  await replay.playAt(entry, 0)
  assert.equal(audio.paused, false)
  assert.equal(audio.currentTime, 0)
  audio.emit('ended')
  await replay.playAt(entry, 0.75)
  assert.equal(audio.currentTime, 1.125)
  assert.equal(replay.getSnapshot().status, 'playing')
  assert.equal(instances.length, 1)
})

test('waveform waits for duration, keeps the last click and drops pending seeks when switching recordings', async t => {
  const instances = installFakeAudio(t)
  globalThis.Audio = class extends globalThis.Audio {
    duration = NaN
  }
  const replay = new HistoryReplay(null, () => true)
  t.after(() => replay.dispose())
  const entry = { id: 'history:one', audioUrl: '/one.wav' }
  const starting = replay.playAt(entry, 0.2)
  await replay.playAt(entry, 0.6)
  await starting
  instances[0].duration = 10
  instances[0].emit('loadedmetadata')
  assert.equal(instances[0].currentTime, 6)
  instances[0].currentTime = 7
  instances[0].emit('timeupdate')
  assert.equal(replay.getSnapshot().currentTime, 7)
  await replay.playAt({ id: 'studio:two', audioUrl: '/two.wav', durationMs: 8000 }, 0.25)
  assert.equal(replay.getSnapshot().currentTime, 2)
  await replay.toggle(entry)
  instances[1].duration = 8
  instances[1].emit('loadedmetadata')
  instances[2].duration = 10
  instances[2].emit('durationchange')
  assert.equal(instances[2].currentTime, 0)
  assert.equal(replay.getSnapshot().currentTime, 0)
})

test('Background IndexedDB migration retains failed entries for retry on next startup without marking completed', async t => {
  const { runLegacyArchiveMigration } = await import('../src/client/history/archive-migration.ts')
  const wavBlob = new Blob([sampleWav(2, 60)], { type: 'audio/wav' })
  const rows = new Map([
    ['ok-1', { id: 'ok-1', createdAt: 1000, text: 'one', source: 'preview', format: 'wav', blob: wavBlob }],
    ['fail-2', { id: 'fail-2', createdAt: 2000, text: 'two', source: 'preview', format: 'wav', blob: wavBlob }],
  ])
  const flags = new Map()
  const outcome = await runLegacyArchiveMigration({
    driver: { readAll: async () => [...rows.values()], remove: async id => { rows.delete(id) } },
    flagStorage: { getItem: key => flags.get(key) ?? null, setItem: (key, val) => { flags.set(key, val) } },
    upload: async record => record.id === 'ok-1' ? 'migrated' : 'retry',
  })
  assert.equal(outcome.migrated, 1)
  assert.equal(outcome.failed, 1)
  assert.equal(outcome.completed, false)
  assert.equal(flags.has(ARCHIVE_MIGRATED_STORAGE_KEY), false)
  assert.deepEqual([...rows.keys()], ['fail-2'])
})

test('AudioHistory falls back cleanly to local storage when host archive routes return 404', async t => {
  const originalDoc = globalThis.document
  globalThis.document = { baseURI: 'http://127.0.0.1/' }
  t.after(() => {
    if (originalDoc !== undefined) globalThis.document = originalDoc
    else delete globalThis.document
  })
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('Not Found', { status: 404 }))

  const fallbackStore = []
  const history = new AudioHistory({
    fallbackStorage: {
      load: async () => [...fallbackStore],
      replace: async (entries, clear) => {
        fallbackStore.length = 0
        if (!clear) fallbackStore.push(...entries)
        return [...fallbackStore]
      },
      close() {},
    },
    disableMigration: true,
  })
  await history.ensureLoaded()
  assert.equal(history.getSnapshot().status, 'fallback')
  const closeView = history.watchView(new EventTarget())
  await tick()
  assert.equal(fetch.mock.callCount(), 1)
  closeView()
  await history.add({ text: '回退测试', source: 'preview', format: 'wav', blob: new Blob([sampleWav(1, 60)], { type: 'audio/wav' }) })
  assert.equal(history.getSnapshot().entries.length, 1)
  assert.equal(fallbackStore.length, 1)
  await history.dispose()
})
