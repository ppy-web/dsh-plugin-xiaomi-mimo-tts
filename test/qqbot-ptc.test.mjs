import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import Projections from '@deepseek-ai/dsh-session-projection'
import ToolsService from '@deepseek-ai/dsh-tools'
import { PtcToolRegistry } from '@deepseek-ai/dsh-tool-registry-ptc'
import PtcRuntime from '@deepseek-ai/dsh-ptc-runtime'
import { createScope } from '@deepseek-ai/dsh-scope'
import { createQqbotSpeechDelivery } from '../lib/qqbot.js'
import * as qqAgent from '../lib/qqbot-agent.js'
import { createDetachedSession } from './helpers/session-fixtures.mjs'

class TestRuntime extends PtcRuntime {
  language = 'typescript'
  isolation = 'test'
  programFormat = 'function-body'
  resolve(request) { return { ...request, cwd: request.cwd ?? process.cwd(), timeoutMs: 120000 } }
  async run(request) {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
    try {
      await new AsyncFunction('tools', request.program)(request.bindings[0].functions)
      request.signal.throwIfAborted()
      return { output: [] }
    } catch (error) {
      return { output: [], error: { kind: request.signal.aborted ? 'abort' : 'exception', message: error.message } }
    }
  }
}

async function setup(t, send) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-ptc-qq-'))
  const ctx = new Context()
  ctx.provide('systemPrompt', { tools() {} })
  ctx.provide('workingDirectory', { async ensure() { return directory } })
  await ctx.plugin(Projections).await()
  await ctx.plugin(ToolsService).await()
  await ctx.plugin(TestRuntime).await()
  const ptc = new PtcToolRegistry(ctx, { name: 'run_code' })
  ctx.tools.setRoot(ptc)
  const session = createDetachedSession('qq-agent')
  const agent = { id: session.id, session }
  const scope = createScope(ctx, agent)
  agent.ctx = scope.ctx
  let scoped
  await scope.ctx.inject(['tools'], child => { scoped = child })
  ctx.tools.register({
    name: 'qqbot_send_file', description: 'QQ test sender',
    parameters: { type: 'object', properties: { file_path: { type: 'string' } }, required: ['file_path'], additionalProperties: false },
    output: { schema: { type: 'object', additionalProperties: true }, render: () => [] },
    execute: send,
  })
  t.after(async () => { await scope.dispose(); await ctx.fiber.dispose(); await rm(directory, { recursive: true, force: true }) })
  const audio = { data: Buffer.from('\x02#!SILK_V3audio'), text: 'hello', format: 'silk', provider: 'xiaomi', contentType: 'audio/silk', durationMs: 100 }
  return { ctx, scoped, agent, directory, audio, adapter: createQqbotSpeechDelivery(ctx, directory) }
}

test('PTC sends through its registered binding, preserves QQ isolation and removes the artifact', async t => {
  let sent = 0
  const run = await setup(t, async (args, exec) => {
    assert.equal(exec.agent, run.agent)
    assert.deepEqual(await readFile(args.file_path), run.audio.data)
    sent++
    return { messageId: 'ptc-message', target: 'c2c:current-peer' }
  })
  await run.agent.ctx.plugin(qqAgent).await()
  const signal = new AbortController().signal
  assert.equal(run.ctx.tools.get('qqbot_send_file', run.agent), undefined)
  assert.equal(run.adapter.conversation.supports(run.agent, signal), true)
  assert.deepEqual(await run.adapter.send(run.audio, { agent: run.agent, signal }), { adapter: 'qqbot', messageId: 'ptc-message', target: 'c2c:current-peer' })
  assert.equal(sent, 1)
  assert.deepEqual(await readdir(run.directory), [])
  const denied = await run.ctx.tools.execute({ calls: [{ type: 'tool-call', id: 'model-program', name: 'run_code', arguments: JSON.stringify({ code: 'await tools.qqbot_send_file({file_path:"untrusted"})', description: 'test' }) }], agent: run.agent, signal })
  assert.equal(denied.results[0].result.isError, true)
  assert.equal(sent, 1, 'the generated delivery must not grant model programs workspace access')
})

test('PTC sender restrictions and route changes fail without delivering or leaving files', async t => {
  let sent = 0
  const run = await setup(t, async () => { sent++; return {} })
  const signal = new AbortController().signal
  const off = run.scoped.tools.restrict({ deny: ['qqbot_send_file'] })
  await assert.rejects(run.adapter.send(run.audio, { agent: run.agent, signal }), { code: 'qqbot-send-failed' })
  off()
  let checked = 0
  await assert.rejects(run.adapter.send(run.audio, { agent: run.agent, signal, async validateRoute() {
    if (++checked > 1) throw new Error('route changed')
  } }), { code: 'qqbot-send-failed' })
  assert.equal(sent, 0)
  assert.deepEqual(await readdir(run.directory), [])
})

test('cancellation aborts the nested PTC sender and cleanup waits for it', async t => {
  const started = Promise.withResolvers()
  let active = false
  const run = await setup(t, async (_args, exec) => {
    active = true
    started.resolve(exec.signal)
    try { await new Promise(resolve => exec.signal.addEventListener('abort', resolve, { once: true })); exec.signal.throwIfAborted() }
    finally { active = false }
  })
  const controller = new AbortController()
  const rejected = assert.rejects(run.adapter.send(run.audio, { agent: run.agent, signal: controller.signal }), { code: 'qqbot-send-failed' })
  const signal = await started.promise
  controller.abort()
  await rejected
  assert.equal(signal.aborted, true)
  assert.equal(active, false)
  assert.deepEqual(await readdir(run.directory), [])
})
