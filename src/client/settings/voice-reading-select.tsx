import type { ReactElement, ReactNode } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { Button, IconChevronDownOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ButtonVariant } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { TactileButton } from './controls/tactile-button.js'
export interface VoiceReadingSelectOption {
  id: string
  label: ReactNode
  icon?: ReactNode
  disabled?: boolean
}
interface VoiceReadingSelectProps {
  id?: string
  label: string
  value: string
  fallbackLabel?: string
  options: readonly VoiceReadingSelectOption[]
  disabled: boolean
  buttonVariant?: ButtonVariant | 'tactile'
  align?: 'start' | 'end'
  size?: 'sm' | 'md'
  className?: string
  rootClassName?: string
  minWidthFromAnchor?: boolean
  onSelect: (id: string) => void
}

export function VoiceReadingSelect({
  id, label, value, fallbackLabel, options, disabled, buttonVariant, size = 'sm', align = 'end', className, rootClassName, minWidthFromAnchor = false, onSelect,
}: VoiceReadingSelectProps): ReactElement {
  const [open, setOpen] = useState(false)
  const selectorRef = useRef<HTMLButtonElement>(null)
  const generatedId = useId()
  const valueId = (id ?? 'xmimo-choice-' + generatedId) + '-value'
  const expanded = open && !disabled
  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])
  const closeMenu = (): void => { setOpen(false) }
  const choose = (next: string): void => {
    const picked = options.find(option => option.id === next)
    if (disabled || !picked || picked.disabled) return
    selectorRef.current?.focus({ preventScroll: true })
    closeMenu()
    onSelect(next)
  }
  const selected = options.find(option => option.id === value)
  const selectedLabel = selected?.label ?? fallbackLabel ?? value
  const tactile = buttonVariant === 'tactile'
  const hostVariant = tactile ? undefined : buttonVariant
  const Trigger = tactile ? TactileButton : hostVariant ? Button : 'button'
  const baseClass = tactile ? undefined : hostVariant ? 'xmimo-voice-reading-button-selector' : 'xmimo-voice-reading-selector'
  const triggerClass = [baseClass, className].filter(Boolean).join(' ') || undefined
  const selector = <Trigger
    ref={selectorRef}
    id={id}
    aria-describedby={valueId}
    type="button"
    {...(hostVariant ? { variant: hostVariant, size } : {})}
    className={triggerClass}
    aria-label={label}
    aria-haspopup="menu"
    aria-expanded={expanded}
    disabled={disabled}
    onClick={() => { setOpen((current) => !current) }}
  >
    {selected?.icon}
    <span id={valueId} className="xmimo-voice-reading-selector-label">{selectedLabel}</span>
    <IconChevronDownOutlineRegular className={expanded ? 'xmimo-voice-reading-chevron xmimo-voice-reading-chevron-open' : 'xmimo-voice-reading-chevron'} />
  </Trigger>
  return <Menu
    open={expanded}
    anchor={selector}
    className={rootClassName}
    minWidthFromAnchor={minWidthFromAnchor}
    autoFocus
    items={options}
    selectedId={value}
    onSelect={choose}
    onClose={closeMenu}
    align={align}
    portal
    listClassName="xmimo-voice-reading-menu"
  />
}
