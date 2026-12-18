import { isRecord, settingsValueEqual } from './scope.js'
import type { DraftChange, DraftChanges, EditableSettingField, SettingField, SettingsValues } from './types.js'
export type DraftSettings = SettingsValues
export type ApiKeys = Record<'xiaomi' | 'doubao' | 'fish' | 'breeze', string>
export interface DraftEdits { values: Partial<DraftSettings>; changes: DraftChanges; keys: ApiKeys; openApiToken?: string; baselines?: Partial<Record<EditableSettingField, unknown>> }
export type DraftKind = DraftChange['kind']
export const API_KEY_STATE = { apiKey: 'xiaomi', doubaoApiKey: 'doubao', fishApiKey: 'fish', breezeApiKey: 'breeze' } as const
export type ApiKeyField = keyof typeof API_KEY_STATE
export const API_KEY_BY_PROVIDER = { xiaomi: 'apiKey', doubao: 'doubaoApiKey', fish: 'fishApiKey', breeze: 'breezeApiKey' } as const satisfies Record<typeof API_KEY_STATE[ApiKeyField], ApiKeyField>
export function isApiKeyField(field: SettingField): field is ApiKeyField { return field in API_KEY_STATE }
export const EMPTY_DRAFT: DraftEdits = { values: {}, changes: {}, keys: { xiaomi: '', doubao: '', fish: '', breeze: '' } }
export function hasLayerField(value: unknown, field: string): boolean { return isRecord(value) && Object.hasOwn(value, field) }
export interface DraftBaseline { accepted: (field: EditableSettingField) => unknown; overridden: (field: EditableSettingField) => boolean }
export function editDraft(current: DraftEdits, values: Partial<DraftSettings>, kind: DraftKind, baseline: DraftBaseline, saving = false): DraftEdits {
  const nextValues = { ...current.values, ...values }; const nextChanges = { ...current.changes }; const baselines = { ...current.baselines }
  for (const field of Object.keys(values) as EditableSettingField[]) {
    const unchanged = kind === 'set' ? settingsValueEqual(nextValues[field], baseline.accepted(field)) : !baseline.overridden(field)
    if (!saving && unchanged) { delete nextValues[field]; delete nextChanges[field]; delete baselines[field] }
    else {
      if (!Object.hasOwn(baselines, field)) baselines[field] = baseline.accepted(field)
      nextChanges[field] = { kind }
    }
  }
  return { ...current, values: nextValues, changes: nextChanges, baselines }
}
export function conflictingDraftFields<K extends EditableSettingField>(edits: DraftEdits, fields: readonly K[], accepted: (field: K) => unknown, proposed: (field: K) => unknown): K[] {
  return fields.filter(field => edits.changes[field] && edits.baselines && Object.hasOwn(edits.baselines, field)
    && !settingsValueEqual(edits.baselines[field], accepted(field)) && !settingsValueEqual(proposed(field), accepted(field)))
}
export function draftFieldDirty(change: DraftChange | undefined, value: unknown, accepted: unknown, overridden: boolean): boolean {
  if (change === undefined) return false; return change.kind === 'clear' ? overridden : !settingsValueEqual(value, accepted)
}
export function editApiKeyDraft(current: DraftEdits, provider: keyof ApiKeys, next: string): DraftEdits {
  const field = API_KEY_BY_PROVIDER[provider]; const nextChanges = { ...current.changes }; if (next.trim().length > 0) nextChanges[field] = { kind: 'set' }; else delete nextChanges[field]
  return { ...current, keys: { ...current.keys, [provider]: next }, changes: nextChanges }
}
export function hasPendingProviderKey(changes: DraftChanges, keys: ApiKeys, provider: keyof ApiKeys): boolean {
  return changes[API_KEY_BY_PROVIDER[provider]] !== undefined && keys[provider].trim().length > 0
}
export function editOpenApiTokenDraft(current: DraftEdits, next: string, kind: DraftKind = 'set'): DraftEdits {
  const nextChanges = { ...current.changes }; if (kind === 'clear') { nextChanges.openApiToken = { kind: 'clear' }; return { ...current, openApiToken: '', changes: nextChanges } }
  if (next.trim().length > 0) nextChanges.openApiToken = { kind: 'set' }; else delete nextChanges.openApiToken; return { ...current, openApiToken: next, changes: nextChanges }
}
export function hasPendingOpenApiToken(changes: DraftChanges, openApiToken: string | undefined, configured: boolean): boolean {
  const change = changes.openApiToken; if (!change) return false; return change.kind === 'clear' ? configured : (openApiToken ?? '').trim().length > 0
}
export function pruneDraftEdits(current: DraftEdits, committed: DraftChanges): DraftEdits {
  const values = { ...current.values }; const keys = { ...current.keys }; const changes = { ...current.changes }; const baselines = { ...current.baselines }; let openApiToken = current.openApiToken
  for (const field of Object.keys(committed) as SettingField[]) {
    if (current.changes[field] !== committed[field]) continue; delete changes[field]
    if (field === 'openApiToken') openApiToken = undefined; else if (isApiKeyField(field)) keys[API_KEY_STATE[field]] = ''; else { delete values[field]; delete baselines[field] }
  }
  return openApiToken === undefined ? { values, changes, keys, baselines } : { values, changes, keys, baselines, openApiToken }
}
