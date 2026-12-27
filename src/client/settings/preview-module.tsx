import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react'
import { RiDownloadLine } from '../icons.js'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PreviewRecording, PreviewView } from '../playback/preview-player.js'
import { PlaybackIcon } from '../playback/playback-icon.js'
import { AudioTagPicker } from './controls/audio-tag-picker.js'
import { VoiceAvatar } from './controls/voice-avatar.js'
import type { ExternalSpeechSelection, SpeechEngineState } from '../../host-api.js'
import { PREVIEW_TEXT_LIMIT, type PreviewTextDraft } from './preview-text.js'
import { HistoryDownloads } from '../history/history-list.js'
import type { Translate } from '../localization.js'

export interface PreviewVoiceSummary {
  voiceLabel: string; providerLabel: string; avatar?: { provider: string; id: string; model?: string | undefined } | undefined; instructionLabel?: string | null | undefined
  instructionTitle?: string | undefined; rateLabel?: string | null | undefined
}

export interface PreviewControls extends PreviewView {
  t: Translate
  external?: SpeechEngineState | null | undefined
  enabled: boolean
  hasText: boolean
  onToggle(): void
  onReplay: (() => void) | null
}
export interface PreviewModuleProps extends PreviewControls {
  textDraft: PreviewTextDraft
  recording: PreviewRecording | null
  showAvatars: boolean
  sample: { value: string; label: string; provider: string; providerLabel: string } | null
  onTextChange(value: string): void
  multilingual: boolean
  audioTagProvider?: import('../../text/provider-text.js').AudioTagProvider | undefined
  externalSelection?: ExternalSpeechSelection | undefined
  voiceSummary: PreviewVoiceSummary
}

export function PreviewSignal({ status }: Pick<PreviewView, 'status'>) {
  return <span className="xmimo-work-signal" data-status={status} aria-hidden="true">
    <span /><span /><span /><span /><span /><span /><span />
  </span>
}

export function PreviewAction({ t, status, enabled, hasText, onToggle, onReplay }: PreviewControls) {
  const busy = status === 'loading' || status === 'playing'
  return <>
    <Button variant="primary" className="xmimo-work-preview-action"
      aria-pressed={busy} disabled={!enabled || (!busy && !hasText)} onClick={onToggle}>
      <PlaybackIcon state={busy ? 'stop' : 'play'} />
      <span>{t(busy ? 'settings.previewStop' : status === 'error' ? 'workbench.tryAgain' : 'workbench.preview')}</span>
    </Button>
    {onReplay && <Button variant="outline" disabled={!enabled || busy} onClick={onReplay}>{t('workbench.replayPreview')}</Button>}
  </>
}

export function PreviewFeedback({ t, external, status, error, source }: PreviewControls) {
  if (!external && source === null && status === 'idle') return null
  const errorKey = error === 'save-key-first' ? 'settings.previewSaveKeyFirst'
    : error === 'voice-required' ? 'settings.doubaoVoiceRequired'
    : error === 'voice-unavailable' ? 'settings.previewErrorVoiceUnavailable'
    : error === 'resource-unavailable' ? 'settings.previewErrorResourceUnavailable'
    : error === 'stream-buffer-limit' ? 'settings.previewErrorBufferLimit'
    : error === 'api-key-not-configured'
    ? 'settings.previewErrorApiKeyMissing'
    : error === 'api-key-rejected'
      ? 'settings.previewErrorApiKeyRejected'
      : error === 'rate-limited'
        ? 'settings.previewErrorRateLimited'
        : error === 'timeout'
          ? 'settings.previewErrorTimeout'
          : error === 'local-voice-unavailable' ? 'settings.previewErrorLocalUnavailable' : error === 'autoplay-blocked' ? 'settings.previewErrorAutoplay' : 'settings.previewFailed'
  const messageKey = external && source === null && status !== 'error' ? external.ready ? 'settings.externalManaged' : 'settings.externalNotReady' : source === 'external' && status !== 'error' ? status === 'loading' ? 'settings.externalLoading' : status === 'playing' ? 'settings.externalPlaying' : 'settings.externalCompleted' : status === 'error'
    ? errorKey
    : status === 'loading'
      ? source === 'doubao' ? 'settings.previewLoadingDoubao' : source === 'fish' ? 'settings.previewLoadingFish' : source === 'breeze' ? 'settings.previewLoadingBreeze' : source === 'local' ? 'settings.previewLoadingLocal' : 'settings.previewLoadingMimo'
      : status === 'playing'
        ? source === 'doubao' ? 'settings.previewPlayingDoubao' : source === 'fish' ? 'settings.previewPlayingFish' : source === 'breeze' ? 'settings.previewPlayingBreeze' : source === 'local' ? 'settings.previewPlayingLocal' : 'settings.previewPlayingMimo'
        : source === 'doubao' ? 'settings.previewCompletedDoubao' : source === 'fish' ? 'settings.previewCompletedFish' : source === 'breeze' ? 'settings.previewCompletedBreeze' : source === 'local' ? 'settings.previewCompletedLocal'
          : source === 'mimo' ? 'settings.previewCompletedMimo' : 'settings.previewHint'
  return <small className={status === 'error' ? 'xmimo-tts-failed' : 'xmimo-work-note'} role="status">{t(messageKey)}</small>
}

export function PreviewModule(props: PreviewModuleProps & { children?: ReactNode }): ReactElement {
  const { t, external, externalSelection, textDraft, onTextChange, voiceSummary, recording, onToggle, audioTagProvider, source, enabled, children } = props
  const text = useSyncExternalStore(textDraft.subscribe, textDraft.getSnapshot, textDraft.getSnapshot) ?? t('settings.previewDefaultText')
  useEffect(() => {
    const onVisibility = () => { if (document.hidden) textDraft.flush() }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', textDraft.flush)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', textDraft.flush)
      textDraft.endEditing()
    }
  }, [textDraft])
  const countId = useId()
  const sampling = props.status === 'playing' || props.status === 'loading'
  const lastSample = props.sample && recording && props.status === 'idle' ? t('workbench.sampled').replace('{voice}', props.sample.label) : null
  const summary = props.sample && sampling ? {
    voiceLabel: props.sample.label, providerLabel: props.sample.providerLabel,
    rateLabel: voiceSummary.rateLabel, instructionLabel: null,
    avatar: { provider: props.sample.provider, id: props.sample.value },
  } : voiceSummary
  const externalTags = external?.models?.find(model => model.id === (externalSelection?.model ?? external.selection?.model))?.audioTags
  const [tagTooLong, setTagTooLong] = useState(false)
  const downloadLabel = lastSample ? `${t('settings.previewDownload')} · ${props.sample?.label}` : t(recording ? 'settings.previewDownload' : source === 'local' ? 'settings.previewDownloadLocal' : 'settings.previewDownloadUnavailable')
  const textRef = useRef<HTMLTextAreaElement>(null); const [downloads] = useState(() => new HistoryDownloads()); const [downloadFailed, setDownloadFailed] = useState(false)
  useEffect(() => () => downloads.dispose(), [downloads]); const changeText = (next: string): void => { setTagTooLong(false); setDownloadFailed(false); onTextChange(next) }
  const download = (): void => {
    if (recording === null) return; setDownloadFailed(false)
    try { downloads.downloadBlob(recording.blob, `tts-preview-${Date.now()}.${recording.format}`) } catch { setDownloadFailed(true) }
  }
  const insertTag = (tag: string, placement?: 'start'): void => {
    const textarea = textRef.current; if (textarea === null) return; const start = placement === 'start' ? 0 : textarea.selectionStart ?? text.length
    const end = placement === 'start' ? 0 : textarea.selectionEnd ?? start; const spacer = start > 0 && !/\s$/u.test(text.slice(0, start)) ? ' ' : ''
    const next = `${text.slice(0, start)}${spacer}${tag}${text.slice(end)}`
    if (next.length > PREVIEW_TEXT_LIMIT) { setTagTooLong(true); return }
    changeText(next)
    requestAnimationFrame(() => { textarea.focus(); const position = start + spacer.length + tag.length; textarea.setSelectionRange(position, position) })
  }
  return <section className="xmimo-work-panel xmimo-work-preview">
    <h2>
      <PreviewSignal status={props.status} />{t('settings.previewText')}
      <span className="xmimo-work-count" id={countId}>{text.length} / {PREVIEW_TEXT_LIMIT}</span>
    </h2>
      <div className="xmimo-tts-format">
        <div className="xmimo-tts-preview-input">
          <div className="xmimo-tts-preview-editor">
            {summary ? <div className="xmimo-tts-preview-voice-heading">
              {props.showAvatars ? <VoiceAvatar compact voice={summary.avatar} label={summary.voiceLabel} /> :
                <span className="xmimo-work-initial" aria-hidden="true">{Array.from(summary.voiceLabel)[0]}</span>}
              <strong className="xmimo-tts-preview-voice-name">{summary.voiceLabel}</strong>
              <span className="xmimo-tts-preview-voice-meta">
                <span>{summary.providerLabel}</span>
                {summary.instructionLabel ? <span>{summary.instructionLabel}</span> : null}
                {summary.rateLabel ? <span>{summary.rateLabel}</span> : null}
              </span>
            </div> : null}
            <textarea
              ref={textRef}
              value={text}
              rows={4}
              maxLength={PREVIEW_TEXT_LIMIT}
              aria-label={t('settings.previewText')}
              aria-describedby={countId}
              placeholder={t('settings.previewPlaceholder')}
              onCompositionStart={() => textDraft.setComposing(true)}
              onCompositionEnd={() => textDraft.setComposing(false)}
              onBlur={textDraft.flush}
              onChange={(event) => { changeText(event.target.value) }}
            />
          </div>
          <div className="xmimo-tts-preview-actions">
            {external ? externalTags?.length ? <AudioTagPicker provider="external" tags={externalTags} disabled={!enabled} textRef={textRef} onInsert={insertTag} t={t} /> : null : audioTagProvider ? <AudioTagPicker key={audioTagProvider} provider={audioTagProvider} multilingual={props.multilingual} disabled={!enabled || external !== null} textRef={textRef} onInsert={insertTag} t={t} /> : null}
            <div className="xmimo-tts-preview-playback-actions">
              <PreviewAction {...props} onToggle={() => { setDownloadFailed(false); onToggle() }} />
              <Tooltip label={downloadLabel} portal openOnClick side="top">
                <Button type="button" variant="outline" className="xmimo-tts-preview-download"
                  aria-label={downloadLabel} aria-disabled={!recording} onClick={download}>
                  <RiDownloadLine size={16} aria-hidden="true" /><span>{t('history.download')}</span>
                </Button>
              </Tooltip>
            </div>
          </div>
        </div>
        {lastSample && <small className="xmimo-work-note">{lastSample}</small>}
        <PreviewFeedback {...props} />
        {tagTooLong && <small className="xmimo-tts-failed" role="alert">{t('workbench.tagTooLong')}</small>}
        {downloadFailed ? <small className="xmimo-tts-failed" role="alert">{t('settings.previewDownloadFailed')}</small> : null}
        {children}
      </div>
  </section>
}
