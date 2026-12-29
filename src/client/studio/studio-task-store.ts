import { useSyncExternalStore } from 'react'
import { TTS_DESKTOP_WRITE_HEADER, TTS_STUDIO_AUDIO_ROUTE, TTS_STUDIO_EVENTS_ROUTE, TTS_STUDIO_STATE_ROUTE, TTS_STUDIO_TASKS_ROUTE } from '../../constants.js'
import { STUDIO_MAX_STORAGE_BYTES, type StudioSnapshot, type StudioTask } from '../../types/studio.js'
import { hostRoute } from '../host-route.js'
import type { LocaleKey, Translate } from '../localization.js'
import { mergeStudioProgress } from './studio-progress.js'

export interface StudioClientView extends StudioSnapshot { status: 'loading' | 'ready' | 'demo' | 'error'; errorCode: string | null }
const STUDIO_LINE_ERROR_KEYS: Record<string, LocaleKey> = {
  'text-too-long': 'studio.error.lineTooLong', 'studio-line-limit-exceeded': 'studio.error.tooManyLines', 'invalid-role-name': 'studio.error.invalidSpeaker',
}
const STUDIO_ERROR_KEYS: Record<string, LocaleKey> = {
  'studio-role-in-use': 'studio.error.roleInUse', 'studio-role-not-found': 'studio.error.missingRole', 'studio-role-disabled': 'studio.error.roleDisabled',
  'studio-storage-limit-exceeded': 'studio.error.storageFull', 'studio-storage-write-failed': 'studio.error.storageWrite', 'studio-store-busy': 'studio.error.storeBusy',
  'studio-store-corrupt': 'studio.error.storeCorrupt', 'studio-title-required': 'studio.error.titleRequired', 'studio-lines-required': 'studio.error.linesRequired',
  'studio-task-limit-exceeded': 'studio.error.taskLimit', 'tts-timeout': 'studio.error.timeout', 'rate-limited': 'studio.error.rateLimited', 'api-key-rejected': 'studio.error.keyRejected',
  'api-key-required': 'studio.error.keyRejected', 'external-provider-not-ready': 'studio.error.engineUnavailable', 'external-provider-unavailable': 'studio.error.engineUnavailable',
  'moss-disabled': 'studio.error.engineUnavailable',
}
let state: StudioClientView = { revision: 0, roles: [], scripts: [], tasks: [], storageBytes: 0, maxStorageBytes: STUDIO_MAX_STORAGE_BYTES, status: 'loading', errorCode: null }
const listeners = new Set<() => void>()
let eventSource: EventSource | null = null
let stateRequest: AbortController | null = null
let retryTimer: ReturnType<typeof setTimeout> | undefined
const emit = (): void => { for (const listener of listeners) listener() }
function applyHostSnapshot(snap: StudioSnapshot): void {
  if (state.instanceId === snap.instanceId && snap.revision < state.revision) return
  state = { ...snap, status: 'ready', errorCode: null }
  emit()
}

type TaskAction = 'pause' | 'resume' | 'cancel' | 'retry-line'
type DemoTaskAction = (action: TaskAction, taskId: string, lineIndex?: number) => Promise<StudioTask>
let demoAction: DemoTaskAction | undefined

// The preview installs its demo driver. The overview never needs the script editor or its presets.
export function publishDemoSnapshot(snapshot: StudioSnapshot, taskAction: DemoTaskAction): void {
  demoAction = taskAction
  state = { ...snapshot, status: 'demo', errorCode: null }
  emit()
}

function scheduleRefresh(): void {
  if (listeners.size === 0 || retryTimer !== undefined) return
  retryTimer = setTimeout(() => {
    retryTimer = undefined
    void refreshStudioState()
  }, 2500)
}
function disconnect(): void {
  clearTimeout(retryTimer)
  retryTimer = undefined
  stateRequest?.abort()
  stateRequest = null
  const source = eventSource
  eventSource = null
  source?.close()
}
function studioSnapshot(value: unknown): StudioSnapshot {
  const snap = value as Partial<StudioSnapshot> | null
  if (!snap || !Array.isArray(snap.roles) || !Array.isArray(snap.scripts) || !Array.isArray(snap.tasks) || typeof snap.storageBytes !== 'number' || typeof snap.maxStorageBytes !== 'number' || !Number.isSafeInteger(snap.revision)) { throw new StudioRequestError('studio-unavailable') }
  return snap as StudioSnapshot
}
function connectionFailed(code = 'studio-unavailable'): void {
  state = { ...state, status: 'error', errorCode: code }
  emit()
  scheduleRefresh()
}
function connectEvents(): void {
  if (listeners.size === 0 || eventSource !== null) return
  if (typeof EventSource === 'undefined') {
    scheduleRefresh()
    return
  }
  try {
    const query = new URLSearchParams({ progress: '1', instance: state.instanceId ?? '', revision: String(state.revision) })
    const source = new EventSource(`${hostRoute(TTS_STUDIO_EVENTS_ROUTE)}?${query}`)
    eventSource = source
    source.onmessage = event => {
      if (eventSource !== source) return
      try {
        const value = JSON.parse(event.data)
        const next = 'progress' in value ? mergeStudioProgress(state, value) : studioSnapshot(value)
        if (next !== state || state.status !== 'ready') applyHostSnapshot(next)
        clearTimeout(retryTimer)
        retryTimer = undefined
      } catch { void refreshStudioState() }
    }
    source.onerror = () => {
      if (eventSource !== source) return
      if (source.readyState === EventSource.CLOSED) eventSource = null
      connectionFailed()
    }
  } catch { scheduleRefresh() }
}
export async function refreshStudioState(): Promise<void> {
  if (state.status === 'demo' || stateRequest !== null || typeof fetch === 'undefined') return
  clearTimeout(retryTimer)
  retryTimer = undefined
  const controller = new AbortController()
  stateRequest = controller
  try {
    const response = await fetch(hostRoute(TTS_STUDIO_STATE_ROUTE), { headers: { accept: 'application/json' }, signal: controller.signal })
    const payload: unknown = await response.json()
    if (!response.ok) throw StudioRequestError.fromResponse(payload, 'studio-unavailable')
    if (controller.signal.aborted) return
    applyHostSnapshot(studioSnapshot(payload))
    connectEvents()
  } catch (error) { if (!controller.signal.aborted) connectionFailed(error instanceof StudioRequestError ? error.message : undefined) } finally { if (stateRequest === controller) stateRequest = null }
}
export class StudioRequestError extends Error {
  constructor(code: string, readonly lineNumber?: number) { super(code) }
  static fromResponse(value: unknown, fallback = 'studio-operation-failed'): StudioRequestError {
    const payload = value as { error?: unknown; lineNumber?: unknown } | null
    return new StudioRequestError( typeof payload?.error === 'string' ? payload.error : fallback, typeof payload?.lineNumber === 'number' ? payload.lineNumber : undefined)
  }
}
export function studioTaskErrorMessage(error: unknown, t: Translate): string {
  const code = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const line = error instanceof StudioRequestError ? error.lineNumber : undefined
  if (line !== undefined && STUDIO_LINE_ERROR_KEYS[code]) return t(STUDIO_LINE_ERROR_KEYS[code]!).replace('{line}', String(line))
  return t(STUDIO_ERROR_KEYS[code] ?? 'studio.error.failed')
}
async function studioFetch<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const payload = await response.json().catch(() => ({})) as T & { state?: StudioSnapshot }
  if (!response.ok) throw StudioRequestError.fromResponse(payload)
  if (payload?.state) applyHostSnapshot(payload.state)
  return payload
}
export function writeStudioJson<T>(route: string, body: unknown, method: 'POST' | 'PATCH' = 'POST'): Promise<T> {
  return studioFetch<T>(hostRoute(route), { method, headers: { 'content-type': 'application/json', accept: 'application/json', [TTS_DESKTOP_WRITE_HEADER]: '1' }, body: JSON.stringify(body) })
}
export const deleteStudioQuery = (route: string, id: string): Promise<void> => studioFetch<void>(
  `${hostRoute(route)}?id=${encodeURIComponent(id)}`,
  { method: 'DELETE', headers: { accept: 'application/json', [TTS_DESKTOP_WRITE_HEADER]: '1' } },
)
export const studioTasks = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    if (listeners.size === 1) void refreshStudioState()
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0) disconnect()
    }
  },
  getSnapshot: (): StudioClientView => state,
  audioUrl(taskId: string, download = false): string {
    if (state.status === 'demo') return hostRoute('/plugins/xiaomi-mimo-tts/preview-audio/hello.mp3')
    return `${hostRoute(TTS_STUDIO_AUDIO_ROUTE)}?taskId=${encodeURIComponent(taskId)}${download ? '&download=1' : ''}`
  },
  async taskAction(action: TaskAction, taskId: string, lineIndex?: number): Promise<StudioTask> {
    if (state.status === 'demo' && demoAction) return demoAction(action, taskId, lineIndex)
    const result = await writeStudioJson<{ task: StudioTask }>(TTS_STUDIO_TASKS_ROUTE, {
      action, taskId, ...(lineIndex === undefined ? {} : { lineIndex }),
    })
    return result.task
  },
}

export function useStudioState(): StudioClientView {
  return useSyncExternalStore(studioTasks.subscribe, studioTasks.getSnapshot, studioTasks.getSnapshot)
}
