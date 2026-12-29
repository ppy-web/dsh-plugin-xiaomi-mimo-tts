import activationGuideCss from '../style/activation-guide.css?raw'
import { useClientStyle } from '../style/inject.js'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, ReactElement } from 'react'
import type { PluginActivationOwnerProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { Button, IconCloseOutlineRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuAudioLines } from '../core-icons.js'
import { TTS_UPDATE_CELEBRATION_ASSET_ROUTE } from '../shared.js'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { resolveTtsSettings, type TtsSettings } from '../shared.js'
import { useSettingsSnapshot } from './scope.js'
import type { Translate } from '../localization.js'
import { IDLE_PLUGIN_CHANGES, type SnapshotSource } from '../plugin-activity.js'
import { hostRoute } from '../host-route.js'
import { SOURCE_URL } from './plugin-links.js'
const CONFETTI_COLORS = ['#e6b749', '#67b9df', '#7c9de3'] as const // dsh-ui-allow: 纸屑与鲸鱼插画同色
const CONFETTI = [-116, -90, -60, -28, 28, 60, 90, 116].map((x, index) => ({
  '--confetti-x': x + 'px',
  '--confetti-y': (-58 - (index % 3) * 24) + 'px',
  '--confetti-turn': (x * 2) + 'deg',
  backgroundColor: CONFETTI_COLORS[(index + 1) % 3 === 0 ? 2 : index % 2],
}) as CSSProperties)
function splitDiaryParagraphs(text: string): string[] { return text.split(/\r?\n+/).map(line => line.trim()).filter(Boolean) }
export interface ActivationGuideProps extends PluginActivationOwnerProps {
  t: Translate; scope: ConfigForm<TtsSettings>; preview?: boolean; onOpenWorkbench: () => void; openWorkbenchLabel?: string; onNeverRemind?: (() => void) | undefined; changes?: SnapshotSource<boolean> | undefined
}
export function ActivationGuide({ t, scope, preview = false, onOpenWorkbench, openWorkbenchLabel = t('onboarding.configure'), onNeverRemind, onDismiss, changes = IDLE_PLUGIN_CHANGES }: ActivationGuideProps): ReactElement | null {
  useClientStyle('activation-guide', activationGuideCss)
  const dismissed = useRef(false)
  const dismiss = (): void => { if (!dismissed.current) {
    dismissed.current = true
    onDismiss()
  } }
  const [artReady, setArtReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const enabled = resolveTtsSettings(useSettingsSnapshot(scope).value).showFeatureGuide
  useEffect(() => { if (!preview && !enabled) dismiss() }, [preview, enabled, onDismiss])
  const changing = useSyncExternalStore(changes.subscribe, changes.getSnapshot, changes.getSnapshot)
  const openWorkbench = (): void => {
    dismiss()
    onOpenWorkbench()
  }
  const neverRemind = async (): Promise<void> => {
    setSaving(true)
    setFailed(false)
    try {
      if (!await scope.mutate([{ op: 'set', path: ['showFeatureGuide'], value: false }])) throw new Error('host-rejected')
      onNeverRemind?.()
      dismiss()
    } catch { setFailed(true) } finally { setSaving(false) }
  }
  if (!preview && !enabled) return null
  const diaryParagraphs = splitDiaryParagraphs(t('onboarding.diary'))
  const starNote = t('onboarding.starNote').trim()
  return <Modal open title={t('onboarding.title')} headless onClose={dismiss} className="xmimo-ui-scope xmimo-tts-activation-dialog" >
    <Button type="button" variant="ghost" size="sm" data-modal-autofocus className="xmimo-tts-activation-close" aria-label={t('onboarding.dismiss')} onClick={dismiss}>
      <IconCloseOutlineRegular size={16} />
    </Button>
    <div className="xmimo-tts-activation-layout">
      <a className="xmimo-tts-activation-art" href={SOURCE_URL} target="_blank" rel="noopener noreferrer" aria-label={t('onboarding.project')} title={t('onboarding.project')} data-ready={artReady}>
        <img src={hostRoute(TTS_UPDATE_CELEBRATION_ASSET_ROUTE)} alt="" width={176} height={176} onLoad={() => setArtReady(true)} />
        <div className="xmimo-tts-activation-confetti" aria-hidden="true"> {CONFETTI.map((style, index) => <i key={index} style={style} />)} </div>
      </a>
      <header className="xmimo-tts-activation-heading"> <h2>{t('onboarding.title')}</h2> <p>{t('onboarding.summary')}</p> </header>
      <div className="xmimo-tts-activation-note" role="region" aria-label={t('onboarding.details')} tabIndex={0}>
        <div className="xmimo-tts-activation-note-body"> {diaryParagraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)} </div>
        {starNote ? <p className="xmimo-tts-activation-note-ps">{starNote}</p> : null}
      </div>
      <div className="xmimo-tts-activation-footer">
        <div className="xmimo-tts-activation-actions">
          <Button type="button" variant="outline" onClick={openWorkbench} disabled={changing}><LuAudioLines size={16} aria-hidden="true" />{openWorkbenchLabel}</Button>
          <Button type="button" variant="outline" onClick={dismiss}>{t('onboarding.acknowledge')}</Button>
          <Button type="button" variant="outline" disabled={saving} onClick={() => void neverRemind()}>{t('onboarding.never')}</Button>
        </div>
        {failed ? <div className="xmimo-tts-activation-feedback"><p role="alert">{t('settings.failed')}</p></div> : null}
        {changing ? <div className="xmimo-tts-activation-feedback"> <p role="status">{t('plugin.changing')}</p> </div> : undefined}
      </div>
    </div>
  </Modal>
}
