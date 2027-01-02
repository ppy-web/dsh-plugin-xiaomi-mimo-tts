import { FieldInfo } from './controls/field-info.js'
import { useState, type ReactElement, type ReactNode } from 'react'
import { Button, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { DEFAULT_WHALE_PERSONA, EMPTY_QQ_PERSONA, isDefaultPersona, WHALE_PERSONA_LIMITS } from '../../types/whale.js'
import type { WhaleSettings, WhalePersona } from '../../types/whale.js'
import type { LocaleKey, Translate } from '../localization.js'
import { WhaleMemePanel } from './whale-meme-panel.js'

interface WhalePersonaFieldsProps {
  value: WhaleSettings
  t: Translate
  disabled: boolean
  edit: (change: (value: WhaleSettings) => WhaleSettings) => void
}
const PERSONA_FIELDS: ReadonlyArray<{ field: keyof WhalePersona; label: LocaleKey; multiline?: boolean }> = [
  { field: 'name', label: 'whale.name' }, { field: 'selfReference', label: 'whale.selfReference' }, { field: 'userAddress', label: 'whale.userAddress' },
  { field: 'relationship', label: 'whale.relationship', multiline: true }, { field: 'personality', label: 'whale.personality', multiline: true },
  { field: 'replyStyle', label: 'whale.replyStyle', multiline: true }, { field: 'likes', label: 'whale.likes', multiline: true },
  { field: 'boundaries', label: 'whale.boundaries', multiline: true },
]
function Field({ label, children }: { label: string; children: ReactNode }): ReactElement { return <label className="xmimo-qq-field"><span>{label}</span>{children}</label> }
function PersonaEditor({ value, t, disabled, edit }: WhalePersonaFieldsProps): ReactElement {
  const usingDefault = isDefaultPersona(value.persona)
  const [previous, setPrevious] = useState<WhalePersona | null>(null)
  const switchPersona = () => {
    const next = usingDefault ? previous ?? EMPTY_QQ_PERSONA : DEFAULT_WHALE_PERSONA
    setPrevious(usingDefault ? null : value.persona)
    edit(current => ({ ...current, persona: { ...next } }))
  }
  return <section aria-label={t('qq.persona')}>
    <div className="xmimo-qq-heading">
      <h4>{t('qq.persona')}<FieldInfo label={t('qq.persona')} text={t(!usingDefault ? 'qq.personaHint' : previous ? 'qq.restoredPersonaHint' : 'qq.defaultPersonaHint') + ' ' + t('qq.presetHint')} /></h4>
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={switchPersona}>
        {t(!usingDefault ? 'qq.restorePersona' : previous ? 'qq.undoRestore' : 'qq.customizePersona')}
      </Button>
    </div>
    {typeof value.showPresetInPicker === 'boolean' && <div className="xmimo-qq-heading">
      <span>{t('qq.showPreset')}<FieldInfo label={t('qq.showPreset')} text={t('qq.showPresetHint')} /></span>
      <Switch label={t('qq.showPreset')} checked={value.showPresetInPicker} disabled={disabled}
        onChange={showPresetInPicker => edit(current => ({ ...current, showPresetInPicker }))} />
    </div>}
    <div className="xmimo-qq-grid">
      {PERSONA_FIELDS.map(({ field, label, multiline }) => <Field key={field} label={t(label)}>
        {multiline ? <textarea rows={3} maxLength={WHALE_PERSONA_LIMITS[field]} value={value.persona[field]} disabled={disabled} readOnly={usingDefault}
          onChange={event => { const next = event.currentTarget.value; edit(current => ({ ...current, persona: { ...current.persona, [field]: next } })) }} />
          : <input maxLength={WHALE_PERSONA_LIMITS[field]} value={value.persona[field]} disabled={disabled} readOnly={usingDefault} required={field === 'name' || field === 'selfReference'}
            onChange={event => { const next = event.currentTarget.value; edit(current => ({ ...current, persona: { ...current.persona, [field]: next } })) }} />}
      </Field>)}
    </div>
  </section>
}
export function WhalePersonaFields(props: WhalePersonaFieldsProps & { revision: number | undefined; memesFirst?: boolean }): ReactElement {
  const { value, t, disabled, edit } = props
  const memes = <section aria-label={t('whale.memes')}>
    <div className="xmimo-qq-heading"><h4>{t('whale.memes')}<FieldInfo label={t('whale.memes')} text={t('qq.personaMemesHint')} /></h4>
      <Switch label={t('whale.memesEnabled')} checked={value.memes?.enabled ?? true} disabled={disabled} onChange={enabled => edit(current => ({ ...current, memes: { enabled } }))} />
    </div>
    <WhaleMemePanel t={t} enabled={value.memes?.enabled ?? true} />
  </section>
  return <>
    {props.memesFirst && memes}
    <PersonaEditor key={props.revision} {...props} />
    <section aria-label={t('whale.memory')}>
      <div className="xmimo-qq-heading"><h4>{t('whale.memory')}<FieldInfo label={t('whale.memory')} text={t('qq.personaMemoryHint')} /></h4>
        <Switch label={t('qq.personaMemoryEnabled')} checked={value.memory.enabled} disabled={disabled} onChange={enabled => edit(current => ({ ...current, memory: { enabled } }))} />
      </div>
    </section>
    <section aria-label={t('qq.restrictDesktopTools')}>
      <div className="xmimo-qq-heading"><h4>{t('qq.restrictDesktopTools')}<FieldInfo label={t('qq.restrictDesktopTools')} text={t('qq.restrictDesktopToolsHint')} /></h4>
        <Switch label={t('qq.restrictDesktopTools')} checked={value.restrictDesktopTools ?? false} disabled={disabled}
          onChange={restrictDesktopTools => edit(current => ({ ...current, restrictDesktopTools }))} />
      </div>
    </section>
    {!props.memesFirst && memes}
  </>
}
