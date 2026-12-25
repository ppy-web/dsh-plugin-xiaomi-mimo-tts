import { useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react'
import { Button, CodeBlock, Modal, SegmentedControl } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { RiCheckLine, RiFileCopyLine } from '../icons.js'
import type { Translate } from '../localization.js'
import { copyText } from './copy-text.js'
import {
  OPEN_API_CAPABILITIES,
  buildOpenApiAgentPrompt,
  buildOpenApiDocs,
  type OpenApiCopyContext,
  type OpenApiScope,
} from './open-api-catalog.js'

export type OpenApiPreviewMode = 'docs' | 'prompt'

export interface OpenApiPreviewModalProps {
  t: Translate
  open: boolean
  context: OpenApiCopyContext
  initialMode?: OpenApiPreviewMode
  initialScope?: OpenApiScope
  onClose: () => void
}

export function OpenApiPreviewModal({
  t,
  open,
  context,
  initialMode = 'prompt',
  initialScope = 'all',
  onClose,
}: OpenApiPreviewModalProps): ReactElement | null {
  const modalId = useId()
  const timerRef = useRef<number | null>(null)
  const [mode, setMode] = useState<OpenApiPreviewMode>(initialMode)
  const [scope, setScope] = useState<OpenApiScope>(initialScope)
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle')

  useEffect(() => {
    if (!open) return
    setMode(initialMode)
    setScope(initialScope)
    setCopyStatus('idle')
  }, [open, initialMode, initialScope])

  const content = useMemo(
    () => (mode === 'docs' ? buildOpenApiDocs(context, scope) : buildOpenApiAgentPrompt(context, scope)),
    [context, mode, scope],
  )
  const charCount = useMemo(() => Array.from(content).length, [content])

  useEffect(() => {
    setCopyStatus('idle')
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [content])

  useEffect(() => () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  if (!open) return null

  const handleCopy = async (): Promise<void> => {
    const ok = await copyText(content)
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (ok) {
      setCopyStatus('copied')
      timerRef.current = window.setTimeout(() => {
        setCopyStatus('idle')
        timerRef.current = null
      }, 2200)
      return
    }
    setCopyStatus('failed')
  }

  return (
    <Modal
      open
      title={t('settings.openApiPreviewTitle')}
      description={t('settings.openApiPreviewDesc')}
      closeLabel={t('settings.openApiPreviewClose')}
      onClose={onClose}
      className="xmimo-ui-scope xmimo-open-api-modal"
      contentClassName="xmimo-open-api-modal-content"
      footer={
        <>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {t('settings.openApiPreviewClose')}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            data-modal-autofocus=""
            onClick={() => { void handleCopy() }}
          >
            {copyStatus === 'copied' ? <RiCheckLine size={15} aria-hidden="true" /> : <RiFileCopyLine size={15} aria-hidden="true" />}
            <span>
              {t(copyStatus === 'copied'
                ? 'settings.openApiCopied'
                : mode === 'docs'
                  ? 'settings.openApiCopyDocs'
                  : 'settings.openApiCopyAgentPrompt')}
            </span>
          </Button>
        </>
      }
    >
      <div className="xmimo-open-api-modal-body">
        <div className="xmimo-open-api-modal-toolbar">
          <SegmentedControl<OpenApiPreviewMode>
            id={`${modalId}-mode`}
            label={t('settings.openApiPreviewTitle')}
            value={mode}
            options={[
              { value: 'prompt', label: t('settings.openApiPreviewTabPrompt') },
              { value: 'docs', label: t('settings.openApiPreviewTabDocs') },
            ]}
            onChange={setMode}
            className="xmimo-tts-settings-segmented"
          />
          <span className="xmimo-open-api-modal-count">
            {t('settings.openApiPreviewCharCount').replace('{count}', String(charCount))}
          </span>
        </div>
        <div className="xmimo-open-api-modal-scopes" role="group" aria-label={t('settings.openApiCapabilitiesTitle')}>
          <Button
            type="button"
            size="sm"
            variant={scope === 'all' ? 'primary' : 'outline'}
            aria-pressed={scope === 'all'}
            onClick={() => setScope('all')}
          >
            {t('settings.openApiPreviewScopeAll')}
          </Button>
          {OPEN_API_CAPABILITIES.map(item => (
            <Button
              key={item.id}
              type="button"
              size="sm"
              variant={scope === item.id ? 'primary' : 'outline'}
              aria-pressed={scope === item.id}
              onClick={() => setScope(item.id)}
            >
              {t(item.titleKey)}
            </Button>
          ))}
        </div>
        <div className="xmimo-open-api-modal-code">
          <CodeBlock
            code={content}
            lang="markdown"
            showHeader={false}
            copyLabel={t('settings.openApiCapCopyInfo')}
            copiedLabel={t('settings.openApiCopied')}
          />
        </div>
        {copyStatus === 'failed' ? (
          <small className="xmimo-tts-failed" role="alert">{t('settings.openApiCopyFailed')}</small>
        ) : null}
      </div>
    </Modal>
  )
}
