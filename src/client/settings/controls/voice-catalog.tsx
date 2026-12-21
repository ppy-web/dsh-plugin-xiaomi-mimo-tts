import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { copyText } from '../copy-text.js'
import { WorkbenchInput } from './workbench-input.js'
import { LuCheck, LuCopy, LuSearch } from 'react-icons/lu'
import { PlaybackIcon } from '../../playback/playback-icon.js'
import type { Translate } from '../../localization.js'
import type { VoicePickerPreset } from './built-in-voice-picker.js'
import { VoiceGenderIcon } from './voice-gender-icon.js'
import { FieldInfo } from './field-info.js'

export interface CatalogPreview {
  t: Translate
  active: string | null
  showAvatars: boolean
  enabled: boolean
  sample(value: string, label: string): void
}

interface CatalogProps {
  copyId?: boolean
  value: string
  label: string
  disabled: boolean
  presets: readonly VoicePickerPreset[]
  onChange(value: string): void
  preview: CatalogPreview
}

function CopyVoiceId({ value, t }: { value: string; t: Translate }) {
  const [copied, setCopied] = useState<boolean | null>(null)
  useEffect(() => {
    if (copied === null) return
    const timer = window.setTimeout(() => setCopied(null), 2400)
    return () => window.clearTimeout(timer)
  }, [copied])
  const action = t(copied === null ? 'workbench.copyVoiceId' : copied ? 'workbench.voiceIdCopied' : 'workbench.voiceIdCopyFailed')
  const Icon = copied ? LuCheck : LuCopy
  return <Tooltip label={action + ' · ' + value} openOnClick portal>
    <Button size="sm" aria-label={action + ' · ' + value} onClick={async () => setCopied(await copyText(value))}>
      <Icon size={14} aria-hidden="true" /><span aria-hidden="true">ID</span><span className="xmimo-tts-sr-only" role="status">{copied !== null && action}</span>
    </Button>
  </Tooltip>
}

export function VoiceCatalog({ copyId, presets, value, disabled, label, onChange, preview }: CatalogProps) {
  const { t } = preview
  const [query, setQuery] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const words = query.normalize('NFKC').toLowerCase().split(/\s+/u).filter(Boolean)
  const items = words.length ? presets.filter(preset => {
    const text = [preset.label, preset.value, preset.summary, preset.languageBadge, preset.ageBadge, preset.gender].join(' ').normalize('NFKC').toLowerCase()
    return words.every(word => text.includes(word))
  }) : presets
  const current = Math.max(0, items.findIndex(item => item.value === value))
  const [focusIndex, setFocusIndex] = useState(current)
  const cursor = focusIndex < items.length ? focusIndex : current
  useEffect(() => {
    const root = list.current
    const selected = root?.querySelector<HTMLElement>('[aria-pressed="true"][data-voice]')
    if (root && selected && !root.contains(document.activeElement)) root.scrollTop = selected.offsetTop - (root.clientHeight - selected.offsetHeight) / 2
  }, [value])
  const move = (event: KeyboardEvent, index: number, sample = false) => {
    if (!list.current || !['Home', 'End', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const rows = list.current.querySelectorAll<HTMLElement>('.xmimo-work-voice')
    const step = ['ArrowUp', 'ArrowLeft', 'End'].includes(event.key) ? -1 : 1
    let next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : index + step
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const columns = getComputedStyle(list.current).gridTemplateColumns.split(' ').length
      // The custom ID option occupies the first row on its own.
      const first = items[0]?.fullWidth ? 1 : 0
      if (index >= first) {
        const column = (index - first) % columns
        next = index + step * columns
        if (next < first) next = first && !sample ? 0 : index + Math.floor((items.length - 1 - index) / columns) * columns
        if (next >= items.length) next = first && !sample ? 0 : first + column
      }
    }
    for (let i = 0; i < items.length; i++) {
      const row = rows[(next + items.length + i * step) % items.length]
      const target = row?.querySelector<HTMLButtonElement>(sample ? '.xmimo-work-sample:enabled' : '[data-voice]:enabled')
      if (target) { target.focus(); return }
    }
  }
  const firstPlayable = items.findIndex(item => !item.fullWidth)
  const sampleCursor = items[cursor]?.fullWidth ? firstPlayable : cursor
  return <div className="xmimo-work-catalog">
    <div className="xmimo-work-catalog-tools">
      <WorkbenchInput type="search" value={query} aria-label={t('workbench.findVoice')} placeholder={t('workbench.findVoice')}
        icon={<LuSearch size={15} aria-hidden="true" />} onChange={event => {
          setQuery(event.currentTarget.value)
          setFocusIndex(0)
          if (list.current) list.current.scrollTop = 0
        }} />
      {copyId && value && presets.some(item => item.value === value && !item.fullWidth) && <CopyVoiceId key={value} value={value} t={t} />}
    </div>
    <div ref={list} role="group" aria-label={label} className="xmimo-work-voices">
      {items.length === 0 && <p role="status" className="xmimo-work-note">{t('workbench.noVoice')}</p>}
      {items.map((item, index) => {
        const active = preview.active === item.value
        const sampleLabel = active ? t('settings.previewStop') : t('workbench.previewOne').replace('{voice}', item.label)
        return <div key={item.id} className="xmimo-work-voice" data-full={item.fullWidth || undefined} data-selected={item.value === value}>
          <Button data-voice={item.id} aria-pressed={item.value === value} disabled={disabled}
            tabIndex={cursor === index ? 0 : -1} onFocus={() => setFocusIndex(index)}
            onKeyDown={event => move(event, index)} onClick={() => onChange(item.value)}>
            {preview.showAvatars || item.fullWidth ? item.avatar : <span className="xmimo-work-initial" aria-hidden="true">{Array.from(item.label)[0]}</span>}
            <span className="xmimo-work-link-title">
              <span>{item.label}{item.gender && <VoiceGenderIcon gender={item.gender} t={t} />}</span>
              <small>{[item.languageBadge, item.ageBadge, item.fullWidth ? '' : item.summary].filter(Boolean).join(' · ')}</small>
            </span>
            {item.value === value && <LuCheck size={17} aria-hidden="true" />}
          </Button>
          {item.fullWidth ? <FieldInfo label={item.label} text={item.summary} /> : <Tooltip label={sampleLabel} side="top" portal openOnClick>
            <Button size="sm" className="xmimo-work-sample" disabled={!preview.enabled} aria-label={sampleLabel}
              tabIndex={sampleCursor === index ? 0 : -1} aria-pressed={active}
              onFocus={() => setFocusIndex(index)} onKeyDown={event => move(event, index, true)}
              onClick={() => preview.sample(item.value, item.label)}>
              <PlaybackIcon state={active ? 'stop' : 'play'} />
            </Button>
          </Tooltip>}
        </div>
      })}
    </div>
  </div>
}
