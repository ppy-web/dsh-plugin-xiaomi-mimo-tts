import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Translate } from '../localization.js'
import { CALL_FIELD_LABELS } from './call-fields.js'
import { pruneDraftEdits } from './draft.js'
import type { useSettingsDraft } from './use-settings-draft.js'
import type { useWorkbenchNavigation } from './use-workbench-navigation.js'

type SettingsDraft = ReturnType<typeof useSettingsDraft>
type Navigation = ReturnType<typeof useWorkbenchNavigation>

export function renderSaveDock(settings: SettingsDraft, navigation: Navigation, t: Translate) {
  const { dirty, state, saveError, snapshot, writable, validationError, discard, save } = settings
  const { activePage, navigate, search } = navigation
  const showSaveActions = dirty || state === 'saving' || state === 'failed' || validationError !== null
  const showSaveDock = showSaveActions || (state === 'saved' && !dirty) || !snapshot.writable
  const saveDockTone = validationError !== null || state === 'failed'
    ? 'danger'
    : state === 'saving'
      ? 'pending'
      : state === 'saved' && !dirty
        ? 'success'
        : dirty
          ? 'warning'
          : 'neutral'
  const saveDockMessage = !snapshot.writable
    ? t('settings.readOnly')
    : validationError !== null
      ? t(validationError === 'voice-required' ? 'settings.doubaoVoiceRequired' : 'settings.doubaoVoiceMismatch')
      : state === 'failed'
        ? t(saveError === 'api-key-rejected' ? 'settings.apiKeyUnsupported' : saveError === 'host-rejected' ? 'settings.saveRejected' : 'settings.failed')
        : state === 'saving'
          ? t('settings.saving')
          : state === 'saved' && !dirty
            ? t('settings.saved')
            : t('settings.unsavedHint')
  return showSaveDock && <div className="xmimo-work-save" data-tone={saveDockTone}>
    <div>
      <span role={validationError !== null || state === 'failed' ? 'alert' : 'status'}>
        {(activePage === 'studio' || activePage === 'archive') && <>{t('workbench.saveScope')} · </>}{saveDockMessage}
        {validationError !== null && (activePage !== 'voices' || search) && <Button size="sm" onClick={() => navigate('voices')}>{t('workbench.voices')}</Button>}
      </span>
      {showSaveActions && <div className="xmimo-work-buttons">
        {dirty && <Button variant="outline" disabled={!writable || state === 'saving'} onClick={discard}>{t('settings.discard')}</Button>}
        <Button variant="primary" disabled={!writable || !dirty || state === 'saving' || validationError !== null} onClick={() => { void save() }}>
          {state === 'saving' ? t('settings.saving') : t('settings.save')}
        </Button>
      </div>}
    </div>
  </div>
}

export function CallConflictDialog({ settings, t }: { settings: SettingsDraft; t: Translate }) {
  const { callConflict, setEdits, setCallConflict } = settings
  if (!callConflict) return null
  return <Modal open tone="warning" title={t('call.conflict')} closeLabel={t('settings.keepEditing')} onClose={() => setCallConflict(null)} footer={<>
    <Button type="button" variant="outline" onClick={() => {
      setEdits(current => {
        const change = current.changes[callConflict.field]
        return change ? pruneDraftEdits(current, { [callConflict.field]: change }) : current
      })
      setCallConflict(null)
    }}>{t('call.useSaved')}</Button>
    <Button type="button" variant="primary" onClick={() => {
      setEdits(current => ({ ...current, baselines: { ...current.baselines, [callConflict.field]: callConflict.saved } }))
      setCallConflict(null)
    }}>{t('call.keepDraft')}</Button>
  </>}>
    <p>{t(CALL_FIELD_LABELS[callConflict.field])}</p>
    <dl><dt>{t('call.draftValue')}</dt><dd>{formatConflictValue(callConflict.mine, t)}</dd>
      <dt>{t('call.savedValue')}</dt><dd>{formatConflictValue(callConflict.saved, t)}</dd></dl>
  </Modal>
}

function formatConflictValue(value: unknown, t: Translate): string {
  if (typeof value === 'boolean') return t(value ? 'settings.stateOn' : 'settings.stateOff')
  return typeof value === 'string' && value ? value : '—'
}
