import assert from 'node:assert/strict'
import test from 'node:test'
import { assertSupportedJsonSchema, projectToolSchema } from '@deepseek-ai/dsh-tools'
import { jsonSchemaToTs } from '@deepseek-ai/dsh-tool-registry-ptc'
import './support/host-fixtures.mjs'

const { apply: applySpeech } = await import('../src/speech-agent.ts')
const { registerStudioTools, STUDIO_TOOL_NAMES } = await import('../src/studio-agent.ts')
const { loadStudioDirectorPrompt } = await import('../src/host/studio-director-command.ts')
const { registerCallTool } = await import('../src/host/voice-call-routes.ts')
const { registerQqbotSpeech } = await import('../src/host/qqbot-speech.ts')
const { registerQqbotCompanionTools, registerQqbotMemeTool } = await import('../src/qqbot-agent.ts')

// Collect unscoped definitions, including tools normally gated on an active QQ turn.
function collectTools() {
  const definitions = []
  const ctx = {
    tools: {
      register(tool) { definitions.push(tool) },
      include(registry) { definitions.push(...registry.getAll()) },
      get() {},
    },
    speechSynthesis: {}, get() {}, provide() {}, on() {}, effect() {}, inject() {},
  }
  registerCallTool(ctx, {})
  applySpeech(ctx, { delivery: 'file' })
  registerStudioTools(ctx)
  registerQqbotSpeech(ctx, {})
  registerQqbotCompanionTools(ctx)
  registerQqbotMemeTool(ctx)
  return definitions
}

const tools = collectTools()
test('all 13 public tool names are namespaced, with separate desktop and QQ speak definitions', () => {
  const names = tools.map(tool => tool.name)
  assert.deepEqual(names.sort(), [
    'vs_tts_call', 'vs_tts_synthesize', 'vs_tts_speech_mode', 'vs_tts_speak', 'vs_tts_speak',
    'vs_tts_inspect', 'vs_tts_save_role', 'vs_tts_save_script', 'vs_tts_import_script', 'vs_tts_task_control',
    'vs_tts_qqbot_voice', 'vs_tts_qqbot_memory', 'vs_tts_qqbot_search_meme', 'vs_tts_qqbot_send_meme',
  ].sort())
  const director = loadStudioDirectorPrompt()
  assert.equal(STUDIO_TOOL_NAMES.length, 5)
  for (const name of STUDIO_TOOL_NAMES) {
    assert.ok(names.includes(name), name)
    assert.ok(director.includes(name), name)
  }
})

test('the QQ relay detects an existing vs_tts_speak behind run_code and ignores an unrelated speak', () => {
  for (const existing of ['vs_tts_speak', 'speak']) {
    const included = []
    const ctx = {
      tools: {
        getRegistration: name => name === existing ? { name } : undefined,
        get: name => name === 'run_code' ? { name } : undefined,
        include: registry => included.push(...registry.getAll().map(tool => tool.name)),
      },
      speechSynthesis: {}, get() {}, provide() {}, on() {}, effect() {}, inject() {},
    }
    registerQqbotSpeech(ctx, {})
    assert.equal(included.includes('vs_tts_speak'), existing !== 'vs_tts_speak')
    assert.ok(included.includes('vs_tts_qqbot_voice'))
  }
})

for (const tool of tools) {
  const variant = tool.name === 'vs_tts_speak' && !tool.parameters.properties.voiceRate ? ' (QQ)' : ''
  test(`DSH can render ${tool.name}${variant} parameters and result in run_code`, () => {
    const { parameters } = projectToolSchema(tool, true)
    for (const schema of [parameters, tool.output.schema]) {
      assertSupportedJsonSchema(schema)
      assert.notEqual(jsonSchemaToTs(schema), 'unknown')
    }
  })
}

test('vs_tts_call exposes the required reason and optional controls to the model', () => {
  const signature = jsonSchemaToTs(tools.find(tool => tool.name === 'vs_tts_call').parameters)
  assert.match(signature, /reason: string;/)
  assert.match(signature, /opening\?: string;/)
  assert.match(signature, /timeout\?: number;/)
  assert.match(signature, /mode\?: "ring" \| "notify";/)
})
