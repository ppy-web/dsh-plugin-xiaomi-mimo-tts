import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Button, Menu, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuEllipsis, LuX } from 'react-icons/lu'
import { RiCheckLine, RiDeleteBinLine, RiEditLine } from '../../icons.js'
import type { Translate } from '../../localization.js'
import { WorkbenchInput } from './workbench-input.js'

interface VoiceIdTagProps {
  voice: string; name: string | undefined; selected: boolean; disabled: boolean; t: Translate; selectRef: (element: HTMLButtonElement | null) => void; onSelect: () => void
  onSave: (name: string) => void; onRemove: () => void
}
export function VoiceIdTag({ voice, name, selected, disabled, t, selectRef, onSelect, onSave, onRemove }: VoiceIdTagProps): ReactElement {
  const [mode, setMode] = useState<'idle' | 'edit' | 'confirm'>('idle')
  const [menuOpen, setMenuOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const rootRef = useRef<HTMLSpanElement>(null)
  const labelRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const displayName = name || voice
  const label = name ? name + ' (' + voice + ')' : voice
  function reset(restoreFocus = false) {
    setMode('idle')
    if (restoreFocus) requestAnimationFrame(() => labelRef.current?.focus())
  }
  function save() {
    if (disabled) return
    onSave(draft.trim())
    reset(true)
  }
  useEffect(() => {
    if (disabled) {
      setMode('idle')
      setMenuOpen(false)
    }
  }, [disabled])
  useEffect(() => {
    if (mode === 'idle') return
    if (mode === 'edit') inputRef.current?.focus()
    else confirmRef.current?.focus()
    function onOutsidePointer(event: PointerEvent) {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setMode('idle')
    }
    document.addEventListener('pointerdown', onOutsidePointer)
    return () => document.removeEventListener('pointerdown', onOutsidePointer)
  }, [mode])

  if (mode === 'idle') return <span className="xmimo-tts-voice-id-tag" data-selected={selected}>
    <Tooltip label={label} maxWidth={260} portal openOnClick>
      <Button ref={element => { labelRef.current = element; selectRef(element) }} size="sm" variant="ghost" className="xmimo-tts-voice-id-select"
        aria-label={label} disabled={disabled} aria-pressed={selected} onClick={onSelect}>
        <span>{displayName}</span>
      </Button>
    </Tooltip>
    {!disabled && <Menu open={menuOpen} onClose={() => setMenuOpen(false)} align="end" autoFocus portal
      anchor={<Button size="sm" variant="ghost" className="xmimo-tts-voice-id-more" aria-label={t('workbench.more') + ' · ' + label}
        aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}>
        <LuEllipsis size={15} aria-hidden="true" />
      </Button>}
      items={[
        { id: 'edit', label: t('settings.voiceTagEdit'), icon: <RiEditLine size={15} aria-hidden="true" /> },
        { id: 'remove', label: t('settings.voiceTagRemove'), icon: <RiDeleteBinLine size={15} aria-hidden="true" /> },
      ]}
      onSelect={id => {
        setMenuOpen(false)
        setDraft(name || '')
        setMode(id === 'edit' ? 'edit' : 'confirm')
      }} />}
  </span>

  return <span ref={rootRef} className="xmimo-tts-voice-id-edit" data-mode={mode}
    onBlur={event => { if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) reset() }}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault()
        event.stopPropagation()
        reset(true)
      }
    }}>
    {mode === 'edit' ? <>
      <WorkbenchInput ref={inputRef} type="text" value={draft} disabled={disabled}
        aria-label={t('settings.voiceRemark')} placeholder={t('settings.voiceRemark')}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            save()
          }
        }} />
      <Tooltip label={t('settings.save')} portal>
        <Button variant="ghost" className="xmimo-tts-voice-id-save" disabled={disabled}
          aria-label={t('settings.save') + ' · ' + displayName} onClick={save}>
          <RiCheckLine size={17} aria-hidden="true" />
        </Button>
      </Tooltip>
    </> : <Button ref={confirmRef} variant="outline" className="xmimo-tts-voice-id-confirm" disabled={disabled}
      aria-label={t('settings.voiceTagConfirm') + ' · ' + displayName} onClick={onRemove}>
      <RiDeleteBinLine size={15} aria-hidden="true" />{t('settings.voiceTagConfirm')}
    </Button>}
    <Tooltip label={t('action.cancel')} portal>
      <Button variant="ghost" aria-label={t('action.cancel')} onClick={() => reset(true)}>
        <LuX size={16} aria-hidden="true" />
      </Button>
    </Tooltip>
  </span>
}
