import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { DEFAULT_TTS_SEGMENT_CHARACTERS, prepareTtsText } from '../lib/shared.js'
import { loadClientModule, settle } from './helpers/client-modules.mjs'
import { pcmEvent, withBrowserPlayback } from './helpers/browser-playback.mjs'

const { LiveSpeechController } = await loadClientModule('src/client/playback/live-speech-controller.ts')
const { LocalSpeechController } = await loadClientModule('src/client/playback/local-speech-controller.ts')
const { PlaybackController } = await loadClientModule('src/client/playback/playback-controller.ts')

async function withController(mode, run, options = {}) {
  await withBrowserPlayback(async state => {
    const controller = mode === 'cloud' ? new LiveSpeechController() : new LocalSpeechController()
    controller.activateSession('session')
    try { await run(controller, state) } finally { await controller.dispose() }
  }, { endPcm: true, ...options })
}

const final = (turn, step, text) => ({ turn, step, text, messageId: `message-${turn}-${step}`, interrupted: false })

async function finishUtterances(state) {
  for (let index = 0; index < state.utterances.length; index += 1) {
    state.utterances[index].onstart?.()
    state.utterances[index].onend?.()
    await settle()
  }
}

test('generated stops and interruptions suppress the current turn while allowing the next one', async () => {
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('cloud', 'local'), fc.constantFrom('stop', 'block', 'interrupt'),
    fc.integer({ min: 0, max: 20 }), fc.array(fc.integer({ min: 0, max: 20 }), { minLength: 1, maxLength: 12 }),
    async (mode, action, turn, steps) => {
      let release
      await withController(mode, async (controller, state) => {
        const text = '甲'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS) + '。'
        controller.observe('session', turn, 0, text)
        await settle()
        if (mode === 'local') state.utterances[0].onstart?.()
        assert.equal(controller.isBusy(), true)
        if (action === 'stop') assert.equal(controller.stop('session'), true)
        else if (action === 'block') controller.blockTurn('session', turn)
        else controller.interrupt()
        if (release) release(new Response(pcmEvent()))
        await settle()
        const count = state.requests.length + state.utterances.length
        for (const step of steps) {
          controller.observe('session', turn, step, text + '迟到的文字。')
          controller.finish('session', final(turn, step, text))
          assert.equal(controller.hasHandled('session', { turn, step }), true)
        }
        await settle()
        assert.equal(state.requests.length + state.utterances.length, count)
        controller.observe('session', turn + 1, 0, text)
        await settle()
        assert.equal(state.requests.length + state.utterances.length, count + 1)
      }, {
        fetch: (request, state) => state.requests.length === 1
          ? new Promise(resolve => { release = resolve })
          : new Response(pcmEvent()),
      })
    },
  ), { seed: 0x62ab19, numRuns: 100 })
})

test('generated checkpoint replacements never speak previously observed text', async () => {
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('cloud', 'local'), fc.boolean(), fc.integer({ min: 1, max: 50 }),
    async (mode, prepared, length) => {
      await withController(mode, async (controller, state) => {
        const prepare = value => prepared ? prepareTtsText(value) : value
        const first = prepare('甲'.repeat(length) + '。')
        const replacement = prepare('乙'.repeat(length) + '。')
        const suffix = prepare('丙'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS + length) + '。')
        controller.prime('session', 1, 0, first, prepared)
        controller.observe('session', 1, 0, replacement, prepared)
        await settle()
        assert.equal(state.requests.length + state.utterances.length, 0)
        controller.observe('session', 1, 0, replacement + suffix, prepared)
        controller.finish('session', final(1, 0, replacement + suffix))
        for (let index = 0; index < 4; index += 1) await settle()
        await finishUtterances(state)
        const output = mode === 'cloud' ? state.requests : state.utterances
        assert.equal(output.map(item => item.text).join(''), prepareTtsText(suffix))
      })
    },
  ), { seed: 0x92e64a, numRuns: 100 })
})

test('generated mismatched or interrupted final messages cannot flush another reply', async () => {
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('cloud', 'local'), fc.constantFrom('session', 'turn', 'step', 'interrupted'),
    fc.integer({ min: 1, max: 20 }), fc.integer({ min: 0, max: 20 }),
    async (mode, mismatch, turn, step) => {
      await withController(mode, async (controller, state) => {
        const text = '甲'.repeat(5)
        controller.observe('session', turn, step, text)
        const invalid = { ...final(turn, step, text), interrupted: mismatch === 'interrupted' }
        if (mismatch === 'turn') invalid.turn += 1
        if (mismatch === 'step') invalid.step += 1
        controller.finish(mismatch === 'session' ? 'other' : 'session', invalid)
        await settle()
        assert.equal(state.requests.length + state.utterances.length, 0)
        assert.equal(controller.hasHandled('session', { turn, step }), false)
        controller.finish('session', final(turn, step, text))
        controller.finish('session', final(turn, step, text))
        for (let index = 0; index < 3; index += 1) await settle()
        await finishUtterances(state)
        const output = mode === 'cloud' ? state.requests : state.utterances
        assert.equal(output.map(value => value.text).join(''), mismatch === 'interrupted' ? '' : prepareTtsText(text))
        assert.equal(controller.hasHandled('session', { turn, step }), mismatch !== 'interrupted')
      })
    },
  ), { seed: 0x702188, numRuns: 100 })
})

test('generated stale browser speech callbacks cannot change a replacement session', async () => {
  await fc.assert(fc.asyncProperty(
    fc.array(fc.constantFrom('start', 'end', 'error', 'stop', 'pause', 'resume', 'cancel'), { minLength: 1, maxLength: 20 }),
    async actions => {
      await withController('local', async (controller, state) => {
        const text = '甲'.repeat(30) + '。'
        controller.observe('session', 1, 0, text)
        const old = state.utterances[0]
        const callbacks = { start: old.onstart, end: old.onend, error: old.onerror }
        controller.activateSession('next')
        const changes = []
        controller.setStateChangeListener((...args) => changes.push(args))
        controller.observe('next', 1, 0, text)
        controller.finish('next', final(1, 0, text))
        state.utterances[1].onstart?.()
        const before = changes.slice()
        const cancellations = state.cancelled
        for (const action of actions) {
          if (action === 'start') callbacks.start?.()
          else if (action === 'end') callbacks.end?.()
          else if (action === 'error') callbacks.error?.({ error: 'network' })
          else if (action === 'stop') assert.equal(controller.stop('session'), false)
          else if (action === 'pause') assert.equal(await controller.pause('session'), false)
          else if (action === 'resume') assert.equal(await controller.resume('session'), false)
          else controller.cancelSession('session')
        }
        await settle()
        assert.deepEqual(changes, before)
        assert.equal(state.cancelled, cancellations)
        assert.equal(state.utterances.length, 2)
        assert.equal(controller.isBusy(), true)
      })
    },
  ), { seed: 0x51b748c, numRuns: 100 })
})

test('generated synchronous playback replacements supersede the pending operation', async () => {
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('cloud', 'local'), fc.constantFrom('stream', 'completed'),
    fc.constantFrom('switch', 'roundtrip', 'same', 'cancel'), fc.integer({ min: 0, max: 40 }),
    async (mode, operation, replacement, extra) => {
      await withController(mode, async (controller, state) => {
        const oldText = '甲'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS + extra) + '。'
        const newText = '乙'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS + extra) + '。'
        controller.setBeforePlayback(() => {
          controller.setBeforePlayback(null)
          if (replacement === 'cancel') { controller.cancel(); return }
          if (replacement === 'switch' || replacement === 'roundtrip') controller.activateSession('next')
          if (replacement === 'roundtrip') controller.activateSession('session')
          controller.playCompleted(replacement === 'switch' ? 'next' : 'session', 'new', newText)
        })
        if (operation === 'stream') controller.observe('session', 1, 0, oldText)
        else controller.playCompleted('session', 'old', oldText)
        await settle()
        const output = mode === 'cloud' ? state.requests : state.utterances
        assert.equal(output.map(item => item.text).join(''), replacement === 'cancel' ? '' : prepareTtsText(newText))
        if (mode === 'cloud' && replacement !== 'cancel') assert.equal(state.requests[0].signal.aborted, false)
        assert.equal(controller.isBusy(), replacement !== 'cancel')
      }, { endPcm: false })
    },
  ), { seed: 0x70217a, numRuns: 100 })
})

test('a reentrant same-step update is not overwritten by the older observation', async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom('cloud', 'local'), fc.integer({ min: 0, max: 30 }), async (mode, extra) => {
    await withController(mode, async (controller, state) => {
      const prefix = '甲'
      const next = prefix + '乙'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS + extra) + '。'
      const old = prefix + '丙'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS + extra) + '。'
      const complete = next + '丁'.repeat(25) + '。'
      controller.observe('session', 1, 0, prefix)
      controller.setBeforePlayback(() => {
        controller.setBeforePlayback(null)
        controller.observe('session', 1, 0, next)
      })
      controller.observe('session', 1, 0, old)
      controller.observe('session', 1, 0, complete)
      controller.finish('session', final(1, 0, complete))
      for (let index = 0; index < 4; index += 1) await settle()
      await finishUtterances(state)
      const output = mode === 'cloud' ? state.requests : state.utterances
      assert.equal(output.map(item => item.text).join(''), prepareTtsText(complete))
      if (mode === 'cloud') assert.equal(state.requests[0].signal.aborted, false)
    })
  }), { seed: 0x70217b, numRuns: 75 })
})

test('a reentrant finish preserves its completed text over an older observation', async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom('cloud', 'local'), fc.integer({ min: 1, max: 40 }), async (mode, length) => {
    await withController(mode, async (controller, state) => {
      const complete = '甲'.repeat(length) + '。'
      controller.observe('session', 1, 0, complete)
      controller.setBeforePlayback(() => {
        controller.setBeforePlayback(null)
        controller.finish('session', final(1, 0, complete))
      })
      controller.observe('session', 1, 0, complete + '迟到文字。')
      for (let index = 0; index < 4; index += 1) await settle()
      await finishUtterances(state)
      const output = mode === 'cloud' ? state.requests : state.utterances
      assert.equal(output.map(item => item.text).join(''), prepareTtsText(complete))
    })
  }), { seed: 0x70217d, numRuns: 75 })
})

test('a turn blocked by the before-playback callback never starts', async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom('cloud', 'local'), fc.integer({ min: 0, max: 30 }), async (mode, turn) => {
    await withController(mode, async (controller, state) => {
      controller.setBeforePlayback(() => controller.blockTurn('session', turn))
      controller.observe('session', turn, 0, '甲'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS) + '。')
      await settle()
      assert.equal(state.requests.length + state.utterances.length, 0)
      assert.equal(controller.hasHandled('session', { turn, step: 0 }), true)
    })
  }), { seed: 0x70217e, numRuns: 50 })
})

test('a replacement started by an idle state listener survives the older operation', async () => {
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('cloud', 'local'),
    fc.constantFrom('stop', 'cancel', 'completed', 'observe', 'prime', 'activate', 'deactivate'),
    fc.integer({ min: 0, max: 20 }),
    async (mode, operation, extra) => {
      await withController(mode, async (controller, state) => {
        const oldText = '甲'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS + extra) + '。'
        const newText = '乙'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS + extra) + '。'
        controller.playCompleted('session', 'old', oldText)
        await settle()
        if (mode === 'local') state.utterances[0].onstart?.()
        const events = []
        let replaced = false
        controller.setStateChangeListener((session, message, status) => {
          events.push([session, message, status])
          if (!replaced && session === 'session' && message === 'old' && status === 'idle') {
            replaced = true
            controller.activateSession('next')
            controller.playCompleted('next', 'new', newText)
          }
        })
        if (operation === 'stop') assert.equal(controller.stop('session'), true)
        else if (operation === 'cancel') controller.cancel()
        else if (operation === 'completed') controller.playCompleted('session', 'old-again', oldText)
        else if (operation === 'observe') controller.observe('session', 2, 0, oldText)
        else if (operation === 'prime') controller.prime('session', 2, 0, oldText)
        else if (operation === 'activate') controller.activateSession('third')
        else controller.deactivateSession('session')
        assert.equal(replaced, true)
        await settle()
        if (mode === 'local') state.utterances.find(value => value.text.includes('乙'))?.onstart?.()
        const output = mode === 'cloud' ? state.requests : state.utterances
        assert.equal(output.filter(value => value.text.includes('乙')).length, 1)
        assert.equal(await controller.pause('next'), true)
        assert.ok(events.some(([session, message, status]) => session === 'next' && message === 'new' && status === 'paused'))
        if (mode === 'cloud') assert.equal(state.requests.find(value => value.text.includes('乙')).signal.aborted, false)
      }, { endPcm: false })
    },
  ), { seed: 0x702180, numRuns: 120 })
})

test('a final-message listener cannot flush a new session before it finishes', async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom('cloud', 'local'), fc.integer({ min: 1, max: 10 }), async (mode, length) => {
    await withController(mode, async (controller, state) => {
      const oldText = '甲'.repeat(length)
      const nextText = '乙'.repeat(length)
      controller.observe('session', 1, 0, oldText)
      let replaced = false
      controller.setStateChangeListener((session, message) => {
        if (!replaced && session === 'session' && message === 'old') {
          replaced = true
          controller.activateSession('next')
          controller.observe('next', 2, 0, nextText)
        }
      })
      controller.finish('session', { ...final(1, 0, oldText), messageId: 'old' })
      await settle()
      assert.equal(replaced, true)
      assert.equal(state.requests.length + state.utterances.length, 0)
      assert.equal(controller.hasHandled('next', { turn: 2, step: 0 }), false)
      controller.finish('next', final(2, 0, nextText))
      await settle()
      await finishUtterances(state)
      const output = mode === 'cloud' ? state.requests : state.utterances
      assert.equal(output.map(value => value.text).join(''), prepareTtsText(nextText))
    })
  }), { seed: 0x702181, numRuns: 80 })
})

test('a reentrant loading listener stops the old batch before it reaches the replacement', async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom('cloud', 'local'), fc.integer({ min: 2, max: 5 }), async (mode, count) => {
    await withController(mode, async (controller, state) => {
      const first = '甲'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS) + '。'
      controller.observe('session', 1, 0, first)
      controller.finish('session', final(1, 0, first))
      await settle()
      if (mode === 'local') await finishUtterances(state)
      await settle()
      const output = mode === 'cloud' ? state.requests : state.utterances
      const before = output.length, replacement = '丙'.repeat(30) + '。'
      let replaced = false
      controller.setStateChangeListener((session, message, status) => {
        if (!replaced && session === 'session' && message === 'message-1-0' && status === 'loading') {
          replaced = true
          controller.activateSession('next')
          controller.playCompleted('next', 'new', replacement)
        }
      })
      const length = mode === 'cloud' ? DEFAULT_TTS_SEGMENT_CHARACTERS : 30
      controller.observe('session', 1, 1, ('乙'.repeat(length) + '。').repeat(count))
      for (let index = 0; index < 4; index += 1) await settle()
      await finishUtterances(state)
      assert.equal(replaced, true)
      assert.equal(output.slice(before).map(value => value.text).join(''), prepareTtsText(replacement))
    })
  }), { seed: 0x702189, numRuns: 50 })
})

test('a replacement started by an abort listener remains owned and cancelable', async () => {
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('stop', 'cancel', 'completed', 'observe', 'prime', 'activate', 'deactivate'),
    fc.integer({ min: 0, max: 20 }),
    async (operation, extra) => {
      let controller, replaced = false
      const releases = []
      await withController('cloud', async (instance, state) => {
        controller = instance
        const oldText = '甲'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS + extra) + '。'
        controller.playCompleted('session', 'old', oldText)
        await settle()
        try {
          if (operation === 'stop') assert.equal(controller.stop('session'), true)
          else if (operation === 'cancel') controller.cancel()
          else if (operation === 'completed') controller.playCompleted('session', 'old-again', oldText)
          else if (operation === 'observe') controller.observe('session', 2, 0, oldText)
          else if (operation === 'prime') controller.prime('session', 2, 0, oldText)
          else if (operation === 'activate') controller.activateSession('third')
          else controller.deactivateSession('session')
          assert.equal(replaced, true)
          assert.equal(state.requests.length, 2)
          assert.equal(state.requests[1].signal.aborted, false)
          assert.equal(controller.stop('next'), true)
          assert.equal(state.requests[1].signal.aborted, true)
        } finally {
          for (const release of releases) release(new Response(pcmEvent()))
          await settle()
        }
      }, {
        fetch: (request, state) => {
          if (state.requests.length === 1) request.signal.addEventListener('abort', () => {
            replaced = true
            controller.activateSession('next')
            controller.playCompleted('next', 'new', '乙'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS) + '。')
          }, { once: true })
          return new Promise(resolve => { releases.push(resolve) })
        },
      })
    },
  ), { seed: 0x702182, numRuns: 70 })
})

test('a replacement started during browser speech cancellation remains controllable', async () => {
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('stop', 'cancel', 'completed', 'observe', 'prime', 'activate', 'deactivate'),
    fc.integer({ min: 0, max: 20 }),
    async (operation, extra) => {
      await withController('local', async (controller, state) => {
        const oldText = '甲'.repeat(30 + extra) + '。'
        controller.playCompleted('session', 'old', oldText)
        state.utterances[0].onstart?.()
        const cancel = window.speechSynthesis.cancel.bind(window.speechSynthesis)
        let replaced = false
        window.speechSynthesis.cancel = () => {
          cancel()
          if (!replaced) {
            replaced = true
            controller.activateSession('next')
            controller.playCompleted('next', 'new', '乙'.repeat(30 + extra) + '。')
          }
        }
        if (operation === 'stop') assert.equal(controller.stop('session'), true)
        else if (operation === 'cancel') controller.cancel()
        else if (operation === 'completed') controller.playCompleted('session', 'old-again', oldText)
        else if (operation === 'observe') controller.observe('session', 2, 0, oldText)
        else if (operation === 'prime') controller.prime('session', 2, 0, oldText)
        else if (operation === 'activate') controller.activateSession('third')
        else controller.deactivateSession('session')
        await settle()
        assert.equal(replaced, true)
        assert.equal(state.utterances.filter(value => value.text.includes('乙')).length, 1)
        assert.equal(controller.stop('next'), true)
        assert.equal(controller.isBusy(), false)
      })
    },
  ), { seed: 0x702187, numRuns: 70 })
})

test('a replacement started during failed playback prevents the old fallback', async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom('cloud', 'local'), fc.integer({ min: 0, max: 20 }), async (mode, extra) => {
    await withController(mode, async (controller, state) => {
      let replaced = false, fallbacks = 0
      controller.setStateChangeListener((session, message, status) => {
        if (!replaced && session === 'session' && message === 'old' && status === 'idle') {
          replaced = true
          if (mode === 'local') window.speechSynthesis.getVoices = () => [{ voiceURI: 'zh', lang: 'zh-CN', default: true }]
          controller.activateSession('next')
          controller.playCompleted('next', 'new', '乙'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS + extra) + '。')
        }
      })
      controller.playCompleted('session', 'old', '甲'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS + extra) + '。', () => { fallbacks += 1 })
      for (let index = 0; index < 4; index += 1) await settle()
      assert.equal(replaced, true)
      assert.equal(fallbacks, 0)
      assert.equal(controller.isBusy(), true)
      if (mode === 'local') assert.equal(state.utterances.filter(value => value.text.includes('乙')).length, 1)
      else assert.equal(state.requests[1].signal.aborted, false)
    }, {
      endPcm: false, voices: mode !== 'local',
      fetch: (request, state) => state.requests.length === 1 ? new Response('failed', { status: 503 }) : new Response(pcmEvent()),
    })
  }), { seed: 0x702183, numRuns: 60 })
})

test('a replacement started by a stream-error listener is not stopped by old cleanup', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 25 }), async length => {
    let stream
    await withController('cloud', async (controller, state) => {
      let replaced = false
      controller.setStateChangeListener((session, message, status) => {
        if (!replaced && session === 'session' && message === 'old' && status === 'error') {
          replaced = true
          controller.activateSession('next')
          controller.playCompleted('next', 'new', '乙'.repeat(length) + '。')
        }
      })
      controller.playCompleted('session', 'old', '甲'.repeat(length) + '。')
      stream.enqueue(pcmEvent())
      await settle()
      stream.error(new Error('stream failed'))
      for (let index = 0; index < 4; index += 1) await settle()
      assert.equal(replaced, true)
      assert.equal(state.requests.length, 2)
      assert.equal(state.requests[1].signal.aborted, false)
      assert.equal(await controller.pause('next'), true)
    }, {
      endPcm: false,
      fetch: (request, state) => state.requests.length === 1
        ? new Response(new ReadableStream({ start(value) { stream = value } }))
        : new Response(pcmEvent()),
    })
  }), { seed: 0x702185, numRuns: 50 })
})

test('a replacement started by a resume-error listener survives old cleanup', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 25 }), async length => {
    await withController('cloud', async (controller, state) => {
      let replaced = false
      controller.playCompleted('session', 'old', '甲'.repeat(length) + '。')
      await settle()
      assert.equal(await controller.pause('session'), true)
      controller.setStateChangeListener((session, message, status) => {
        if (!replaced && session === 'session' && message === 'old' && status === 'error') {
          replaced = true
          state.contexts[0].resumeResult = null
          controller.activateSession('next')
          controller.playCompleted('next', 'new', '乙'.repeat(length) + '。')
        }
      })
      state.contexts[0].resumeResult = Promise.reject(new Error('resume failed'))
      assert.equal(await controller.resume('session'), false)
      for (let index = 0; index < 4; index += 1) await settle()
      assert.equal(replaced, true)
      assert.equal(state.requests.length, 2)
      assert.equal(state.requests[1].signal.aborted, false)
      assert.equal(await controller.pause('next'), true)
    }, { endPcm: false })
  }), { seed: 0x702186, numRuns: 50 })
})

test('generated completed-playback replacements supersede pending toggles and segmented playback', async () => {
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('toggle', 'segmented'), fc.constantFrom('switch', 'roundtrip', 'same', 'cancel'),
    async (operation, replacement) => {
      await withBrowserPlayback(async state => {
        const controller = new PlaybackController()
        controller.activateSession('session')
        let newer
        let older
        try {
          controller.setBeforePlayback(() => {
            controller.setBeforePlayback(null)
            if (replacement === 'cancel') { controller.cancelPlayback('session'); return }
            if (replacement === 'switch' || replacement === 'roundtrip') controller.activateSession('next')
            if (replacement === 'roundtrip') controller.activateSession('session')
            newer = controller.toggle(replacement === 'switch' ? 'next' : 'session', 'new', 'new text', false)
          })
          older = controller[operation]('session', 'old', 'old text', false)
          for (let index = 0; index < 4; index += 1) await settle()
          assert.deepEqual(state.requests.map(item => item.text), replacement === 'cancel' ? [] : ['new text'])
          if (replacement !== 'cancel') {
            assert.equal(state.requests[0].signal.aborted, false)
            assert.equal(controller.getSnapshot().messageId, 'new')
          }
        } finally {
          controller.dispose()
          await Promise.allSettled([older, newer])
        }
      })
    },
  ), { seed: 0x70217c, numRuns: 75 })
})

test('a nested toggle pauses once instead of being undone by its older caller', async () => {
  await withBrowserPlayback(async state => {
    const controller = new PlaybackController()
    controller.activateSession('session')
    try {
      await controller.toggle('session', 'message', 'read this', false)
      assert.equal(controller.getSnapshot().status, 'playing')
      controller.setBeforePlayback(() => {
        controller.setBeforePlayback(null)
        void controller.toggle('session', 'message', 'read this', false)
      })
      await controller.toggle('session', 'message', 'read this', false)
      assert.equal(controller.getSnapshot().status, 'paused')
      assert.equal(state.media[0].paused, true)
      assert.equal(state.requests.length, 1)
    } finally { controller.dispose() }
  })
})

test('rapid resume then pause does not let the older play promise overwrite paused UI state', async () => {
  await withBrowserPlayback(async state => {
    const controller = new PlaybackController()
    controller.activateSession('session')
    try {
      await controller.toggle('session', 'message', 'read this', false)
      await controller.toggle('session', 'message', 'read this', false)
      assert.equal(controller.getSnapshot().status, 'paused')
      const audio = state.media[0]
      let releasePlay
      const originalPlay = audio.play.bind(audio)
      audio.play = () => {
        audio.paused = false
        return new Promise(resolve => { releasePlay = () => { resolve(); audio.play = originalPlay } })
      }
      const resume = controller.toggle('session', 'message', 'read this', false)
      await controller.toggle('session', 'message', 'read this', false)
      assert.equal(controller.getSnapshot().status, 'paused')
      assert.equal(audio.paused, true)
      releasePlay()
      await resume
      assert.equal(controller.getSnapshot().status, 'paused')
      assert.equal(audio.paused, true)
    } finally { controller.dispose() }
  })
})
