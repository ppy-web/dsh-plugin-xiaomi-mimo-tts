import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { apply, registerSpeak } = await loadClientModule('src/speech-agent.ts')
const SEED = 0x2ea1643

test('generated speech deliveries conclude only after successful QQ audio without a requested text reply', async () => {
  await fc.assert(fc.asyncProperty(
    fc.boolean(), fc.constantFrom('qqbot', 'file', 'other'), fc.constantFrom(undefined, false, true),
    fc.boolean(), fc.string({ maxLength: 80 }), fc.string({ maxLength: 30 }),
    async (qqTool, adapter, replyWithText, fail, text, instruction) => {
      const gate = Promise.withResolvers(), failure = new Error('delivery-failed')
      const signal = new AbortController().signal, result = { adapter, messageId: 'delivered' }
      const args = { text, speechInstruction: instruction, ...(replyWithText === undefined ? {} : { replyWithText }) }
      const original = { ...args }
      let definition, sent, concluded = 0
      const target = { register(tool) { definition = tool; return () => {} } }
      registerSpeak({}, async (request, exec) => {
        sent = { request, exec }
        await gate.promise
        return result
      }, qqTool, target)
      const exec = { signal, concludeTurn() { concluded += 1 } }
      const executing = definition.execute(args, exec)
      const outcome = executing.then(value => ({ value }), error => ({ error }))
      assert.deepEqual(sent.request, { text, speechInstruction: instruction, signal })
      assert.equal(sent.exec, exec)
      assert.equal(concluded, 0, 'the turn must remain open while delivery is pending')
      if (fail) gate.reject(failure)
      else gate.resolve()
      const settled = await outcome
      if (fail) assert.equal(settled.error, failure)
      else assert.equal(settled.value, result)
      assert.equal(concluded, !fail && adapter === 'qqbot' && replyWithText !== true ? 1 : 0)
      assert.deepEqual(args, original)
      assert.deepEqual(definition.output.render(args, result), adapter === 'qqbot' ? [] : [{ type: 'text', text: JSON.stringify(result) }])
    },
  ), { seed: SEED, numRuns: 300 })
})

test('invalid speech requests never start a delivery or conclude a turn', async () => {
  await fc.assert(fc.asyncProperty(
    fc.constantFrom(null, undefined, false, 1, {}, { text: null }, { text: 1 }, { text: [] }), fc.boolean(),
    async (args, qqTool) => {
      let definition, sends = 0, concluded = 0
      registerSpeak({}, async () => { sends += 1; return { adapter: 'qqbot' } }, qqTool,
        { register(tool) { definition = tool; return () => {} } })
      await assert.rejects(definition.execute(args, { signal: new AbortController().signal, concludeTurn() { concluded += 1 } }), { code: 'text-required' })
      assert.equal(sends, 0)
      assert.equal(concluded, 0)
    },
  ), { seed: SEED + 1, numRuns: 80 })
})

test('generated QQ admission changes route speech without retrying a failed delivery elsewhere', async () => {
  const steps = fc.array(fc.record({
    bridge: fc.boolean(), admitted: fc.boolean(), fail: fc.boolean(),
    replyWithText: fc.boolean(), agent: fc.integer({ min: 0, max: 1 }),
    text: fc.string({ minLength: 1, maxLength: 30 }),
  }), { minLength: 1, maxLength: 12 })
  await fc.assert(fc.asyncProperty(fc.constantFrom('file', 'qqbot', 'conversation'), steps, async (configured, actions) => {
    const qq = configured === 'qqbot'
    const directAdapter = configured === 'conversation' ? 'file' : configured
    const agents = Array.from({ length: 2 }, () => ({ id: `route-test-${randomUUID()}`, session: { header: {} } }))
    const tools = new Map(), attempts = []
    const error = new Error('delivery failed')
    let current, dispose
    const bridge = {
      admitted: agent => { assert.equal(agent, agents[current.agent]); return current.admitted },
      async say(agent, request) {
        attempts.push({ route: 'bridge', agent, request })
        if (current.fail) throw error
        return { adapter: 'qqbot', messageId: 'bridge-result' }
      },
    }
    const ctx = {
      speechSynthesis: {
        hasDelivery: () => true,
        isAutomaticDeliveryEnabled: () => false,
        async deliver(request, adapter, context) {
          attempts.push({ route: 'direct', agent: context.agent, request, adapter, signal: context.signal })
          if (current.fail) throw error
          return { adapter, messageId: 'direct-result' }
        },
      },
      tools: { register(definition) { tools.set(definition.name, definition); return () => {} } },
      agents: { get: () => undefined },
      get: name => name === 'qqbotSpeech' && current?.bridge ? bridge : undefined,
      on: () => () => {},
      effect: start => { dispose = start() },
      emit() {},
      logger: { warn() {} },
    }
    apply(ctx, { delivery: configured, defaultMode: 'manual', maxAutoCharacters: 0, maxDurationMs: 0 })
    try {
      const speak = tools.get('speak')
      assert.ok(speak)
      for (const step of actions) {
        current = step
        const signal = new AbortController().signal
        const agent = agents[step.agent]
        const route = step.bridge && (qq || step.admitted) ? 'bridge' : 'direct'
        const before = attempts.length
        let concluded = 0
        const exec = { agent, signal, concludeTurn: () => { concluded++ } }
        const running = speak.execute({ text: step.text, replyWithText: step.replyWithText }, exec)
        if (step.fail) await assert.rejects(running, value => value === error)
        else {
          const result = await running
          assert.equal(result.adapter, route === 'bridge' ? 'qqbot' : directAdapter)
        }
        assert.equal(attempts.length, before + 1, 'failure must not retry through a different delivery')
        const sent = attempts.at(-1)
        assert.equal(sent.route, route)
        assert.equal(sent.agent, agent)
        assert.equal(sent.request.text, step.text)
        assert.equal(Object.hasOwn(sent.request, 'replyWithText'), false)
        if (route === 'bridge') assert.equal(sent.request.signal, signal)
        else { assert.equal(sent.adapter, directAdapter); assert.equal(sent.signal.aborted, false) }
        assert.equal(concluded, !step.fail && (route === 'bridge' || directAdapter === 'qqbot') && !step.replyWithText ? 1 : 0)
      }
    } finally { await dispose() }
  }), { seed: 0x5c6e788, numRuns: 150 })
})
