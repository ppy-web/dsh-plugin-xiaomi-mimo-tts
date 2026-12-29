import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Translate } from '../localization.js'
import { CallCaption } from './call-caption.js'
import { normalizeSingleLineCaption } from './call-caption-marquee.js'
import type { CallSession, CallView } from './call-session.js'

export function Duration({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!since) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [since])
  const seconds = since ? Math.max(0, Math.floor((now - since) / 1000)) : 0
  return <time>{[Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, '0')).join(':')}</time>
}

type SessionRef = RefObject<CallSession | null>

export function useCallDraft(call: SessionRef, disabled: boolean) {
  const [editingDraft, setEditingDraft] = useState(false)
  useEffect(() => {
    if (!editingDraft || !disabled) return
    call.current?.endDraftEdit()
    setEditingDraft(false)
  }, [call, editingDraft, disabled])

  function editDraft() {
    if (!call.current?.beginDraftEdit()) return
    setEditingDraft(true)
  }
  function finishDraftEdit() {
    call.current?.endDraftEdit()
    setEditingDraft(false)
  }
  function transferDraft(): boolean {
    if (!call.current?.transferDraft()) return false
    setEditingDraft(false)
    return true
  }
  return { editingDraft, editDraft, finishDraftEdit, transferDraft }
}

interface CaptionProps {
  t: Translate
  call: SessionRef
  view: CallView
  draft: ReturnType<typeof useCallDraft>
  caption: string
  label: string
  companion: boolean
  showCaption: boolean
  hasCallError: boolean
  immersiveSurface: boolean
}

export function CallWindowCaption(props: CaptionProps) {
  const { t, call, view, draft, caption, label, companion, showCaption, hasCallError, immersiveSurface } = props
  const { editingDraft, editDraft, finishDraftEdit } = draft
  const draftTextId = useId()
  const draftButtonRef = useRef<HTMLButtonElement>(null)
  const restoreDraftFocus = useRef(false)
  useLayoutEffect(() => {
    if (!editingDraft && restoreDraftFocus.current) {
      restoreDraftFocus.current = false
      draftButtonRef.current?.focus()
    }
  }, [editingDraft])
  const hasActiveCaption = Boolean(caption)
  const isDraft = !companion && (view.holding || view.phase === 'queued') && (!!view.transcript.trim() || editingDraft)
  const displayCaption = caption || (!companion && view.holding ? t('call.holdHint') : '')
  const showingCaption = editingDraft || (isDraft ? Boolean(displayCaption.trim()) : Boolean(showCaption && normalizeSingleLineCaption(displayCaption)))

  return <div className="xmimo-call-meta">
    {hasCallError ? <div className="xmimo-call-caption xmimo-call-caption-error" role="alert">{label}</div>
      : <div className="xmimo-call-caption-slot" data-draft={isDraft && showingCaption}>
        {showingCaption ? isDraft
          ? editingDraft ? <textarea autoFocus className="xmimo-call-caption xmimo-call-draft-editor" data-active="true" data-draft="true"
              aria-label={t('call.editDraft')} rows={3} value={view.transcript}
              onChange={event => call.current?.updateDraft(event.target.value)} onBlur={finishDraftEdit}
              onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                event.stopPropagation()
                restoreDraftFocus.current = true
                event.currentTarget.blur()
              } }} />
            : <Tooltip side="top" label={t('call.editDraftHint')} portal>
              <button ref={draftButtonRef} type="button" className="xmimo-call-caption xmimo-call-draft-edit" data-active={hasActiveCaption} data-draft="true"
                aria-label={t('call.editDraft')} aria-describedby={draftTextId} onClick={editDraft}><span id={draftTextId}>{displayCaption}</span></button>
            </Tooltip>
          : <CallCaption text={displayCaption} active={hasActiveCaption} immersive={immersiveSurface} />
          : companion ? null
          : <div className="xmimo-call-timer"><Duration since={view.since} /></div>}
      </div>}
  </div>
}
