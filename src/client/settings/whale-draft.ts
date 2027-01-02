import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { isDefaultPersona, WHALE_PERSONA_LIMITS } from '../../types/whale.js'
import type { WhaleSettings } from '../../types/whale.js'
import { inheritDefault, isRecord, settingsSliceEqual } from './scope.js'
export type WhaleDraftError = 'persona'
export function validateWhaleDraft(draft: WhaleSettings): WhaleDraftError | null {
  for (const field of Object.keys(WHALE_PERSONA_LIMITS) as Array<keyof typeof WHALE_PERSONA_LIMITS>) {
    const value = draft.persona[field]; if (value.length > WHALE_PERSONA_LIMITS[field] || ((field === 'name' || field === 'selfReference') && !value.trim())) return 'persona'
  }
  return null
}
export async function saveWhaleDraft(scope: ConfigForm<WhaleSettings>, base: WhaleSettings, draft: WhaleSettings, revision: number): Promise<void> {
  if (validateWhaleDraft(draft)) throw new Error('whale-draft-invalid'); const snapshot = scope.getSnapshot()
  if (!snapshot.writable || snapshot.status !== 'ready' || snapshot.revision !== revision) throw new Error('whale-settings-conflict')
  const ops: Parameters<typeof scope.mutate>[0][number][] = []
  if (base.showPresetInPicker !== undefined && draft.showPresetInPicker !== undefined && draft.showPresetInPicker !== base.showPresetInPicker) {
    ops.push(inheritDefault(snapshot.base, { op: 'set', path: ['showPresetInPicker'], value: draft.showPresetInPicker }))
  }
  const nextRestrict = draft.restrictDesktopTools ?? false
  if (nextRestrict !== (base.restrictDesktopTools ?? false)) {
    ops.push(inheritDefault(snapshot.base, { op: 'set', path: ['restrictDesktopTools'], value: nextRestrict }))
  }
  // A nested first write would initialize the other fields from the host's default template.
  if (!settingsSliceEqual(base.persona, draft.persona)) {
    ops.push(isRecord(snapshot.base) && settingsSliceEqual(snapshot.base.persona, draft.persona)
      ? { op: 'unset', path: ['persona'] }
      : { op: 'set', path: ['persona'], value: { ...draft.persona, custom: !isDefaultPersona(draft.persona) } })
  }
  for (const group of ['memory', 'memes'] as const) {
    const next = draft[group]?.enabled
    if (next !== undefined && next !== base[group]?.enabled) ops.push(inheritDefault(snapshot.base, { op: 'set', path: [group, 'enabled'], value: next }))
  }
  if (ops.length && !await scope.mutate(ops, revision)) throw new Error('whale-settings-save-failed')
}
