import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Translate } from '../localization.js'
import { briefText, type CollectorOptions } from './host-source.js'

export function observeSubagents(sessions: Pick<ISessions, 'list'>, t: Translate, { signal, emit }: CollectorOptions): () => void {
  let current: SessionId | undefined; let lifetime = new AbortController(); const observed = new Map<SessionId, { armed: boolean; sawActive: boolean; before: string; run: number; lastTurnEndedAt: number | null | undefined }>()
  const scan = (): void => {
    if (signal.aborted) return; const list = sessions.list.getSnapshot()
    const root = list.phase === 'ready' ? Object.values(list.byId).find(row => (row.retainedBy.mainView ?? 0) > 0)?.id : undefined
    if (root !== current) { lifetime.abort(); lifetime = new AbortController(); observed.clear(); current = root } if (root === undefined) return
    const facts = (id: SessionId) => {
      const projection = list.projectionsBySession[id]; return projection?.state === 'ready' ? projection.values : list.byId[id]?.projectionValues
    }
    const childrenByParent = new Map<SessionId, (typeof list.byId)[SessionId][]>()
    for (const row of Object.values(list.byId)) {
      if (row.origin !== 'subagent' || row.parentId === undefined) continue; const siblings = childrenByParent.get(row.parentId) ?? []; siblings.push(row)
      childrenByParent.set(row.parentId, siblings)
    }
    const paths = new Map<SessionId, string[]>([[root, []]])
    for (const [parent, path] of paths) {
      const catalog = new Map((facts(parent)?.subagentCatalog ?? []).map(entry => [entry.id, entry]))
      for (const child of childrenByParent.get(parent) ?? []) {
        if (paths.has(child.id)) continue; const entry = catalog.get(child.id); const name = entry && 'name' in entry ? briefText(entry.name) : ''
        paths.set(child.id, [...path, name || t('announcements.subagent')])
      }
    }
    for (const id of observed.keys()) if (!paths.has(id)) observed.delete(id)
    for (const [id, path] of paths) {
      if (id === root) continue; const row = list.byId[id]; const timing = facts(id)?.subagentTiming; const live = row?.running === true || timing?.active !== undefined
      const closed = timing?.lastTurnCompleted
      const endedAt = timing && 'lastTurnEndedAt' in timing && typeof timing.lastTurnEndedAt === 'number' ? timing.lastTurnEndedAt : undefined
      const token = JSON.stringify([timing?.settledMs, closed, endedAt]); const state = observed.get(id)
      if (state === undefined) {
        const initialEnd = !live && timing?.settledMs === 0 && closed === undefined ? null : endedAt
        observed.set(id, { armed: live, sawActive: timing?.active !== undefined, before: token, run: live ? 1 : 0, lastTurnEndedAt: initialEnd }); continue
      }
      if (live) { if (!state.armed) { state.before = token; state.run++ } state.armed = true; state.sawActive ||= timing?.active !== undefined; continue }
      if (closed === undefined) continue
      // A batched projection may publish only the final cut. An empty timing
      // projection or a known completion gives us a baseline for that cut.
      const previousEnd = state.lastTurnEndedAt
      if (endedAt !== undefined && typeof previousEnd === 'number' && endedAt < previousEnd) continue
      const endedSinceLastScan = endedAt !== undefined && (previousEnd === null || (previousEnd !== undefined && endedAt > previousEnd))
      state.lastTurnEndedAt = endedAt ?? previousEnd
      if (state.armed ? !state.sawActive && token === state.before : !endedSinceLastScan) continue
      if (!state.armed) state.run++
      state.armed = false; state.sawActive = false; state.before = token
      emit({ source: 'subagent-results', id: JSON.stringify([root, id, state.run, token]),
        text: `${path[path.length - 1]}: ${t(closed ? 'announcements.subagentCompleted' : 'announcements.subagentStopped')}`, signal: AbortSignal.any([signal, lifetime.signal]) })
    }
  }
  const off = sessions.list.subscribe(scan); scan(); return () => { off(); lifetime.abort(); observed.clear() }
}
