import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { DEFAULT_TTS_SEGMENT_CHARACTERS, prepareTtsText } from '../lib/shared.js'
import { loadClientModule, settle } from './helpers/client-modules.mjs'
import { pcmEvent, withBrowserPlayback } from './helpers/browser-playback.mjs'

const { LiveSpeechController } = await loadClientModule('src/client/playback/live-speech-controller.ts')
const { LocalSpeechController } = await loadClientModule('src/client/playback/local-speech-controller.ts')
const { PlaybackController } = await loadClientModule('src/client/playback/playback-controller.ts')
const { RealtimeSpeechSession } = await loadClientModule('src/client/playback/realtime-speech-session.ts')

async function withSpeech(run, options = {}, mode = 'auto') {
  await withBrowserPlayback(async state => {
    const live = new LiveSpeechController()
    const local = new LocalSpeechController()
    const playback = new PlaybackController()
    const speech = new RealtimeSpeechSession(live, local)
    playback.activateSession('session')
    live.setStateChangeListener((s, m, status) => playback.updateLivePlayback(s, m, status))
    local.setStateChangeListener((s, m, status, error) => playback.updateLivePlayback(s, m, status, 'system', error))
    speech.configure({ localSpeechMode: mode, apiKeySupported: true, readScope: 'full' })
    speech.activate('session')
    try { await run({ ...state, speech, live, local, playback }) } finally {
      speech.deactivate('session')
      await live.dispose()
      local.dispose()
      playback.dispose()
    }
  }, options)
}

const final = (text, step = 0) => ({ turn: 1, step, messageId: `message-${step}`, text, interrupted: false })
async function finishUtterances(state) {
  for (let index = 0; index < state.utterances.length; index += 1) {
    state.utterances[index].onstart?.()
    state.utterances[index].onend?.()
    await settle()
  }
}

for (const mode of ['disabled', 'local-first']) {
  test(`streamed speech prevents completed autoplay before final settlement (${mode})`, async () => {
    await withSpeech(async state => {
      const text = '甲'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS) + '。'
      state.speech.observe('session', 1, 0, text)
      await settle()
      const controller = mode === 'local-first' ? state.local : state.live
      assert.equal(controller.hasHandled('session', final(text)), true)
      assert.equal(controller.hasHandled('session', final('下一步', 1)), false)
      state.speech.cancel()
      assert.equal(controller.hasHandled('session', final(text)), true, 'a late final message must not restart cancelled speech')
      assert.equal([...state.requests, ...state.utterances].length, 1)
    }, { endPcm: true }, mode)
  })
}

test('generated incremental replies remain claimed after cancellation and late completion', async () => {
  await fc.assert(fc.asyncProperty(
    fc.integer({ min: DEFAULT_TTS_SEGMENT_CHARACTERS, max: DEFAULT_TTS_SEGMENT_CHARACTERS + 50 }),
    fc.integer({ min: 1, max: 30 }),
    fc.constantFrom('disabled', 'local-first'),
    async (length, step, mode) => {
      await withSpeech(async state => {
        const text = '甲'.repeat(length) + '。'
        for (let end = step; end < text.length; end += step) state.speech.observe('session', 1, 0, text.slice(0, end))
        state.speech.observe('session', 1, 0, text)
        await settle()
        const controller = mode === 'local-first' ? state.local : state.live
        assert.equal(controller.hasHandled('session', final(text)), true)
        const started = state.requests.length + state.utterances.length
        assert.ok(started > 0)
        state.speech.cancel()
        state.speech.finish('session', final(text))
        await settle()
        assert.equal(controller.hasHandled('session', final(text)), true)
        assert.equal(state.requests.length + state.utterances.length, started)
      }, { endPcm: true }, mode)
    },
  ), { seed: 0x51eec7, numRuns: 50 })
})

test('generated steps in one turn preserve pending playback in both backends', async () => {
  const steps = fc.array(fc.record({
    character: fc.constantFrom('甲', '乙', '丙', '丁'),
    extra: fc.integer({ min: 0, max: 35 }),
  }), { minLength: 2, maxLength: 6 })
  await fc.assert(fc.asyncProperty(steps, fc.constantFrom('disabled', 'local-first'), async (parts, mode) => {
    let release
    const texts = parts.map((part, index) => part.character.repeat((index === 0 ? DEFAULT_TTS_SEGMENT_CHARACTERS : 25) + part.extra) + '。')
    await withSpeech(async state => {
      state.speech.observe('session', 1, 0, texts[0])
      await settle()
      const first = mode === 'disabled' ? state.requests[0] : state.utterances[0]
      assert.ok(first)
      if (mode === 'local-first') first.onstart?.()
      const cancellations = state.cancelled
      for (let index = 1; index < texts.length; index += 1) {
        state.speech.observe('session', 1, index, texts[index])
        if (mode === 'disabled') assert.equal(first.signal.aborted, false)
        else assert.equal(state.cancelled, cancellations)
      }
      state.speech.finish('session', final(texts.at(-1), texts.length - 1))
      if (release) release(new Response(pcmEvent()))
      for (let index = 0; index < texts.length + 2; index += 1) await settle()
      await finishUtterances(state)
      const spoken = mode === 'disabled' ? state.requests : state.utterances
      assert.equal(spoken.map(value => value.text).join(''), texts.map(prepareTtsText).join(''))
    }, {
      endPcm: true,
      fetch: (request, state) => state.requests.length === 1
        ? new Promise(resolve => { release = resolve })
        : new Response(pcmEvent()),
    }, mode)
  }), { seed: 0x4914079, numRuns: 75 })
})

test('MiMo fallback owns future updates, flushes the tail, and never retries the failed backend', async () => {
  await withSpeech(async state => {
    const first = '甲'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS) + '。'
    const text = first + '乙'.repeat(15)
    state.speech.observe('session', 1, 0, first + '乙'.repeat(10))
    await settle()
    state.speech.configure({ localSpeechMode: 'auto', apiKeySupported: false, readScope: 'full' })
    state.speech.observe('session', 1, 0, text)
    state.speech.finish('session', final(text))
    await finishUtterances(state)
    assert.equal(state.requests.length, 1)
    assert.equal(state.utterances.map(value => value.text).join(''), prepareTtsText(text))
    assert.equal(state.local.hasHandled('session', final(text)), true)
    assert.equal(state.playback.getSnapshot().status, 'idle')
  }, { fetch: () => new Response('failed', { status: 503 }) })
})

test('local-first fallback streams future updates and the final tail through MiMo', async () => {
  await withSpeech(async state => {
    const first = '甲'.repeat(25) + '。'
    const text = first + '乙'.repeat(15)
    state.speech.observe('session', 1, 0, first)
    await settle()
    state.speech.observe('session', 1, 0, text)
    state.speech.finish('session', final(text))
    await settle()
    assert.equal(state.requests.map(value => value.text).join(''), prepareTtsText(text))
    assert.equal(state.live.hasHandled('session', final(text)), true)
  }, { voices: false, endPcm: true }, 'local-first')
})

test('a failure after finish transfers the final message and its unterminated tail', async () => {
  let fail
  await withSpeech(async state => {
    const text = '甲'.repeat(25) + '。' + '乙'.repeat(10)
    state.speech.observe('session', 1, 0, text)
    state.speech.finish('session', final(text))
    fail(new Response('failed', { status: 503 }))
    await settle()
    await finishUtterances(state)
    assert.equal(state.utterances.map(value => value.text).join(''), prepareTtsText(text))
    assert.equal(state.local.hasHandled('session', final(text)), true)
    assert.equal(state.requests.length, 1)
  }, { fetch: () => new Promise(resolve => { fail = resolve }) })
})

test('local failure queued before finish also delivers final text to MiMo', async () => {
  await withSpeech(async state => {
    const text = '甲'.repeat(25) + '。' + '乙'.repeat(10)
    state.speech.observe('session', 1, 0, text)
    state.speech.finish('session', final(text))
    await settle()
    await settle()
    assert.equal(state.requests.map(value => value.text).join(''), prepareTtsText(text))
  }, { voices: false, endPcm: true }, 'local-first')
})

test('both unavailable backends stop after one transfer and expose an error on the final message', async () => {
  await withSpeech(async state => {
    const first = '甲'.repeat(25) + '。'
    state.speech.observe('session', 1, 0, first)
    await settle()
    state.speech.observe('session', 1, 0, first + '乙'.repeat(25) + '。')
    state.speech.finish('session', final(first + '乙'.repeat(25) + '。'))
    await settle()
    assert.equal(state.requests.length, 1)
    assert.equal(state.playback.getSnapshot().status, 'error')
    assert.equal(state.playback.getSnapshot().messageId, 'message-0')
  }, { voices: false, fetch: () => new Response('failed', { status: 503 }) })
})

test('switching sessions rejects a late failure without starting a stale fallback', async () => {
  let fail
  await withSpeech(async state => {
    state.speech.observe('session', 1, 0, '甲'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS) + '。')
    const oldSignal = state.requests[0].signal
    state.speech.activate('next')
    state.playback.activateSession('next')
    state.speech.observe('next', 1, 0, '乙'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS) + '。')
    fail(new Response('failed', { status: 503 }))
    await settle()
    assert.equal(oldSignal.aborted, true)
    assert.equal(state.utterances.length, 0)
    assert.equal(state.requests.length, 2)
    state.speech.deactivate('next')
  }, { fetch: (request, state) => state.requests.length === 1 ? new Promise(resolve => { fail = resolve }) : new Response(pcmEvent()) })
})

test('generated stale session events and responses cannot affect the active session', async () => {
  const staleEvent = fc.constantFrom('observe', 'finish', 'deactivate', 'stop', 'pause', 'resume', 'cancel')
  await fc.assert(fc.asyncProperty(
    fc.array(staleEvent, { minLength: 0, maxLength: 18 }),
    fc.boolean(), fc.boolean(),
    async (events, succeeds, resolveFirst) => {
      let release
      await withSpeech(async state => {
        const oldText = '甲'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS) + '。'
        const newText = '乙'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS) + '。'
        state.speech.observe('session', 1, 0, oldText)
        const oldSignal = state.requests[0].signal
        state.speech.activate('next')
        state.playback.activateSession('next')
        try {
          state.speech.observe('next', 1, 0, newText)
          state.speech.finish('next', final(newText))
          await settle()
          assert.equal(oldSignal.aborted, true)
          assert.equal(state.requests.length, 2)
          const before = state.playback.getSnapshot()
          const sources = state.contexts.reduce((sum, context) => sum + context.sources.length, 0)
          const settleOld = async () => {
            release(succeeds ? new Response(pcmEvent()) : new Response('failed', { status: 503 }))
            await settle()
          }
          if (resolveFirst) await settleOld()
          for (const event of events) {
            if (event === 'observe') state.speech.observe('session', 1, 0, oldText + '迟到的内容。')
            else if (event === 'finish') state.speech.finish('session', final(oldText))
            else if (event === 'deactivate') state.speech.deactivate('session')
            else if (event === 'stop') assert.equal(state.live.stop('session'), false)
            else if (event === 'pause') assert.equal(await state.live.pause('session'), false)
            else if (event === 'resume') assert.equal(await state.live.resume('session'), false)
            else state.live.cancelSession('session')
          }
          if (!resolveFirst) await settleOld()
          assert.deepEqual(state.playback.getSnapshot(), before)
          assert.equal(state.requests.length, 2)
          assert.equal(state.utterances.length, 0)
          assert.equal(state.contexts.reduce((sum, context) => sum + context.sources.length, 0), sources)
        } finally {
          state.speech.deactivate('next')
        }
      }, {
        fetch: (request, state) => state.requests.length === 1
          ? new Promise(resolve => { release = resolve })
          : new Response(pcmEvent()),
      })
    },
  ), { seed: 0x51b748c, numRuns: 75 })
})

test('fallback before the first audio preserves finished steps and the current step', async () => {
  let fail
  await withSpeech(async state => {
    const first = '甲'.repeat(25) + '。'
    const second = '乙'.repeat(25) + '。末尾'
    state.speech.observe('session', 1, 0, first)
    state.speech.finish('session', final(first))
    state.speech.observe('session', 1, 1, second)
    state.speech.finish('session', final(second, 1))
    fail(new Response('failed', { status: 503 }))
    await settle()
    await finishUtterances(state)
    assert.equal(state.utterances.map(value => value.text).join(''), prepareTtsText(first) + prepareTtsText(second))
    assert.equal(state.requests.length, 1)
  }, { fetch: () => new Promise(resolve => { fail = resolve }) })
})

test('fallback preserves the checkpoint when attaching during generation', async () => {
  await withSpeech(async state => {
    const existing = '甲'.repeat(25) + '。'
    const added = '乙'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS) + '。末尾'
    state.speech.observe('session', 1, 0, existing, true)
    state.speech.observe('session', 1, 0, existing + added)
    await settle()
    state.speech.finish('session', final(existing + added))
    await finishUtterances(state)
    assert.equal(state.utterances.map(value => value.text).join(''), prepareTtsText(added))
  }, { fetch: () => new Response('failed', { status: 503 }) })
})

test('raw unclosed code never reaches either speech backend and closing it preserves spoken prose', async () => {
  for (const mode of ['disabled', 'local-first']) {
    await withSpeech(async state => {
      const before = '甲'.repeat(25) + '。'
      const after = '乙'.repeat(25) + '。'
      const code = '\n````js\n' + 'const privateValue = 123; '.repeat(20) + '\n```\nnotClosedYet();\n'
      state.speech.observe('session', 1, 0, before)
      await settle()
      for (const length of [1, 4, 8, 100, code.length]) {
        state.speech.observe('session', 1, 0, before + code.slice(0, length))
        await settle()
      }
      const complete = before + code + '````\n' + after
      state.speech.observe('session', 1, 0, complete)
      state.speech.finish('session', final(complete))
      await settle()
      await finishUtterances(state)
      const spoken = mode === 'disabled' ? state.requests.map(value => value.text).join('') : state.utterances.map(value => value.text).join('')
      assert.equal(spoken, prepareTtsText(before + after))
    }, { endPcm: true }, mode)
  }
})

test('generated streaming fences keep code silent until the matching close', async () => {
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('`', '~'), fc.integer({ min: 3, max: 6 }),
    fc.integer({ min: 1, max: 50 }), fc.integer({ min: 1, max: 30 }),
    fc.constantFrom('disabled', 'local-first'),
    async (marker, size, length, stride, mode) => {
      await withSpeech(async state => {
        const before = '甲'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS) + '。'
        const after = '乙'.repeat(25) + '。'
        const fence = marker.repeat(size)
        const code = `\n${fence}js\n${'密'.repeat(length)}。\n${marker.repeat(size - 1)}\n${'密'.repeat(length)}。\n`
        state.speech.observe('session', 1, 0, before)
        for (let end = 1; end < code.length; end += stride) {
          state.speech.observe('session', 1, 0, before + code.slice(0, end))
          await settle()
          const audio = mode === 'disabled' ? state.requests : state.utterances
          assert.doesNotMatch(audio.map(value => value.text).join(''), /密/u)
        }
        state.speech.observe('session', 1, 0, before + code)
        await settle()
        const complete = `${before}${code}${fence}\n${after}`
        state.speech.observe('session', 1, 0, complete)
        state.speech.finish('session', final(complete))
        for (let index = 0; index < 3; index += 1) await settle()
        await finishUtterances(state)
        const audio = mode === 'disabled' ? state.requests : state.utterances
        assert.equal(audio.map(value => value.text).join(''), prepareTtsText(before + after))
      }, { endPcm: true }, mode)
    },
  ), { seed: 0xb28afeb, numRuns: 75 })
})

test('completed speech is sent once while Markdown links, images, HTML and emotes grow', async () => {
  for (const mode of ['disabled', 'local-first']) {
    await withSpeech(async state => {
      const opening = 'Check a < 5. ' + '甲'.repeat(DEFAULT_TTS_SEGMENT_CHARACTERS) + '。'
      state.speech.observe('session', 1, 0, opening)
      await settle()
      const originalRequest = state.requests[0]
      let text = opening
      for (const [partial, rest] of [
        ['详见 [使用手册](ht', 'tps://example.com/foo_(bar))。'],
        ['![不朗读封面!](https://example.com/', 'cover.png)'],
        ['<!-- 隐藏注释！', '\n隐藏 -->'],
        ['<script>hidden();', '</script>'],
        ['&nb', 'sp;'],
        ['$$hidden + 1', '$$'],
        ['[表情: 动画!', ' ******]'],
      ]) {
        state.speech.observe('session', 1, 0, text + partial)
        await settle()
        text += partial + rest
        state.speech.observe('session', 1, 0, text)
        await settle()
      }
      text += '后文保留 &amp;lt; 内容。'
      state.speech.finish('session', final(text))
      await settle()
      await finishUtterances(state)
      const audio = mode === 'disabled' ? state.requests : state.utterances
      const spoken = audio.map(value => value.text).join(' ')
      assert.equal(spoken.match(/Check a less than 5/gu)?.length, 1, spoken)
      assert.match(spoken, /使用手册.*后文保留 &lt; 内容/u)
      assert.doesNotMatch(spoken, /不朗读封面|隐藏|hidden|表情|动画|https|nbsp/u)
      if (originalRequest) assert.equal(originalRequest.signal.aborted, false)
    }, { endPcm: true }, mode)
  }
})
