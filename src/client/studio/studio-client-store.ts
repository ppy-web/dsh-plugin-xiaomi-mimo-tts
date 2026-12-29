import { TTS_STUDIO_ROLES_ROUTE, TTS_STUDIO_SCRIPTS_ROUTE, TTS_STUDIO_TASKS_ROUTE } from '../../constants.js'
import { STUDIO_DEFAULT_PAUSE_MS, STUDIO_MAX_STORAGE_BYTES, createBuiltinStudioRoles, pickStudioRoleColor } from '../../types/studio.js'
import type { StudioLineInput, StudioRole, StudioRoleInput, StudioScript, StudioScriptInput, StudioSnapshot, StudioTask } from '../../types/studio.js'
import { STUDIO_BUILTIN_CATALOG_VERSION, createBuiltinStudioScripts, migrateBuiltinStudioPresets } from '../../studio-presets.js'
import { materializeStudioScript, StudioScriptParseError } from '../../text/studio-script-parser.js'
import type { Translate } from '../localization.js'
import { deleteStudioQuery, publishDemoSnapshot, studioTasks, studioTaskErrorMessage, StudioRequestError, writeStudioJson } from './studio-task-store.js'

export { refreshStudioState, StudioRequestError, useStudioState, type StudioClientView } from './studio-task-store.js'

export function studioErrorMessage(error: unknown, t: Translate): string {
  const failure = error instanceof StudioScriptParseError ? new StudioRequestError(error.code, error.lineNumber) : error
  return studioTaskErrorMessage(failure, t)
}

const DEMO_STORAGE_KEY = 'dsh-xiaomi-tts:studio-demo-v2'
let demoSimTimer: number | null = null
function saveDemoSnapshot(snap: StudioSnapshot): void {
  if (typeof localStorage === 'undefined') return
  try { localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify({ ...snap, builtinCatalogVersion: STUDIO_BUILTIN_CATALOG_VERSION })) } catch { /* ignore */ }
}
function loadDemoSnapshot(): StudioSnapshot {
  if (typeof localStorage !== 'undefined') {
    try {
      const parsed = JSON.parse(localStorage.getItem(DEMO_STORAGE_KEY) ?? '') as Partial<StudioSnapshot> & { builtinCatalogVersion?: number }
      if (Array.isArray(parsed.roles) && Array.isArray(parsed.scripts) && Array.isArray(parsed.tasks)) {
        const prevVer = parsed.builtinCatalogVersion ?? 0
        const { roles, scripts } = prevVer < STUDIO_BUILTIN_CATALOG_VERSION
          ? migrateBuiltinStudioPresets(parsed.roles, parsed.scripts, prevVer)
          : { roles: parsed.roles, scripts: parsed.scripts }
        return { revision: (parsed.revision ?? 1) + 1, roles, scripts, tasks: parsed.tasks, storageBytes: parsed.storageBytes ?? 0, maxStorageBytes: STUDIO_MAX_STORAGE_BYTES }
      }
    } catch { /* use default */ }
  }
  const now = Date.now()
  const initial: StudioSnapshot = {
    revision: 1, roles: createBuiltinStudioRoles(now), scripts: createBuiltinStudioScripts(now), tasks: [], storageBytes: 0, maxStorageBytes: STUDIO_MAX_STORAGE_BYTES,
  }
  saveDemoSnapshot(initial)
  return initial
}
function applyDemoSnapshot(snap: StudioSnapshot): void {
  const next = { ...snap, revision: studioTasks.getSnapshot().revision + 1 }
  saveDemoSnapshot(next)
  publishDemoSnapshot(next, demoTaskAction)
}
export function enableStudioDemo(): void {
  if (studioTasks.getSnapshot().status === 'demo') return
  applyDemoSnapshot(loadDemoSnapshot())
  if (studioTasks.getSnapshot().tasks.some(task => task.status === 'queued' || task.status === 'running')) runDemoWorker()
}
function runDemoWorker(): void {
  if (typeof window === 'undefined' || demoSimTimer !== null) return
  const stopDemo = () => { if (demoSimTimer !== null) {
    window.clearInterval(demoSimTimer)
    demoSimTimer = null
  } }
  demoSimTimer = window.setInterval(() => {
    const state = studioTasks.getSnapshot()
    if (state.status !== 'demo') {
      stopDemo()
      return
    }
    const target = [...state.tasks].reverse().find(t => t.status === 'queued' || t.status === 'running')
    if (!target) {
      stopDemo()
      return
    }
    const tasks = structuredClone(state.tasks)
    const task = tasks.find(item => item.id === target.id)!
    task.status = 'running'
    const runningIdx = task.lines.findIndex(line => line.status === 'running')
    if (runningIdx >= 0) task.lines[runningIdx]!.status = 'completed'
    const nextPending = task.lines.find(line => line.status === 'pending')
    if (nextPending) {
      nextPending.status = 'running'
      task.completedLines = task.lines.filter(line => line.status === 'completed').length
      task.updatedAt = Date.now()
      applyDemoSnapshot({ ...state, tasks })
      return
    }
    let cursorMs = 0
    for (const line of task.lines) {
      const speechMs = Math.max(1200, Array.from(line.text).length * 180)
      line.startMs = cursorMs
      line.durationMs = speechMs
      cursorMs += speechMs + line.pauseAfterMs
      line.endMs = cursorMs
    }
    task.status = 'completed'
    task.completedLines = task.lines.length
    task.durationMs = cursorMs
    task.audioSize = Math.round((cursorMs / 1000) * 48000)
    task.completedAt = task.updatedAt = Date.now()
    applyDemoSnapshot({ ...state, tasks, storageBytes: tasks.reduce((s, item) => s + (item.audioSize ?? 0), 0) })
  }, 650)
}
const randomLocalId = (): string => typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
  ? crypto.randomUUID()
  : `id-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const normalizeDemoLines = (lines: readonly StudioLineInput[]) => lines.map(l => ({
  id: l.id ?? randomLocalId(), roleId: l.roleId, text: l.text, ...(l.speechInstruction ? { speechInstruction: l.speechInstruction } : {}),
  pauseAfterMs: l.pauseAfterMs ?? STUDIO_DEFAULT_PAUSE_MS,
}))

const demoTaskAction: typeof studioTasks.taskAction = async (action, taskId) => {
  const state = studioTasks.getSnapshot()
  const tasks = structuredClone(state.tasks)
  const task = tasks.find(item => item.id === taskId)
  if (!task) throw new StudioRequestError('studio-task-not-found')
  if (action === 'pause') task.status = 'paused'
  else if (action === 'cancel') task.status = 'canceled'
  else {
    task.status = 'queued'
    for (const line of task.lines) {
      if (line.status === 'failed' || line.status === 'running') line.status = 'pending'
    }
  }
  applyDemoSnapshot({ ...state, tasks })
  if (task.status === 'queued') runDemoWorker()
  return task
}

export const studioClient = {
  ...studioTasks,
  async saveRole(input: StudioRoleInput): Promise<StudioRole> {
    const state = studioTasks.getSnapshot()
    if (state.status !== 'demo') return (await writeStudioJson<{ role: StudioRole }>(TTS_STUDIO_ROLES_ROUTE, input)).role
    const now = Date.now(), roles = structuredClone(state.roles)
    const idx = input.id ? roles.findIndex(r => r.id === input.id) : -1, existing = roles[idx]
    const role: StudioRole = {
      id: existing?.id ?? input.id ?? randomLocalId(), name: input.name.trim() || '新角色', color: input.color ?? pickStudioRoleColor(roles.length), provider: input.provider, model: input.model ?? 'mimo-v2.5-tts', voice: input.voice ?? '冰糖', ...(input.voiceDesignPrompt ? { voiceDesignPrompt: input.voiceDesignPrompt } : {}),
      ...(input.speechInstruction ? { speechInstruction: input.speechInstruction } : {}), voiceRate: input.voiceRate ?? 1, ...(existing?.enabled !== undefined ? { enabled: existing.enabled } : {}), createdAt: existing?.createdAt ?? now, updatedAt: now,
    }
    if (idx >= 0) roles[idx] = role
    else roles.push(role)
    applyDemoSnapshot({ ...state, roles })
    return role
  },
  async setRoleEnabled(id: string, enabled: boolean): Promise<void> {
    const state = studioTasks.getSnapshot()
    if (state.status !== 'demo') {
      await writeStudioJson(TTS_STUDIO_ROLES_ROUTE, { id, enabled }, 'PATCH')
      return
    }
    const role = state.roles.find(item => item.id === id)
    if (!role) throw new StudioRequestError('studio-role-not-found')
    if ((role.enabled !== false) === enabled) return
    const updated = { ...role, enabled, updatedAt: Date.now() }
    applyDemoSnapshot({ ...state, roles: state.roles.map(item => item.id === id ? updated : item) })
  },
  async deleteRole(id: string): Promise<void> {
    const state = studioTasks.getSnapshot()
    if (state.status !== 'demo') {
      await deleteStudioQuery(TTS_STUDIO_ROLES_ROUTE, id)
      return
    }
    if (state.scripts.some(script => script.lines.some(line => line.roleId === id))) throw new StudioRequestError('studio-role-in-use')
    applyDemoSnapshot({ ...state, roles: state.roles.filter(r => r.id !== id) })
  },
  async saveScript(input: StudioScriptInput): Promise<StudioScript> {
    const state = studioTasks.getSnapshot()
    if (state.status !== 'demo') return (await writeStudioJson<{ script: StudioScript }>(TTS_STUDIO_SCRIPTS_ROUTE, input)).script
    const now = Date.now(), scripts = structuredClone(state.scripts)
    const idx = input.id ? scripts.findIndex(s => s.id === input.id) : -1
    const script: StudioScript = {
      id: idx >= 0 ? scripts[idx]!.id : (input.id ?? randomLocalId()), title: input.title.trim() || '未命名剧本', ...(input.description ? { description: input.description } : {}),
      lines: normalizeDemoLines(input.lines), createdAt: idx >= 0 ? scripts[idx]!.createdAt : now, updatedAt: now,
    }
    if (idx >= 0) scripts[idx] = script
    else scripts.unshift(script)
    applyDemoSnapshot({ ...state, scripts })
    return script
  },
  async importScript(input: { id?: string; title: string; description?: string; text: string; defaultNarratorName?: string }): Promise<{ script: StudioScript; createdRoles: StudioRole[] }> {
    const state = studioTasks.getSnapshot()
    if (state.status !== 'demo') return writeStudioJson(TTS_STUDIO_SCRIPTS_ROUTE, { kind: 'import', ...input })
    const now = Date.now()
    const materialized = materializeStudioScript(
      input.text, state.roles,
      (name, color) => ({ id: randomLocalId(), name, color, provider: 'xiaomi', model: 'mimo-v2.5-tts', voice: '冰糖', voiceRate: 1, createdAt: now, updatedAt: now }),
      randomLocalId, input.defaultNarratorName ?? '旁白',
    )
    applyDemoSnapshot({ ...state, roles: [...state.roles, ...materialized.createdRoles] })
    const script = await this.saveScript({
      ...(input.id ? { id: input.id } : {}), title: input.title, ...(input.description ? { description: input.description } : {}), lines: materialized.lines,
    })
    return { script, createdRoles: materialized.createdRoles }
  },
  async deleteScript(id: string): Promise<void> {
    const state = studioTasks.getSnapshot()
    if (state.status !== 'demo') {
      await deleteStudioQuery(TTS_STUDIO_SCRIPTS_ROUTE, id)
      return
    }
    applyDemoSnapshot({ ...state, scripts: state.scripts.filter(s => s.id !== id) })
  },
  async startTask(input: { scriptId?: string; title?: string; lines?: StudioLineInput[] }): Promise<StudioTask> {
    const state = studioTasks.getSnapshot()
    if (state.status !== 'demo') return (await writeStudioJson<{ task: StudioTask }>(TTS_STUDIO_TASKS_ROUTE, { action: 'start', ...input })).task
    const script = input.scriptId ? state.scripts.find(s => s.id === input.scriptId) : undefined
    const sourceLines = script?.lines ?? normalizeDemoLines(input.lines ?? [])
    const roleMap = new Map(state.roles.map(r => [r.id, r]))
    const now = Date.now()
    const task: StudioTask = {
      id: randomLocalId(), ...(script ? { scriptId: script.id } : {}), title: input.title ?? script?.title ?? '示例剧集', status: 'queued', createdAt: now, updatedAt: now, totalLines: sourceLines.length, completedLines: 0, failedLines: 0,
      lines: sourceLines.map(line => {
        const role = roleMap.get(line.roleId)
        if (!role) throw new StudioRequestError('studio-role-not-found')
        if (role.enabled === false) throw new StudioRequestError('studio-role-disabled')
        return {
          lineId: line.id, roleId: role.id, roleName: role.name, roleColor: role.color, provider: role.provider, model: role.model, voice: role.voice, voiceRate: role.voiceRate, text: line.text, ...(line.speechInstruction ? { speechInstruction: line.speechInstruction } : {}), pauseAfterMs: line.pauseAfterMs, status: 'pending',
        }
      }),
    }
    applyDemoSnapshot({ ...state, tasks: [task, ...state.tasks] })
    runDemoWorker()
    return task
  },
  async deleteTask(id: string): Promise<void> {
    const state = studioTasks.getSnapshot()
    if (state.status !== 'demo') {
      await deleteStudioQuery(TTS_STUDIO_TASKS_ROUTE, id)
      return
    }
    applyDemoSnapshot({ ...state, tasks: state.tasks.filter(t => t.id !== id) })
  },
}
