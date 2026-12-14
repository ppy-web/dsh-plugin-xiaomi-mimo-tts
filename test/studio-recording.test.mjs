import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempDisposable, readdir, readFile, utimes, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serveRoutes } from './support/host-fixtures.mjs'

const { StudioDiskStore } = await import('../src/host/studio-store.ts')
const { resolveTtsSettings } = await import('../src/shared.ts')

test('Studio cannot steal an old lock from a live owner or write through a lost lock', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'tts-studio-lock-'))
  const first = new StudioDiskStore(dir.path)
  const second = new StudioDiskStore(dir.path)
  await using lease = { [Symbol.asyncDispose]: await first.open() }
  const lock = join(dir.path, 'manifest.lock')
  const past = new Date(Date.now() - 60000)
  await utimes(lock, past, past)
  await assert.rejects(second.open(), { code: 'studio-store-busy' })
  const state = await first.load()
  await first.saveManifest(state)
  const original = await readFile(first.manifestPath, 'utf8')
  await writeFile(lock, 'replacement')
  await assert.rejects(first.saveManifest({ ...state, scripts: [] }), { code: 'studio-store-busy' })
  await assert.rejects(first.writeLineCache('task', 0, 'key', Buffer.alloc(8)), { code: 'studio-store-busy' })
  assert.equal(await readFile(first.manifestPath, 'utf8'), original)
  await lease[Symbol.asyncDispose]()
  assert.equal(await readFile(lock, 'utf8'), 'replacement')
  await utimes(lock, past, past)
  await using recovered = { [Symbol.asyncDispose]: await second.open() }
  await second.load()
})

test('Studio renders cached lines in a worker, preserving PCM and timestamps and removing failed output', { timeout: 12000 }, async () => {
  const { encodeWavMono16, stitchWavSegments } = await import('../src/host/wav-stitcher.ts')
  const { writeSpeechArtifact } = await import('../src/host/speech-files.ts')
  await using temp = await mkdtempDisposable(join(tmpdir(), 'studio-render-'))
  const store = new StudioDiskStore(temp.path, 1000000)
  const release = await store.open()
  try {
    const lines = Array.from({ length: 12 }, (_, index) => ({
      sampleRate: index % 2 ? 24000 : 16000, speed: index % 2 ? 0.95 : 1, pauseAfterMs: index * 10, key: 'key' + index,
    }))
    const segments = lines.map((line, index) => ({ ...line, wav: encodeWavMono16(new Int16Array(3000).fill(index * 40), line.sampleRate) }))
    const expected = stitchWavSegments(segments)
    for (const [i, segment] of segments.entries()) await store.writeLineCache('mix', i, segment.key, segment.wav)
    const signal = new AbortController().signal
    const result = await store.writeTaskOutput('mix', lines, signal)
    assert.deepEqual(result.timeline, expected.timeline)
    assert.equal(result.size, expected.wav.length)
    assert.equal(result.durationMs, expected.durationMs)
    const path = store.outputPath('mix')
    assert.deepEqual(await readFile(path), expected.wav)
    const artifact = await writeSpeechArtifact({ source: path, format: 'wav', contentType: 'audio/wav' }, join(temp.path, 'exports'))
    assert.equal(artifact.size, result.size)
    assert.deepEqual(await readFile(artifact.path), expected.wav)
    await artifact.remove()
    await assert.rejects(store.writeTaskOutput('mix', lines.map(line => ({ ...line, pauseAfterMs: 5000 })), signal), { code: 'studio-storage-limit-exceeded' })
    const stop = new AbortController()
    const pending = store.writeTaskOutput('mix', lines, stop.signal)
    setTimeout(() => stop.abort(), 8)
    await assert.rejects(pending, { name: 'AbortError' })
    assert.deepEqual(await readdir(store.outputsRoot), ['mix.wav'])
    assert.deepEqual(await readFile(path), expected.wav)
  } finally { await release() }
})

test('Studio pauses safely, reuses completed lines, and re-records only a retried line', { timeout: 12000 }, async () => {
  const { HostSpeechStudioService } = await import('../src/host/studio-service.ts')
  const { encodeWavMono16 } = await import('../src/host/wav-stitcher.ts')
  await using temp = await mkdtempDisposable(join(tmpdir(), 'studio-resume-'))
  const store = new StudioDiskStore(temp.path)
  const wav = encodeWavMono16(new Int16Array(2400), 24000)
  const requests = []
  let hold = true
  const speech = { async synthesize({ text, signal, bypassCache }) {
    requests.push(text)
    assert.equal(bypassCache, true)
    if (hold && text === 'third') {
      await once(signal, 'abort')
      signal.throwIfAborted()
    }
    return { data: wav }
  } }
  const studio = new HostSpeechStudioService(speech, () => resolveTtsSettings({}), store)
  const wait = async predicate => {
    for (let i = 0; i < 350; i++) {
      const task = (await studio.snapshot()).tasks[0]
      if (predicate(task)) return task
      await new Promise(resolve => setTimeout(resolve, 15))
    }
    throw new Error('Studio task did not reach expected state')
  }
  try {
    const lines = ['first', 'second', 'third'].map(text => ({ text, roleId: 'builtin-moli', pauseAfterMs: 50 }))
    const task = await studio.startTask({ lines })
    await wait(item => item.completedLines === 2 && requests.length === 3)
    assert.equal((await studio.pauseTask(task.id)).status, 'paused')
    await studio.resumeTask(task.id)
    await wait(item => item.status === 'running' && requests.length === 4)
    await studio.pauseTask(task.id)
    hold = false
    await studio.retryTaskLine(task.id, 1)
    const done = await wait(item => item.status === 'completed' || item.status === 'failed')
    assert.equal(done.status, 'completed', done.errorCode)
    assert.equal(done.durationMs, 450)
    assert.deepEqual(requests.sort(), ['first', 'second', 'second', 'third', 'third', 'third'])
    assert.equal((await studio.getTaskAudioFile(task.id)).size, done.audioSize)
    await studio.deleteTask(task.id)
    assert.equal(await store.measureStorageBytes(), 0)
  } finally { await studio.dispose() }
})

test('Studio progress coalesces state for two windows without sending scripts or line text', { timeout: 10000 }, async t => {
  const { HostSpeechStudioService } = await import('../src/host/studio-service.ts')
  const { registerStudioRoutes } = await import('../src/host/studio-routes.ts')
  const { mergeStudioProgress } = await import('../src/client/studio/studio-progress.ts')
  const { TTS_STUDIO_EVENTS_ROUTE } = await import('../src/constants.ts')
  const temp = await mkdtempDisposable(join(tmpdir(), 'studio-events-'))
  const studio = new HostSpeechStudioService({}, () => resolveTtsSettings({}), new StudioDiskStore(temp.path))
  const origin = await serveRoutes(t, undefined, ctx => registerStudioRoutes({ ...ctx, speechStudio: studio }))
  t.after(async () => { await studio.dispose(); await temp.remove() })
  const settings = { autoStart: false, lines: [{ roleId: 'builtin-moli', text: 'private line' }] }
  const task = await studio.startTask(settings)
  const initial = await studio.snapshot()
  const event = t.mock.method(studio, 'eventSnapshot')
  const open = async () => {
    const url = origin + TTS_STUDIO_EVENTS_ROUTE + '?progress=1&revision=' + initial.revision + '&instance=' + initial.instanceId
    const stream = await fetch(url, { headers: { origin }, signal: AbortSignal.timeout(6000) })
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    return async () => {
      while (!buffer.includes('\n\n')) {
        const chunk = await reader.read()
        assert.equal(chunk.done, false)
        buffer += chunk.value
      }
      const end = buffer.indexOf('\n\n')
      const value = JSON.parse(buffer.slice(6, end))
      buffer = buffer.slice(end + 2)
      return value
    }
  }
  const windows = await Promise.all([open(), open()])
  for (const next of windows) assert.equal((await next()).progress, null)
  await studio.cancelTask(task.id)
  for (const next of windows) {
    const update = await next()
    assert.equal(update.progress.status, 'canceled')
    assert.equal(JSON.stringify(update).includes('private line'), false)
    assert.equal(update.scripts, undefined)
    const view = mergeStudioProgress(initial, update)
    assert.equal(view.scripts, initial.scripts)
    assert.deepEqual(view, await studio.snapshot())
    assert.equal(mergeStudioProgress(view, update), view)
    assert.throws(() => mergeStudioProgress(view, { ...update, instanceId: 'different' }), /refresh-required/)
  }
  assert.equal(event.mock.callCount(), 2)
  await studio.startTask(settings)
  const snapshot = await windows[0]()
  assert.equal(snapshot.tasks.length, 2)
  assert.deepEqual(snapshot, await studio.snapshot())
})
