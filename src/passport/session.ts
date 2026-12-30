import type { Context } from '@deepseek-ai/cordis'
import type { AgentHandle } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { prepareSpeechData, SPEECH_DATA_ROOT } from '../host/speech-data.js'
import { writeAtomicJson } from '../host/atomic-json.js'
import { DEFAULT_PASSPORT_SETTINGS as defaults } from '../types/passport.js'

export async function listPassportPresets(registry: Context['agentPresets'], configured: string) {
  const presets = (await registry.list()).map(({ id, name, broken }) => ({ id, name, unavailable: !!broken }))
  // The registry lists declarations only. Keep a saved alias selectable while its target exists.
  if (configured && !presets.some(row => row.id === configured)) {
    const resolved = await registry.resolve(configured).catch(() => undefined)
    const target = presets.find(row => row.id === resolved?.id)
    if (target && resolved && !resolved.broken) presets.push({ ...target, id: configured, name: target.name || target.id })
  }
  return presets
}

interface SessionIdentity { sessionId: string; preset: string; revision?: string }
export class PassportSessionStore {
  readonly path: string
  constructor(namespace: string, private readonly directory = join(SPEECH_DATA_ROOT, 'passport')) {
    this.path = join(directory, `${createHash('sha256').update(namespace).digest('hex')}.json`)
  }
  async load(): Promise<SessionIdentity | undefined> {
    await prepareSpeechData(this.directory)
    let text: string; try { text = await readFile(this.path, 'utf8') } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error }
    let value: Partial<SessionIdentity> | null
    try { value = JSON.parse(text) as Partial<SessionIdentity> | null } catch (error) {
      throw new Error('passport-invalid-session-state', { cause: error })
    }
    if (!value || typeof value.sessionId !== 'string' || !/^passport-[a-f0-9-]{36}$/u.test(value.sessionId) || typeof value.preset !== 'string' || !value.preset
      || (value.revision !== undefined && (typeof value.revision !== 'string' || value.revision.length > 128))) throw new Error('passport-invalid-session-state')
    return { sessionId: value.sessionId, preset: value.preset, ...(value.revision === undefined ? {} : { revision: value.revision }) }
  }
  async save(value: SessionIdentity): Promise<void> {
    await prepareSpeechData(this.directory)
    await writeAtomicJson(this.directory, this.path, value)
  }
}
export class PassportSession {
  private handle: AgentHandle | undefined; private pending: Promise<AgentHandle> | undefined; private readonly lifetime = new AbortController()
  constructor(private readonly ctx: Context, private readonly preset = defaults.agentPreset, private readonly cwd = defaults.cwd, private readonly store = new PassportSessionStore(
    `${ctx.get('loader')?.config.baseUrl ?? resolve(process.cwd())}\n${ctx.get('loader')?.locate(ctx.fiber) ?? 'passport'}`,
  ), private readonly revision = '') {}
  get agent() { return this.handle?.agent }
  acquire(): Promise<AgentHandle> { this.lifetime.signal.throwIfAborted(); return this.pending ??= this.open().catch(error => { this.pending = undefined; throw error }) }
  private async open(): Promise<AgentHandle> {
    const saved = await this.store.load()
    const identity = (saved?.revision ?? '') === this.revision ? saved : undefined; let preset: { id: string; broken?: string }
    try { preset = await this.ctx.agentPresets.resolve(identity?.preset || this.preset || undefined) } catch { throw new Error('passport-preset-unavailable') }
    if (preset.broken) throw new Error('passport-preset-unavailable')
    if (identity && this.preset && this.preset !== identity.preset && this.preset !== preset.id) {
      const configured = await this.ctx.agentPresets.resolve(this.preset).catch(() => undefined)
      if (!configured || configured.broken || configured.id !== preset.id) throw new Error('passport-preset-changed')
    }
    await using lease = await this.ctx.agentPresets.acquireScope(preset.id); void lease
    const options = { signal: this.lifetime.signal, agentOptions: this.agentOptions(), setup: async (agentCtx: Context) => { await this.ctx.agentPresets.mount(agentCtx, preset.id) } }
    let workspace: string | undefined
    if (!identity) {
      const path = /^~[/\\]/u.test(this.cwd) ? join(homedir(), this.cwd.slice(2)) : this.cwd || process.cwd(); workspace = resolve(path); this.lifetime.signal.throwIfAborted()
      await prepareSpeechData(workspace)
      await mkdir(workspace, { recursive: true }); this.lifetime.signal.throwIfAborted(); workspace = await realpath(workspace).catch(() => workspace); this.lifetime.signal.throwIfAborted()
    }
    const handle = identity
      ? await this.ctx.agents.resume({ ...options, resumeSessionId: identity.sessionId as AgentHandle['agent']['id'] })
      : await this.ctx.agents.create({ ...options, sessionId: `passport-${randomUUID()}` as AgentHandle['agent']['id'], meta: { agentPreset: preset.id, cwd: workspace! } })
    this.handle = handle
    try {
      this.lifetime.signal.throwIfAborted(); await handle.agent.whenIdle(); this.lifetime.signal.throwIfAborted()
      if (!identity) await this.store.save({ sessionId: handle.agent.id, preset: preset.id, ...(this.revision ? { revision: this.revision } : {}) }); return handle
    } catch (error) { this.handle = undefined; await handle.dispose(); throw error }
  }
  private agentOptions() {
    const defaults = this.ctx.agentDefaultModel
    return {
      get provider() { return defaults.currentSelection().provider }, get model() { return defaults.currentSelection().model },
      get reasoningEffort() { return defaults.currentSelection().reasoningEffort },
    }
  }
  submit(text: string): void {
    if (!this.handle) throw new Error('passport-session-unavailable'); this.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  }
  cancel(): void { this.handle?.agent.cancel({ kind: 'user' }) }
  async dispose(): Promise<void> { this.lifetime.abort(); this.cancel(); const handle = await this.pending?.catch(() => undefined); await handle?.dispose(); this.handle = undefined }
}
