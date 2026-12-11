import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useEffect, useId, useRef, useState } from 'react'
import { TTS_DESKTOP_WRITE_HEADER, TTS_MAINTENANCE_ROUTE } from '../../constants.js'
import { hostRoute } from '../host-route.js'
import { RiArrowDownSLine, RiDeleteBin6Line, RiEqualizerLine, RiFileList2Line, RiRefreshLine } from '../icons.js'
import type { LocaleKey, Translate } from '../localization.js'
import { OpenApiSettings, type OpenApiSettingsProps } from './open-api-settings.js'
import { useSettingsSearch } from './settings-search-context.js'
import { useNestedDisclosure } from './use-nested-disclosure.js'
import { SettingFieldHeading } from './field-heading.js'

type Action = 'compact' | 'reset' | 'clear-data'
export interface MaintenanceControlsProps { disabled: boolean; onReset: () => void }

export function MaintenanceSettings({ t, parentOpen, openApi, controls }: {
  t: Translate; parentOpen: boolean; openApi: OpenApiSettingsProps; controls?: MaintenanceControlsProps | undefined
}) {
  const { result, hide } = useSettingsSearch()
  const showInSearch = result?.groups.has('maintenance') ?? false
  const disclosure = useNestedDisclosure(parentOpen, showInSearch)
  return <details {...disclosure} className="xmimo-tts-more-settings" hidden={result !== null && !showInSearch}>
    <summary hidden={showInSearch}>
      <RiEqualizerLine className="xmimo-tts-more-settings-icon" size={20} aria-hidden="true" />
      <span className="xmimo-tts-more-settings-copy">
        <span>{t('maintenance.title')}</span>
        {controls ? <span className="xmimo-tts-more-settings-hint">{t('maintenance.summary')}</span> : null}
      </span>
      <RiArrowDownSLine className="xmimo-tts-voice-picker-chevron" size={16} aria-hidden="true" />
    </summary>
    <div className="xmimo-tts-more-settings-body">
      <OpenApiSettings {...openApi} />
      {controls ? <MaintenanceControls {...controls} t={t} hidden={hide('maintenance')} /> : null}
    </div>
  </details>
}

function MaintenanceControls({ t, disabled, onReset, hidden }: MaintenanceControlsProps & { t: Translate; hidden: boolean }) {
  const id = useId()
  const [confirm, setConfirm] = useState<'reset' | 'clear-data' | null>(null)
  const [working, setWorking] = useState(false)
  const [cleanup, setCleanup] = useState<'idle' | 'pending' | 'failed'>('idle')
  const [notice, setNotice] = useState<LocaleKey | null>(null)
  const busy = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    void fetch(hostRoute(TTS_MAINTENANCE_ROUTE), { signal: controller.signal }).then(async response => {
      if (!response.ok) return
      const status = await response.json()
      if (status.pending === true) setCleanup(status.failed === true ? 'failed' : 'pending')
    }).catch(() => {})
    return () => controller.abort()
  }, [])
  const run = async (action: Action) => {
    if (disabled || busy.current) return
    busy.current = true
    setConfirm(null)
    setWorking(true)
    setNotice(null)
    try {
      const response = await fetch(hostRoute(TTS_MAINTENANCE_ROUTE), {
        method: 'POST', headers: { 'content-type': 'application/json', [TTS_DESKTOP_WRITE_HEADER]: '1' }, body: JSON.stringify({ action }),
      })
      if (!response.ok) throw new Error('maintenance-failed')
      const result = await response.json()
      if (action === 'clear-data' && result.pending === true) setCleanup('pending')
      else if (typeof result.changed === 'number' && typeof result.failed === 'number') {
        if (action === 'reset' && (result.changed > 0 || result.failed === 0)) onReset()
        setNotice(result.failed > 0 ? (result.changed > 0 ? 'maintenance.partial' : 'maintenance.failed')
          : action === 'reset' ? 'maintenance.resetDone' : result.changed > 0 ? 'maintenance.compactDone' : 'maintenance.alreadyCompact')
      } else throw new Error('maintenance-failed')
    } catch {
      setNotice('maintenance.failed')
    } finally {
      busy.current = false
      setWorking(false)
    }
  }
  const unavailable = disabled || working
  return <div className="xmimo-tts-maintenance-controls" hidden={hidden}>
    <section className="xmimo-tts-maintenance-row" aria-labelledby={`${id}-settings`}>
      <div className="xmimo-tts-format">
        <SettingFieldHeading label={<span id={`${id}-settings`}>{t('maintenance.settingsTitle')}</span>} resettable={false} disabled={unavailable} />
        <p className="xmimo-tts-maintenance-note">{t('maintenance.settingsHint')}</p>
      </div>
      <div className="xmimo-tts-maintenance-actions">
        <Button type="button" size="sm" variant="outline" disabled={unavailable} onClick={() => { void run('compact') }}>
          <RiFileList2Line size={14} aria-hidden="true" /><span>{t('maintenance.compact')}</span>
        </Button>
        <Button type="button" size="sm" variant="ghost" aria-haspopup="dialog" disabled={unavailable} onClick={() => setConfirm('reset')}>
          <RiRefreshLine size={14} aria-hidden="true" /><span>{t('maintenance.reset')}</span>
        </Button>
      </div>
    </section>
    <section className="xmimo-tts-maintenance-row" aria-labelledby={`${id}-data`}>
      <div className="xmimo-tts-format">
        <SettingFieldHeading label={<span id={`${id}-data`}>{t('maintenance.dataTitle')}</span>} resettable={false} disabled={unavailable} />
        <p className="xmimo-tts-maintenance-note">{t('maintenance.dataHint')}</p>
      </div>
      <div className="xmimo-tts-maintenance-actions">
        <Button type="button" size="sm" variant="outline" className="xmimo-danger-action" aria-haspopup="dialog" disabled={unavailable || cleanup !== 'idle'} onClick={() => setConfirm('clear-data')}>
          <RiDeleteBin6Line size={14} aria-hidden="true" /><span>{t('maintenance.clearData')}</span>
        </Button>
      </div>
    </section>
    <div className="xmimo-tts-maintenance-feedback xmimo-tts-maintenance-note" role="status">
      {cleanup === 'pending' ? <p>{t('maintenance.pending')}</p> : null}
      {cleanup === 'failed' ? <p className="xmimo-tts-failed">{t('maintenance.dataFailed')}</p> : null}
      {working ? <p>{t('maintenance.working')}</p> : notice ? <p className={notice === 'maintenance.failed' || notice === 'maintenance.partial' ? 'xmimo-tts-failed' : undefined}>{t(notice)}</p> : null}
    </div>
    {confirm ? <Modal
      open tone="warning" title={t(confirm === 'reset' ? 'maintenance.reset' : 'maintenance.clearData')}
      description={t(confirm === 'reset' ? 'maintenance.confirmReset' : 'maintenance.confirmData')}
      closeLabel={t('studio.action.cancel')} onClose={() => setConfirm(null)}
      footer={<>
        <Button type="button" variant="outline" data-modal-autofocus onClick={() => setConfirm(null)}>{t('studio.action.cancel')}</Button>
        <Button type="button" variant="outline" className="xmimo-danger-action" disabled={unavailable} onClick={() => { void run(confirm) }}>
          {t(confirm === 'reset' ? 'maintenance.confirmResetButton' : 'maintenance.confirmDataButton')}
        </Button>
      </>}
    /> : null}
  </div>
}
