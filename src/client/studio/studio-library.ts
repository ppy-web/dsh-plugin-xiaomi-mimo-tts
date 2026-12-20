import type { StudioRole, StudioScript } from '../../types/studio.js'
import { STUDIO_BUILTIN_SCRIPT_IDS } from '../../studio-presets.js'
import { studioScriptKey, type StudioScriptDraft } from './studio-workspace-store.js'

export function studioLibrary(scripts: readonly StudioScript[], drafts: readonly StudioScriptDraft[], current: StudioScriptDraft,
  roles: readonly StudioRole[]) {
  const cast = new Map(roles.map(role => [role.id, role]))
  const saved = new Map(scripts.map(script => [script.id, script]))
  const edits = new Map(drafts.map(draft => [studioScriptKey(draft), draft]))
  const currentId = studioScriptKey(current)
  if (currentId && (current.dirty || !saved.has(currentId))) edits.set(currentId, current)
  const ids = new Set([...edits.keys(), ...saved.keys()])
  return [...ids].map(id => {
    const script = saved.get(id)
    const draft = edits.get(id)
    const sample = !draft && script && script.createdAt === script.updatedAt && STUDIO_BUILTIN_SCRIPT_IDS.includes(script.id)
    const lines = draft?.lines ?? script?.lines ?? []
    const speakers = [...new Set(lines.map(line => line.roleId))].map(key => cast.get(key)).filter((role): role is StudioRole => !!role)
    const title = draft?.title.trim() || script?.title || ''
    const description = draft?.description ?? script?.description ?? ''
    const text = draft?.editorMode === 'text' && draft.textDirty ? draft.rawText : lines.map(line => line.text).join('')
    const words = [title, description, ...speakers.map(role => role.name), text].join(' ').normalize('NFKC').toLowerCase()
    return {
      id, title, description, speakers, draft: !!draft, sample: !!sample,
      updatedAt: script?.updatedAt ?? 0, count: draft?.editorMode === 'text' && draft.textDirty ? null : lines.length,
      characters: Array.from(text).length, words,
    }
  }).sort((a, b) => Number(b.draft) - Number(a.draft) || Number(a.sample) - Number(b.sample) || b.updatedAt - a.updatedAt)
}

export function filterStudioLibrary(rows: ReturnType<typeof studioLibrary>, query: string) {
  const filters = query.normalize('NFKC').toLowerCase().split(/\s+/u).filter(Boolean)
  return filters.length ? rows.filter(row => filters.every(word => row.words.includes(word))) : rows
}
