import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import SpeechToText from '@deepseek-ai/dsh-experimental-speech-to-text'
import { loadClientModule } from './helpers/client-modules.mjs'

const { hostRecognitionChoices, hostRecognizer } = await loadClientModule('src/passport/recognition.ts')
const { resolvePassportAsrProvider } = await loadClientModule('src/types/passport.ts')

test('Passport discovers Host ASR, follows its selection and supports an isolated device preference', async () => {
  const ctx = new Context()
  const host = new SpeechToText(ctx, { defaultProvider: { get: () => 'auto' }, autoOrder: ['deepseek-asr', 'local-asr'], language: { get: () => 'auto' } })
  const calls = []
  const provider = id => ({ info: { id, name: id, location: 'cloud', languages: ['auto'], secret: 'never-public' },
    async transcribe(input, signal) { signal.throwIfAborted(); calls.push({ id, audio: input.audio }); return { text: id, audioSeconds: 1, inferenceSeconds: 0 } } })
  const removeDeepseek = host.register(provider('deepseek-asr'))
  host.register(provider('local-asr'))
  const transcribe = async selected => {
    const input = hostRecognizer(host, selected).create(new AbortController().signal, 32000)
    try { input.append(Buffer.alloc(320)); return await input.finish() } finally { input.cancel() }
  }
  try {
    assert.equal(resolvePassportAsrProvider('deepseek'), 'host')
    assert.deepEqual(hostRecognitionChoices(host).map(item => item.id), ['deepseek-asr', 'local-asr'])
    assert.equal(JSON.stringify(hostRecognitionChoices(host)).includes('never-public'), false)
    assert.equal(await transcribe(), 'deepseek-asr')
    assert.equal(await transcribe('local-asr'), 'local-asr')
    assert.equal(host.snapshot().selection.providerId, 'deepseek-asr')
    assert.equal(Buffer.from(calls[0].audio).readUInt32LE(24), 16000)
    await removeDeepseek()
    assert.deepEqual(hostRecognitionChoices(host).map(item => item.id), ['local-asr'])
    assert.equal(await transcribe(), 'local-asr')
    assert.throws(() => hostRecognizer(host, 'deepseek-asr').check(), { message: 'passport-asr-unavailable' })
  } finally { await ctx.fiber.dispose() }
})

test('cancelling Host ASR stops the provider and rejects late transcripts', async () => {
  const ctx = new Context()
  const host = new SpeechToText(ctx, { defaultProvider: { get: () => 'deepseek-asr' }, autoOrder: [], language: { get: () => 'auto' } })
  const started = Promise.withResolvers()
  const pending = Promise.withResolvers()
  host.register({ info: { id: 'deepseek-asr', name: 'DeepSeek', location: 'cloud', languages: ['auto'] }, async transcribe(_input, signal) { started.resolve(signal); return pending.promise } })
  const controller = new AbortController()
  const input = hostRecognizer(host).create(controller.signal, 32000)
  try {
    input.append(Buffer.alloc(320))
    const result = assert.rejects(input.finish(), { name: 'AbortError' })
    const signal = await started.promise
    controller.abort()
    await result
    assert.equal(signal.aborted, true)
    pending.resolve({ text: 'late', audioSeconds: 1, inferenceSeconds: 0 })
  } finally { pending.resolve({ text: '', audioSeconds: 0, inferenceSeconds: 0 }); input.cancel(); await ctx.fiber.dispose() }
})
