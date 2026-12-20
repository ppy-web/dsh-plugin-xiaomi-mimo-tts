import type { ReactElement, RefObject } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FieldInfo } from './field-info.js'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { RiArrowDownSLine, RiPushpinFill, RiPushpinLine } from '../../icons.js'
import { breezeAudioTagGroups, type BreezeAudioTagLanguage } from '../breeze-audio-tags.js'
import { DOUBAO_INLINE_TAG_GROUPS, FISH_INLINE_TAG_GROUPS } from '../../../text/inline-audio-tags.js'
import type { AudioTagProvider } from '../../../text/provider-text.js'
import { XIAOMI_AUDIO_TAG_GROUPS } from '../../../text/xiaomi-audio-tags.js'
import type { Translate } from '../../localization.js'
type TagSource = AudioTagProvider | 'external'
type TagGroup = { label: string; tags: readonly string[]; placement?: 'start' }
type PickerProps = {
  provider: TagSource
  multilingual?: boolean
  disabled: boolean
  textRef: RefObject<HTMLTextAreaElement | null>
  onInsert: (tag: string, placement?: 'start') => void
  t: Translate
  tags?: { value: string; name: string }[] | undefined
}

const tagHints = {
  xiaomi: 'settings.xiaomiAudioTagsHint',
  doubao: 'settings.doubaoAudioTagsHint',
  fish: 'settings.fishAudioTagsHint',
  breeze: 'settings.breezeAudioTagsHint',
  external: 'settings.externalOptionsHint',
} as const

function tagGroups(provider: TagSource, language: BreezeAudioTagLanguage, t: Translate, tags: PickerProps['tags']): readonly TagGroup[] {
  const chinese = language === 'zh'
  switch (provider) {
    case 'xiaomi': return XIAOMI_AUDIO_TAG_GROUPS.map(group => ({
      label: chinese ? group.zh : group.en,
      tags: (chinese ? group.tags : group.english).map(tag => `(${tag})`),
      ...('placement' in group ? { placement: group.placement } : {}),
    }))
    case 'doubao': return DOUBAO_INLINE_TAG_GROUPS.map(group => ({
      label: chinese ? group.zh : group.en, tags: chinese ? group.tags : group.english,
    }))
    case 'fish': return FISH_INLINE_TAG_GROUPS
    case 'breeze': return breezeAudioTagGroups(language)
    case 'external': return [{ label: t('settings.breezeAudioTags'), tags: (tags ?? []).map(tag => tag.value) }]
  }
}

export function AudioTagPicker({ provider, multilingual = false, disabled, textRef, onInsert, t, tags }: PickerProps): ReactElement {
  const [selectedLanguage, setLanguage] = useState<BreezeAudioTagLanguage>('zh'); const [open, setOpen] = useState(false); const [continuous, setContinuous] = useState(false)
  const panelId = useId(); const anchorName = `--xmimo-audio-tags-${panelId.replaceAll(':', '')}`; const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null); const panelRef = useRef<HTMLDivElement>(null); const expanded = open && !disabled
  useEffect(() => {
    if (!expanded) return
    const dismissOutside = (event: Event): void => {
      const target = event.target
      if (!(target instanceof Node) || rootRef.current?.contains(target) || panelRef.current?.contains(target) || (continuous && textRef.current?.contains(target))) return; setOpen(false)
    }
    // CSS hides an anchored panel when the trigger scrolls away. Keep aria-expanded
    // and focusable controls in sync across scroll, resize and orientation changes.
    const observer = new IntersectionObserver(([anchor]) => {
      if (anchor && !anchor.isIntersecting) setOpen(false)
    })
    if (triggerRef.current) observer.observe(triggerRef.current)
    document.addEventListener('pointerdown', dismissOutside)
    document.addEventListener('focusin', dismissOutside)
    return () => {
      observer.disconnect()
      document.removeEventListener('pointerdown', dismissOutside)
      document.removeEventListener('focusin', dismissOutside)
    }
  }, [expanded, continuous, textRef])
  useEffect(() => {
    if (!expanded) return; panelRef.current?.querySelector('button')?.focus({ preventScroll: true })
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); triggerRef.current?.focus({ preventScroll: true }) }
    }
    document.addEventListener('keydown', onKeyDown); return () => document.removeEventListener('keydown', onKeyDown)
  }, [expanded])
  const languages: readonly BreezeAudioTagLanguage[] = provider === 'breeze' && multilingual ? ['zh', 'en', 'ja', 'ko'] : ['zh', 'en']
  const language = languages.includes(selectedLanguage) ? selectedLanguage : 'zh'
  const languageLabel = { zh: t('settings.breezeAudioTagsChinese'), en: t('settings.breezeAudioTagsEnglish'), ja: '日本語', ko: '한국어' }
  const groups = expanded ? tagGroups(provider, language, t, tags) : []
  return <div ref={rootRef} className={expanded ? 'xmimo-tts-breeze-audio-tags xmimo-tts-breeze-audio-tags-open' : 'xmimo-tts-breeze-audio-tags'}>
    <button
      type="button"
      ref={triggerRef}
      style={{ anchorName }}
      className="xmimo-tts-breeze-audio-tags-toggle"
      aria-expanded={expanded}
      aria-controls={expanded ? panelId : undefined}
      aria-haspopup="dialog"
      disabled={disabled}
      onClick={() => setOpen(value => !value)}
    >
      <span>{t('settings.breezeAudioTags')}</span>
      <RiArrowDownSLine className="xmimo-tts-chevron" size={14} aria-hidden="true" focusable="false" />
    </button>
    {expanded ? createPortal(<div ref={panelRef} id={panelId} className="xmimo-ui-scope xmimo-tts-breeze-audio-tags-panel"
      role="dialog" data-window-drag-exclude aria-label={t('settings.breezeAudioTags')} style={{ positionAnchor: anchorName }}>
      <div className="xmimo-tts-settings-segmented-wrap">
        {provider !== 'external' && provider !== 'fish' && languages.map(code =>
          <Button key={code} type="button" aria-pressed={language === code} variant={language === code ? 'primary' : 'ghost'} size="sm"
            disabled={disabled} onClick={() => setLanguage(code)}>{languageLabel[code]}</Button>)}
        <FieldInfo label={t('settings.breezeAudioTags')} text={t(tagHints[provider])} />
        <Tooltip label={t('settings.audioTagsContinuousHint')} side="top" openOnClick portal>
          <Button type="button" className="xmimo-tts-audio-tags-continuous" aria-label={t('settings.audioTagsContinuous')}
            aria-pressed={continuous} variant={continuous ? 'primary' : 'ghost'} size="sm" disabled={disabled} onClick={() => setContinuous(value => !value)}>
            {continuous ? <RiPushpinFill size={14} aria-hidden="true" /> : <RiPushpinLine size={14} aria-hidden="true" />}
          </Button>
        </Tooltip>
      </div>
      {groups.map(group => <div key={group.label} className="xmimo-tts-breeze-audio-tag-group">
        <strong>{group.label}</strong>
        <div className="xmimo-tts-breeze-audio-tag-list">
          {group.tags.map(tag => <Button key={tag} type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => { if (!continuous) setOpen(false); onInsert(tag, group.placement) }}>{tag}</Button>)}
        </div>
      </div>)}
    </div>, document.body) : null}
  </div>
}
