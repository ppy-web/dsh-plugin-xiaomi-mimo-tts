import type { Context } from '@deepseek-ai/cordis'
import type { ISessions, SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SnapshotSource } from '../plugin-activity.js'
export interface ObservedTurn { sessionId: string | null; turn: number | null; duringRun: boolean }
export class ObservedTurns implements SnapshotSource<ObservedTurn> {
  private snapshot: ObservedTurn = { sessionId: null, turn: null, duringRun: false }; private readonly listeners = new Set<() => void>(); getSnapshot = (): ObservedTurn => this.snapshot
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  start(ctx: Context, lockedSession?: SnapshotSource<string | null>): () => void {
    const sessions = (ctx as unknown as { readonly sessions: ISessions }).sessions; let watchedId: string | undefined; let watched: SessionBinding | undefined
    let stopBinding = (): void => {}; let retry: ReturnType<typeof setTimeout> | undefined; let generation = 0; let stopped = false
    const refresh = (): void => {
      if (stopped) return; const list = sessions.list.getSnapshot()
      const locked = lockedSession?.getSnapshot() ?? null
      const id = (locked ?? (list.phase === 'ready' ? Object.values(list.byId).find(row => (row.retainedBy.mainView ?? 0) > 0)?.id : undefined)) as Parameters<ISessions['binding']>[0] | undefined
      const binding = id === undefined || typeof sessions.binding !== 'function' ? undefined : sessions.binding(id); if (id === watchedId && binding === watched && (id === undefined || binding !== undefined)) return
      const token = ++generation; stopBinding(); stopBinding = () => {}; clearTimeout(retry); watchedId = undefined; watched = undefined; this.publish(null, null)
      if (stopped || token !== generation) return; if (id === undefined || typeof sessions.retainInfo !== 'function') return
      if (binding === undefined) { const info = sessions.retainInfo(id); const offPending = info.subscribe(refresh); stopBinding = offPending; retry = setTimeout(refresh, 25); return }
      const info = sessions.retainInfo(id); let openTurn: ReturnType<typeof ctx.uiConversation.binding>['openTurn']
      try { openTurn = ctx.uiConversation.binding(binding).openTurn } catch { const offPending = info.subscribe(refresh); stopBinding = offPending; retry = setTimeout(refresh, 25); return }
      let following = false; let highest: number | undefined; let stopTurn = (): void => {}
      const ready = (): boolean => sessions.binding(id) === binding && (info.getSnapshot().retainedFacets?.conversation ?? 0) > 0 && binding.session.getSnapshot().openState === 'open'
      const sync = (): void => {
        if (stopped || token !== generation) return; if (sessions.binding(id) !== binding) { refresh(); return } const next = ready(); if (next === following) return; following = next
        stopTurn(); stopTurn = () => {}; this.publish(id, null); if (!following) return; highest = openTurn.getSnapshot()
        stopTurn = openTurn.subscribe(() => {
          if (stopped || token !== generation || !following) return; if (!ready()) { sync(); return } const turn = openTurn.getSnapshot()
          if (turn !== undefined && (highest === undefined || turn > highest)) { highest = turn; this.publish(id, turn, binding.session.getSnapshot().running) }
        })
      }
      watchedId = id; watched = binding; const offInfo = info.subscribe(sync); const offSession = binding.session.subscribe(sync)
      stopBinding = () => { following = false; stopTurn(); offSession(); offInfo() }; sync()
    }
    const offList = sessions.list.subscribe(refresh); const offLock = lockedSession?.subscribe(refresh); refresh()
    return () => { if (stopped) return; stopped = true; generation += 1; clearTimeout(retry); offLock?.(); offList(); stopBinding(); this.publish(null, null) }
  }
  private publish(sessionId: string | null, turn: number | null, duringRun = false): void {
    if (this.snapshot.sessionId === sessionId && this.snapshot.turn === turn && this.snapshot.duringRun === duringRun) return; this.snapshot = { sessionId, turn, duringRun }
    for (const listener of this.listeners) listener()
  }
}
