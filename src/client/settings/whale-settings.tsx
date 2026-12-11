import type { ReactElement, ReactNode } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { WHALE_PERSONA_LIMITS } from '../../types/whale.js'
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
  { field: 'relationship', label: 'whale.relationship' }, { field: 'personality', label: 'whale.personality', multiline: true },
  { field: 'replyStyle', label: 'whale.replyStyle', multiline: true }, { field: 'likes', label: 'whale.likes', multiline: true },
  { field: 'boundaries', label: 'whale.boundaries', multiline: true },
]
function Field({ label, children }: { label: string; children: ReactNode }): ReactElement { return <label className="xmimo-qq-field"><span>{label}</span>{children}</label> }
export function WhalePersonaFields({ value, t, disabled, edit }: WhalePersonaFieldsProps): ReactElement {
  return <>
    <section aria-label={t('qq.persona')}>
      <h4>{t('qq.persona')}</h4>
      <p className="xmimo-qq-hint">{t('qq.personaHint')}</p>
      <div className="xmimo-qq-grid">
        {PERSONA_FIELDS.map(({ field, label, multiline }) => <Field key={field} label={t(label)}>
          {multiline ? <textarea rows={3} maxLength={WHALE_PERSONA_LIMITS[field]} value={value.persona[field]} disabled={disabled}
            onChange={event => { const next = event.currentTarget.value; edit(current => ({ ...current, persona: { ...current.persona, [field]: next } })) }} />
            : <input maxLength={WHALE_PERSONA_LIMITS[field]} value={value.persona[field]} disabled={disabled} required={field === 'name' || field === 'selfReference'}
              onChange={event => { const next = event.currentTarget.value; edit(current => ({ ...current, persona: { ...current.persona, [field]: next } })) }} />}
        </Field>)}
      </div>
    </section>
    <section aria-label={t('whale.memory')}>
      <div className="xmimo-qq-heading"><h4>{t('whale.memory')}</h4>
        <Switch label={t('qq.personaMemoryEnabled')} checked={value.memory.enabled} disabled={disabled} onChange={enabled => edit(current => ({ ...current, memory: { enabled } }))} />
      </div>
      <p className="xmimo-qq-hint">{t('qq.personaMemoryHint')}</p>
    </section>
    <section aria-label={t('whale.memes')}>
      <div className="xmimo-qq-heading"><h4>{t('whale.memes')}</h4>
        <Switch label={t('whale.memesEnabled')} checked={value.memes?.enabled ?? true} disabled={disabled} onChange={enabled => edit(current => ({ ...current, memes: { enabled } }))} />
      </div>
      <p className="xmimo-qq-hint">{t('qq.personaMemesHint')}</p>
      <WhaleMemePanel t={t} enabled={value.memes?.enabled ?? true} />
    </section>
  </>
}
