import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'tsdown'

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)))

let tempDir = ''
let PcmAudioQueue
let LiveSpeechController

function pcmBytesBase64(sampleCount = 480) {
  return Buffer.alloc(sampleCount * 2).toString('base64')
}

function installAudioMocks(createContext) {
  const previousAudioContext = globalThis.AudioContext
  const previousAtob = globalThis.atob
  const contexts = []
  globalThis.AudioContext = class MockAudioContext {
    constructor(options = {}) {
      const impl = createContext(contexts.length, options, this)
      Object.defineProperties(this, Object.getOwnPropertyDescriptors(impl))
      contexts.push(this)
    }
  }
  globalThis.atob = (value) => Buffer.from(value, 'base64').toString('binary')
  return {
    contexts,
    restore() {
      globalThis.AudioContext = previousAudioContext
      globalThis.atob = previousAtob
    },
  }
}

function makeFakeContext(behaviors = {}) {
  let state = behaviors.initialState ?? 'suspended'
  let currentTime = 0
  const stateListeners = new Set()
  const activeSources = []
  const setState = (next) => {
    state = next
    for (const listener of stateListeners) listener()
  }
  return {
    get state() {
      return state
    },
    set state(next) {
      setState(next)
    },
    get currentTime() {
      return currentTime
    },
    set currentTime(next) {
      currentTime = next
    },
    sampleRate: 24000,
    destination: {},
    resumeCalls: 0,
    suspendCalls: 0,
    closeCalls: 0,
    activeSources,
    createGain() {
      return {
        gain: {
          value: 1,
          cancelScheduledValues() {},
          setValueAtTime() {},
          linearRampToValueAtTime() {},
        },
        connect() {},
        disconnect() {},
      }
    },
    createAnalyser() {
      return { fftSize: 256, connect() {}, disconnect() {} }
    },
    createBuffer(_channels, length, sampleRate) {
      return {
        duration: length / sampleRate,
        getChannelData: () => new Float32Array(length),
      }
    },
    createBufferSource() {
      const listeners = new Map()
      const node = {
        buffer: null,
        playbackRate: { value: 1 },
        stopped: false,
        connect() {},
        disconnect() {},
        addEventListener(type, fn) {
          const list = listeners.get(type) ?? []
          list.push(fn)
          listeners.set(type, list)
        },
        start() {
          activeSources.push(node)
          if (behaviors.autoEnd !== false) {
            const timer = setTimeout(() => node.emitEnded(), behaviors.sourceDurationMs ?? 5)
            timer.unref?.()
          }
        },
        stop() {
          node.stopped = true
        },
        emitEnded() {
          for (const fn of listeners.get('ended') ?? []) fn()
        },
      }
      return node
    },
    async resume() {
      this.resumeCalls += 1
      if (behaviors.onResume) {
        await behaviors.onResume(this, setState)
        return
      }
      setState('running')
    },
    async suspend() {
      this.suspendCalls += 1
      if (behaviors.onSuspend) {
        await behaviors.onSuspend(this, setState)
        return
      }
      setState('suspended')
    },
    async close() {
      this.closeCalls += 1
      setState('closed')
    },
  }
}

before(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'xmimo-tts-queue-test-'))
  await build({
    config: false,
    entry: {
      'pcm-audio-queue': path.join(ROOT, 'src/client/playback/pcm-audio-queue.ts'),
      'live-speech-controller': path.join(ROOT, 'src/client/playback/live-speech-controller.ts'),
    },
    outDir: tempDir,
    format: ['esm'],
    platform: 'node',
    fixedExtension: false,
    dts: false,
    clean: true,
    silent: true,
    external: [/@deepseek-ai\//],
  })
  const queueMod = await import(pathToFileURL(path.join(tempDir, 'pcm-audio-queue.js')).href)
  const liveMod = await import(pathToFileURL(path.join(tempDir, 'live-speech-controller.js')).href)
  PcmAudioQueue = queueMod.PcmAudioQueue
  LiveSpeechController = liveMod.LiveSpeechController
})

after(async () => {
  if (tempDir) await fs.rm(tempDir, { recursive: true, force: true })
})

test('manual unlock extends resume timeout so slow AudioContext.resume succeeds', async () => {
  const mocks = installAudioMocks(() => makeFakeContext({
    onResume: async (_ctx, setState) => {
      await new Promise((resolve) => setTimeout(resolve, 65))
      setState('running')
    },
  }))
  let starts = 0
  const queue = new PcmAudioQueue(
    { onBusyChange() {}, onPlaybackStart() { starts += 1 } },
    { autoResumeTimeoutMs: 25, manualResumeTimeoutMs: 150, idleCloseDelayMs: 0 },
  )
  try {
    queue.unlock()
    await queue.enqueue(pcmBytesBase64())
    assert.equal(starts, 1)
    assert.equal(mocks.contexts.length, 1)
    assert.equal(mocks.contexts[0].state, 'running')
  } finally {
    await queue.dispose()
    mocks.restore()
  }
})

test('stalled reused AudioContext is replaced with a fresh context on next playback', async () => {
  const mocks = installAudioMocks((index) => {
    if (index === 0) {
      let attempt = 0
      return makeFakeContext({
        onResume: async (_ctx, setState) => {
          attempt += 1
          if (attempt === 1) {
            setState('running')
            return
          }
          await new Promise(() => {})
        },
      })
    }
    return makeFakeContext()
  })
  let starts = 0
  const queue = new PcmAudioQueue(
    { onBusyChange() {}, onPlaybackStart() { starts += 1 } },
    { autoResumeTimeoutMs: 30, manualResumeTimeoutMs: 30, idleCloseDelayMs: 0 },
  )
  try {
    await queue.enqueue(pcmBytesBase64())
    await new Promise((resolve) => setTimeout(resolve, 20))
    mocks.contexts[0].state = 'suspended'

    await queue.enqueue(pcmBytesBase64())
    assert.equal(mocks.contexts.length, 2)
    assert.equal(mocks.contexts[0].closeCalls, 1)
    assert.equal(mocks.contexts[0].state, 'closed')
    assert.equal(mocks.contexts[1].state, 'running')
    assert.equal(starts, 2)
  } finally {
    await queue.dispose()
    mocks.restore()
  }
})

test('stop() releases a suspended AudioContext so next playback starts cleanly', async () => {
  const mocks = installAudioMocks(() => makeFakeContext({ autoEnd: false }))
  const queue = new PcmAudioQueue(
    { onBusyChange() {}, onPlaybackStart() {} },
    { idleCloseDelayMs: 0 },
  )
  try {
    await queue.enqueue(pcmBytesBase64())
    await queue.pause()
    assert.equal(mocks.contexts[0].state, 'suspended')

    queue.stop()
    assert.equal(mocks.contexts[0].closeCalls, 1)
    assert.equal(mocks.contexts[0].state, 'closed')

    await queue.enqueue(pcmBytesBase64())
    assert.equal(mocks.contexts.length, 2)
    assert.equal(mocks.contexts[1].state, 'running')
  } finally {
    await queue.dispose()
    mocks.restore()
  }
})

test('idle AudioContext closes automatically after idleCloseDelayMs and recreates on demand', async () => {
  const mocks = installAudioMocks(() => makeFakeContext({ sourceDurationMs: 5 }))
  let resolveIdle
  const becameIdle = new Promise((resolve) => { resolveIdle = resolve })
  const queue = new PcmAudioQueue(
    { onBusyChange(busy) { if (!busy) resolveIdle() }, onPlaybackStart() {} },
    { idleCloseDelayMs: 30 },
  )
  try {
    await queue.enqueue(pcmBytesBase64())
    await becameIdle
    for (let i = 0; i < 30 && mocks.contexts[0].closeCalls === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.equal(mocks.contexts.length, 1)
    assert.equal(mocks.contexts[0].closeCalls, 1)
    assert.equal(mocks.contexts[0].state, 'closed')

    await queue.enqueue(pcmBytesBase64())
    assert.equal(mocks.contexts.length, 2)
    assert.equal(mocks.contexts[1].state, 'running')
  } finally {
    await queue.dispose()
    mocks.restore()
  }
})

test('unlock() synchronously initializes and resumes AudioContext', async () => {
  const mocks = installAudioMocks(() => makeFakeContext())
  const queue = new PcmAudioQueue(
    { onBusyChange() {}, onPlaybackStart() {} },
    { idleCloseDelayMs: 0 },
  )
  try {
    queue.unlock()
    assert.equal(mocks.contexts.length, 1)
    assert.equal(mocks.contexts[0].resumeCalls, 1)
  } finally {
    await queue.dispose()
    mocks.restore()
  }
})

test('LiveSpeechController classifies NotAllowedError/autoplay-blocked without falling back and surfaces autoplay-blocked', async () => {
  const previousFetch = globalThis.fetch
  const mocks = installAudioMocks(() => makeFakeContext({
    onResume: async () => {
      throw Object.assign(new Error('autoplay-blocked'), { name: 'NotAllowedError' })
    },
  }))
  const sseBody = `data: ${JSON.stringify({ choices: [{ delta: { audio: { data: pcmBytesBase64() } } }] })}\n\ndata: [DONE]\n\n`
  globalThis.fetch = async () => new Response(sseBody, { status: 200, headers: { 'content-type': 'text/event-stream' } })

  const controller = new LiveSpeechController()
  const statuses = []
  let fallbackCalled = false
  controller.setStateChangeListener((sessionId, messageId, status, error) => {
    statuses.push({ sessionId, messageId, status, error })
  })
  try {
    controller.activateSession('s1')
    controller.playCompleted('s1', 'm1', '测试文本', () => { fallbackCalled = true }, true)
    await new Promise((resolve) => setTimeout(resolve, 40))
    assert.equal(fallbackCalled, false)
    assert.deepEqual(statuses.at(-1), {
      sessionId: 's1',
      messageId: 'm1',
      status: 'error',
      error: 'autoplay-blocked',
    })
  } finally {
    globalThis.fetch = previousFetch
    await controller.dispose()
    mocks.restore()
  }
})
