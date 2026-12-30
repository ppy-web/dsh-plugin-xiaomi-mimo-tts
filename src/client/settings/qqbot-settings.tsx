import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react'
import { Button, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PluginConfigViewProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import { QQBOT_SPEECH_LIMITS, resolveTtsSettings, type TtsSettings } from '../shared.js'
import { IDLE_PLUGIN_CHANGES, type SnapshotSource } from '../plugin-activity.js'
import type { Translate } from '../localization.js'
import { useWarningToast } from '../use-warning-toast.js'
import { FieldInfo } from './controls/field-info.js'
import { useConnectorTabs } from './connector-tabs.js'
import { useSettingsSnapshot } from './scope.js'
import { saveQqSpeechDraft, validQqSpeechDraft, type QqSpeechDraft } from './qqbot-speech-draft.js'
import { loadQqMemory, updateQqMemory, type QqMemoryPeer } from './qqbot-memory.js'
import { resolveQqPersona, type WhaleSettings } from '../../types/whale.js'
import { saveWhaleDraft, validateWhaleDraft } from './whale-draft.js'
import { WhalePersonaFields } from './whale-settings.js'
import { QqbotVoicePicker } from './qqbot-voice-picker.js'
import { QqbotStatusPanel } from './qqbot-status-panel.js'
export interface QqbotSpeechSettingsProps extends PluginConfigViewProps {
  initialTab?: 'speech' | 'persona'
  scope: ConfigForm<TtsSettings>; personaScope: ConfigForm<WhaleSettings>; t: Translate; changes?: SnapshotSource<boolean>; localeRevision?: SnapshotSource<number> | undefined; onDirtyChange?: ((dirty: boolean) => void) | undefined; headerAction?: ReactNode
}

interface Draft<T> { base: T; value: T; revision: number }
function editDraft<T>(previous: Draft<T> | null, accepted: T, revision: number, change: (value: T) => T): Draft<T> | null {
  const base = previous?.base ?? accepted
  const value = change(previous?.value ?? accepted)
  return JSON.stringify(base) === JSON.stringify(value) ? null : { base, value, revision: previous?.revision ?? revision }
}
function canWrite(snapshot: ConfigFormSnapshot<unknown>): boolean {
  return snapshot.status === 'ready' && snapshot.writable && snapshot.revision !== undefined
}
function canSaveDraft(draft: Draft<unknown> | null, snapshot: ConfigFormSnapshot<unknown>): boolean {
  return draft === null || (canWrite(snapshot) && draft.revision === snapshot.revision)
}

export function QqbotSpeechSettings(props: QqbotSpeechSettingsProps): ReactElement {
  if (props.view === 'summary') return <>{props.t('qq.description')}</>
  return <QqbotSpeechPage {...props} />
}
function QqbotSpeechPage({ scope, personaScope, initialTab = 'speech', t, changes = IDLE_PLUGIN_CHANGES, onDirtyChange, headerAction }: QqbotSpeechSettingsProps): ReactElement {
  const formId = useId()
  const tabs = useConnectorTabs(t('qq.settings'), initialTab, [
    { value: 'speech', label: t('qq.tabSpeech') }, { value: 'voices', label: t('qq.tabVoices') },
    { value: 'persona', label: t('qq.tabPersona') }, { value: 'memory', label: t('qq.tabMemory') },
  ], headerAction)
  const snapshot = useSettingsSnapshot(scope)
  const persona = useSettingsSnapshot(personaScope)
  const changing = useSyncExternalStore(changes.subscribe, changes.getSnapshot, changes.getSnapshot)
  const [speechDraft, setSpeechDraft] = useState<Draft<QqSpeechDraft> | null>(null)
  const [personaDraft, setPersonaDraft] = useState<Draft<WhaleSettings> | null>(null)
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'restart' | 'failed' | 'partial'>('idle')
  const saveInFlight = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const [memory, setMemory] = useState<{ status: 'loading' | 'ready' | 'unavailable'; peers: QqMemoryPeer[] }>({ status: 'loading', peers: [] })
  const [memoryDrafts, setMemoryDrafts] = useState<Record<string, string>>({})
  const [memoryState, setMemoryState] = useState<string>('')
  const [memoryBusy, setMemoryBusy] = useState(false)
  const [showDeleteError, deleteErrorToast] = useWarningToast()
  const reportDeleteError = (): void => showDeleteError(t('qq.memoryError'))
  const discardMemoryEdits = (ids: readonly string[]): void => {
    setMemoryDrafts(current => {
      if (!ids.some(id => Object.hasOwn(current, id))) return current
      const next = { ...current }
      for (const id of ids) delete next[id]
      return next
    })
  }
  const refreshMemory = (): void => { void loadQqMemory().then(peers => setMemory({ status: 'ready', peers })).catch(() => setMemory({ status: 'unavailable', peers: [] })) }
  const runMemoryAction = async (action: () => Promise<unknown>, onError = () => setMemoryState('qq.memoryError')): Promise<void> => {
    if (memoryBusy) return
    setMemoryBusy(true)
    setMemoryState('')
    try {
      await action()
      refreshMemory()
      setMemoryState('qq.memorySaved')
    } catch { onError() } finally { setMemoryBusy(false) }
  }
  useEffect(() => { refreshMemory() }, [])
  const resolved = useMemo(() => resolveTtsSettings(snapshot.value), [snapshot.value])
  const accepted: QqSpeechDraft = { qqbotEnabled: resolved.qqbotEnabled, qqbotMaxAutoCharacters: resolved.qqbotMaxAutoCharacters, qqbotMaxDurationSeconds: resolved.qqbotMaxDurationSeconds, qqbotVoices: resolved.qqbotVoices }
  const value = speechDraft?.value ?? accepted
  const acceptedPersona = useMemo(() => persona.value && { ...persona.value, persona: resolveQqPersona(persona.value.persona) }, [persona.value])
  const personaValue = personaDraft?.value ?? acceptedPersona
  const speechDisabled = !canWrite(snapshot) || changing || state === 'saving'
  const personaDisabled = !canWrite(persona) || changing || state === 'saving'
  const dirty = speechDraft !== null || personaDraft !== null
  const pendingMemoryEdits = Object.keys(memoryDrafts).length > 0
  useEffect(() => { onDirtyChange?.(dirty || pendingMemoryEdits) }, [dirty, pendingMemoryEdits, onDirtyChange])
  const speechBlocked = !canSaveDraft(speechDraft, snapshot)
  const personaBlocked = !canSaveDraft(personaDraft, persona)
  const saveable = (speechDraft !== null && !speechBlocked) || (personaDraft !== null && !personaBlocked)
  const validationKey = speechDraft && !speechBlocked && !validQqSpeechDraft(speechDraft.value) ? 'qq.error'
    : personaDraft && !personaBlocked && validateWhaleDraft(personaDraft.value) ? 'whale.errorPersona' : null
  const conflict = (speechDraft && speechDraft.revision !== snapshot.revision) || (personaDraft && personaDraft.revision !== persona.revision)
  const readOnly = speechBlocked || personaBlocked || (!canWrite(snapshot) && !canWrite(persona)
    && (snapshot.status === 'ready' || persona.status === 'ready'))
  const status = validationKey ? t(validationKey) : conflict ? t('whale.conflict') : readOnly ? t('settings.readOnly')
    : state === 'restart' ? t('qq.restartForPreset') : state === 'saved' ? t('settings.saved') : state === 'failed' || state === 'partial' ? t('settings.failed') : ''
  const edit = <K extends keyof QqSpeechDraft>(field: K, next: QqSpeechDraft[K]): void => {
    if (speechDisabled || snapshot.revision === undefined) return
    const revision = snapshot.revision
    setSpeechDraft(previous => editDraft(previous, accepted, revision, current => ({ ...current, [field]: next })))
    if (state !== 'partial') setState('idle')
  }
  const editPersona = (change: (current: WhaleSettings) => WhaleSettings): void => {
    const { revision } = persona
    if (personaDisabled || acceptedPersona === undefined || revision === undefined) return
    setPersonaDraft(previous => editDraft(previous, acceptedPersona, revision, change))
    if (state !== 'partial') setState('idle')
  }
  const discard = (): void => {
    setSpeechDraft(null)
    setPersonaDraft(null)
    setState('idle')
  }
  const save = async (): Promise<void> => {
    if (validationKey || changes.getSnapshot() || saveInFlight.current) return
    const speechToSave = canSaveDraft(speechDraft, scope.getSnapshot()) ? speechDraft : null
    const personaToSave = canSaveDraft(personaDraft, personaScope.getSnapshot()) ? personaDraft : null
    if (!speechToSave && !personaToSave) return
    saveInFlight.current = true
    setState('saving')
    let speechSaved = false
    try {
      // DSH commits one namespace per write. Clear each draft only after its own write succeeds.
      if (speechToSave) {
        await saveQqSpeechDraft(scope, speechToSave.base, speechToSave.value, speechToSave.revision)
        if (!mounted.current) return
        speechSaved = true
        setSpeechDraft(null)
      }
      if (personaToSave) {
        await saveWhaleDraft(personaScope, personaToSave.base, personaToSave.value, personaToSave.revision)
        if (!mounted.current) return
        setPersonaDraft(null)
      }
      const restart = personaToSave && personaToSave.base.showPresetInPicker !== personaToSave.value.showPresetInPicker
      setState(speechToSave !== speechDraft || personaToSave !== personaDraft ? 'partial' : restart ? 'restart' : 'saved')
    } catch {
      if (mounted.current) setState(speechSaved || state === 'partial' ? 'partial' : 'failed')
    } finally {
      saveInFlight.current = false
    }
  }
  return <div className="xmimo-ui-scope xmimo-qq-settings">
    {changing ? <p role="status">{t('plugin.changing')}</p> : null}
    {tabs.bar}
    <form id={formId} aria-label={t('qq.settings')} noValidate onSubmit={event => {
      event.preventDefault()
      void save()
    }}>
      <div {...tabs.panel('speech')}>
        <section>
          <div className="xmimo-qq-heading">
            <h4>{t('qq.voice')}<FieldInfo label={t('qq.voice')} text={t('qq.voiceHint')} /></h4>
            {snapshot.status === 'ready' && <Switch label={t('qq.automatic')} checked={value.qqbotEnabled} disabled={speechDisabled} onChange={enabled => edit('qqbotEnabled', enabled)} />}
          </div>
          {snapshot.status !== 'ready' && <p role="status">{t(snapshot.status === 'loading' ? 'panel.loading' : 'qq.unavailable')}</p>}
        </section>
        {snapshot.status === 'ready' && <section aria-label={t('qq.limits')}>
          <h4>{t('qq.limits')}<FieldInfo label={t('qq.limits')} text={t('qq.limitsHint') + ' ' + t('qq.ruleHint')} /></h4>
          <div className="xmimo-qq-grid">
            {(['qqbotMaxAutoCharacters', 'qqbotMaxDurationSeconds'] as const).map(field => <label className="xmimo-qq-field" key={field}>
              <span>{t(field === 'qqbotMaxAutoCharacters' ? 'qq.characters' : 'qq.duration')}</span>
              <input type="number" min={0} max={QQBOT_SPEECH_LIMITS[field]} step={1} disabled={speechDisabled}
                value={Number.isNaN(value[field]) ? '' : value[field]} onChange={event => edit(field, event.currentTarget.valueAsNumber)} />
            </label>)}
          </div>
        </section>}
        <QqbotStatusPanel t={t} />
      </div>
      <div {...tabs.panel('voices')}>
        {snapshot.status === 'ready' ? <QqbotVoicePicker value={value.qqbotVoices ?? []} settings={resolved} disabled={speechDisabled} t={t} onChange={voices => edit('qqbotVoices', voices)} />
          : <p role="status">{t(snapshot.status === 'loading' ? 'panel.loading' : 'qq.unavailable')}</p>}
      </div>
      <div {...tabs.panel('persona')}>
        {persona.status === 'ready' && personaValue
          ? <WhalePersonaFields memesFirst={initialTab === 'persona'} value={personaValue} revision={persona.revision} t={t} disabled={personaDisabled} edit={editPersona} />
          : <section aria-label={t('qq.persona')}><h4>{t('qq.persona')}</h4>
            <p role="status">{t(persona.status === 'loading' ? 'whale.loading' : 'qq.personaUnavailable')}</p>
          </section>}
      </div>
    </form>
    <div {...tabs.panel('memory')}>
      <section aria-label={t('qq.memory')}>
        <h4>{t('qq.memory')}<FieldInfo label={t('qq.memory')} text={t('qq.memoryHint')} /></h4>
        {memory.status === 'loading' ? <p role="status">{t('qq.memoryLoading')}</p> : null}
        {memory.status === 'unavailable' ? <p role="status">{t('qq.memoryUnavailable')}</p> : null}
        {memory.status === 'ready' && memory.peers.length === 0 ? <p role="status">{t('qq.memoryEmpty')}</p> : null}
        <div className="xmimo-qq-memory-list">
          {memory.peers.map(peer => <div className="xmimo-qq-memory-peer" key={peer.key}>
            <div className="xmimo-qq-heading"><strong>{peer.scope === 'group' ? `${t('qq.group')} ${peer.peerId}` : `${t('qq.private')} ${peer.peerId}`}</strong>
              <div className="xmimo-qq-memory-actions" role="group" aria-label={t('qq.memory') + ' · ' + peer.peerId}>
                <Button type="button" variant="outline" size="sm" disabled={memoryBusy}
                  onClick={() => { void runMemoryAction(() => updateQqMemory({ key: peer.key, action: peer.memoryEnabled ? 'pause' : 'resume' })) }}>
                  {peer.memoryEnabled ? t('qq.pauseMemory') : t('qq.resumeMemory')}
                </Button>
                <Button type="button" variant="outline" size="sm" className="xmimo-danger-action" disabled={memoryBusy}
                  onClick={() => { void runMemoryAction(async () => {
                    await updateQqMemory({ key: peer.key, action: 'clear' })
                    discardMemoryEdits([...peer.entries, ...peer.topics].map(item => item.id))
                  }, reportDeleteError) }}>
                  {t('qq.clearMemory')}
                </Button>
              </div>
            </div>
            {[...peer.entries.map(item => ({ id: item.id, kind: item.kind, text: item.text })), ...peer.topics.map(item => ({ id: item.id, kind: 'topic' as const, text: item.title }))].map(item => <div className="xmimo-qq-memory-row" key={item.id}>
              <span className="xmimo-qq-memory-kind">{t(`qq.memoryKind.${item.kind}` as never)}</span>
              <input aria-label={t(`qq.memoryKind.${item.kind}` as never) + ' · ' + peer.peerId} disabled={memoryBusy} value={memoryDrafts[item.id] ?? item.text} maxLength={item.kind === 'topic' ? 80 : 300} onChange={event => {
                const next = event.currentTarget.value
                if (next === item.text) discardMemoryEdits([item.id])
                else setMemoryDrafts(current => ({ ...current, [item.id]: next }))
              }} />
              <Button type="button" variant="outline" size="sm" disabled={memoryBusy} onClick={() => { void runMemoryAction(async () => {
                await updateQqMemory({ key: peer.key, action: 'save', id: item.id, kind: item.kind, text: memoryDrafts[item.id] ?? item.text })
                discardMemoryEdits([item.id])
              }) }}>{t('qq.editMemory')}</Button>
              <Button type="button" variant="outline" size="sm" className="xmimo-danger-action" disabled={memoryBusy} onClick={() => { void runMemoryAction(async () => {
                await updateQqMemory({ key: peer.key, action: 'delete', id: item.id })
                discardMemoryEdits([item.id])
              }, reportDeleteError) }}>{t('qq.deleteMemory')}</Button>
            </div>)}
          </div>)}
        </div>
        {memoryState ? <span role="status">{t(memoryState as never)}</span> : null}
        {deleteErrorToast}
      </section>
    </div>
    <div className="xmimo-tts-card-footer xmimo-qq-footer"><div className="xmimo-tts-card-actions">
      <span role="status">{state === 'partial' && dirty ? [t('qq.savePartial'), status].filter(Boolean).join(' ')
        : saveable && (speechBlocked || personaBlocked) && !validationKey ? t('qq.saveAvailable')
          : pendingMemoryEdits && !validationKey && !dirty ? t('qq.pendingMemory') : status}</span>
      <div className="xmimo-tts-card-action-buttons">
        <Button type="button" variant="outline" size="sm" disabled={!dirty || state === 'saving'} onClick={discard}>{t('settings.discard')}</Button>
        <Button type="submit" form={formId} variant="primary" size="sm" className="xmimo-tts-save" disabled={changing || state === 'saving' || !saveable || validationKey !== null}>{t(state === 'saving' ? 'settings.saving' : 'settings.save')}</Button>
      </div>
    </div></div>
  </div>
}
