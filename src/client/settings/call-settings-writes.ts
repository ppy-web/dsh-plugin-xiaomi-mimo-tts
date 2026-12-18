import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../../types/settings.js'
import type { CallPreferences, CallSettings } from '../../types/voice-call.js'
import { inheritDefault, resolvedSettingsSnapshot, settingsSliceEqual } from './scope.js'

/** 连续修改通话设置时合并写入宿主的防抖时长（毫秒）。 */
export const CALL_SETTINGS_WRITE_DELAY_MS = 300

type CallSettingsValues = CallSettings & Pick<CallPreferences, 'voiceCallRingtone'>

type CallSettingsWriteOp<K extends keyof CallSettingsValues = keyof CallSettingsValues> = {
  op: 'set'
  path: [K]
  value: CallSettingsValues[K]
}

export interface CallSettingsWriteSnapshot {
  patch: Partial<CallSettingsValues>
  pending: boolean
  failed: boolean
}

export interface CallSettingsWrites {
  getSnapshot(): CallSettingsWriteSnapshot
  subscribe(listener: () => void): () => void
  set<K extends keyof CallSettingsValues>(key: K, value: CallSettingsValues[K], delay?: number): void
  flush(): Promise<void>
}

function isWritable(snapshot: ConfigFormSnapshot<TtsSettings>): boolean {
  return snapshot.status === 'ready' && snapshot.writable
}

/** 创建带乐观更新与后台防抖合并能力的通话设置写入器；写入失败时自动清空补丁以回滚到宿主值。 */
export function createCallSettingsWrites(
  scope: Pick<ConfigForm<TtsSettings>, 'getSnapshot' | 'mutate'>,
  defaultDelay = CALL_SETTINGS_WRITE_DELAY_MS,
): CallSettingsWrites {
  const listeners = new Set<() => void>()
  const queued = new Map<keyof CallSettingsValues, CallSettingsWriteOp>()
  let inFlight: CallSettingsWriteOp[] | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let failed = false
  let snapshot: CallSettingsWriteSnapshot = { patch: {}, pending: false, failed: false }

  const publish = (): void => {
    const patch: Partial<CallSettingsValues> = {}
    const target = patch as Record<keyof CallSettingsValues, CallSettingsValues[keyof CallSettingsValues]>
    for (const op of inFlight ?? []) target[op.path[0]] = op.value
    for (const op of queued.values()) target[op.path[0]] = op.value
    const pending = inFlight !== undefined || queued.size > 0
    if (pending === snapshot.pending && failed === snapshot.failed && settingsSliceEqual(patch, snapshot.patch)) return
    snapshot = { patch, pending, failed }
    for (const listener of listeners) listener()
  }

  const onPageHide = (): void => { void flush() }
  const setPageHide = (active: boolean): void => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
    if (active) window.addEventListener('pagehide', onPageHide, { once: true })
    else window.removeEventListener('pagehide', onPageHide)
  }

  const clearTimer = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    setPageHide(false)
  }

  const flush = async (): Promise<void> => {
    clearTimer()
    if (inFlight !== undefined || queued.size === 0) return
    const current = scope.getSnapshot()
    if (!isWritable(current)) {
      if (current.status === 'ready' && !current.writable) {
        queued.clear()
        failed = true
        publish()
      }
      return
    }
    const resolved = resolvedSettingsSnapshot(current)
    const ops = [...queued.values()].filter(op => !Object.is(resolved[op.path[0]], op.value))
    queued.clear()
    if (ops.length === 0) {
      failed = false
      publish()
      return
    }
    inFlight = ops
    publish()
    try {
      failed = !await scope.mutate(ops.map(op => inheritDefault(current.base, op)))
    } catch {
      failed = true
    } finally {
      inFlight = undefined
      publish()
      if (queued.size > 0 && timer === undefined) void flush()
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set<K extends keyof CallSettingsValues>(key: K, value: CallSettingsValues[K], delay = defaultDelay): void {
      const current = scope.getSnapshot()
      if (!isWritable(current)) return
      const resolved = resolvedSettingsSnapshot(current)
      const flyingSameKey = inFlight?.some(op => op.path[0] === key) ?? false
      // 尚未发出的改动如果被点回宿主当前值，直接撤回队列项，省掉一次无效写盘。
      if (!flyingSameKey && Object.is(resolved[key], value)) {
        queued.delete(key)
        if (queued.size === 0) clearTimer()
      } else {
        queued.set(key, { op: 'set', path: [key], value })
        if (delay <= 0) {
          failed = false
          publish()
          void flush()
          return
        }
        clearTimer()
        setPageHide(true)
        timer = setTimeout(() => { void flush() }, delay)
      }
      failed = false
      publish()
    },
    flush,
  }
}

const sharedWrites = new WeakMap<ConfigForm<TtsSettings>, CallSettingsWrites>()

/** 按 ConfigForm 实例共享同一写入队列，避免通话窗、设置面板与来电浮层之间出现状态闪烁。 */
export function getCallSettingsWrites(scope: ConfigForm<TtsSettings>): CallSettingsWrites {
  let writes = sharedWrites.get(scope)
  if (writes === undefined) {
    writes = createCallSettingsWrites(scope)
    sharedWrites.set(scope, writes)
  }
  return writes
}
