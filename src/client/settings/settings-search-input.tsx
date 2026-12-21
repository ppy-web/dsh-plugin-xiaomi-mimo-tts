import { useEffect, useRef, useState, type ReactElement, type RefObject } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { WorkbenchInput } from './controls/workbench-input.js'
import { LuSearch, LuX } from '../icons.js'
import type { Translate } from '../localization.js'

interface SettingsSearchProps {
  t: Translate
  inputRef: RefObject<HTMLInputElement | null>
  query: string
  onQueryChange(query: string): void
  onClose(): void
}

export function SettingsSearchInput({ t, inputRef, query, onQueryChange, onClose }: SettingsSearchProps): ReactElement {
  const [text, setText] = useState(query)
  const composing = useRef(false)
  useEffect(() => { if (!composing.current) setText(query) }, [query])
  const clear = (): void => { setText(''); onQueryChange(''); inputRef.current?.focus() }

  return <div role="search" aria-label={t('settings.search')} className="xmimo-work-search">
    <WorkbenchInput ref={inputRef} type="search" icon={<LuSearch size={16} aria-hidden="true" />}
      aria-label={t('settings.search')} aria-keyshortcuts="Control+k Meta+k" placeholder={t('settings.searchPlaceholder')} value={text} autoComplete="off"
      onCompositionStart={() => { composing.current = true }}
      onCompositionEnd={event => { composing.current = false; setText(event.currentTarget.value); onQueryChange(event.currentTarget.value) }}
      onChange={event => { setText(event.currentTarget.value); if (!composing.current) onQueryChange(event.currentTarget.value) }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || composing.current || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        if (text) clear()
        else onClose()
      }}
    />
    {text && <Button size="sm" className="xmimo-work-clear" aria-label={t('settings.searchClear')} onClick={clear}>
      <LuX size={14} aria-hidden="true" />
    </Button>}
  </div>
}
