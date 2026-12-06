import type { ReactElement, ReactNode } from 'react'
import { useRef, useState } from 'react'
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
  /** Accessible name of the control (the row title). */
  label: string
  /** Currently selected option id. */
  value: string
  /** Shown when the value matches no option (a stored custom id). */
  fallbackLabel?: string
  options: readonly VoiceReadingSelectOption[]
  disabled: boolean
  /** Override the settings-row capsule with a Host button variant or a raised trigger. */
  buttonVariant?: ButtonVariant | 'tactile'
  align?: 'start' | 'end'
  className?: string
  onSelect: (id: string) => void
}

/**
 * Capsule selector pill plus anchored menu, mirroring the Host settings rows
 * (`packages/client/ui-chat/src/client/settings/PreferenceRow.tsx` and
 * `packages/client/locale/src/client/LanguageRow.tsx` in the harness source): a
 * borderless 36px pill on the module surface that opens the shared `Menu` with
 * a check on the selected row. Choosing returns focus to the pill before the
 * value is published, exactly like the Host rows.
 */
export function VoiceReadingSelect({ label, value, fallbackLabel, options, disabled, buttonVariant, align = 'end', className, onSelect }: VoiceReadingSelectProps): ReactElement {
  const [open, setOpen] = useState(false)
  const selectorRef = useRef<HTMLButtonElement>(null)
  const closeMenu = (): void => {
    setOpen(false)
  }
  const choose = (id: string): void => {
    const picked = options.find(option => option.id === id)
    if (picked?.disabled) return
    selectorRef.current?.focus({ preventScroll: true })
    closeMenu()
    onSelect(id)
  }
  const selected = options.find((option) => option.id === value)
  const selectedLabel = selected?.label ?? fallbackLabel ?? value
  const tactile = buttonVariant === 'tactile'
  const hostVariant = tactile ? undefined : buttonVariant
  const Trigger = tactile ? TactileButton : hostVariant ? Button : 'button'
  const baseClass = tactile ? undefined : hostVariant ? 'xmimo-voice-reading-button-selector' : 'xmimo-voice-reading-selector'
  const triggerClass = [baseClass, className].filter(Boolean).join(' ') || undefined
  const selector = <Trigger
    ref={selectorRef}
    type="button"
    {...(hostVariant ? { variant: hostVariant, size: 'sm' as const } : {})}
    className={triggerClass}
    aria-label={label}
    aria-haspopup="menu"
    aria-expanded={open}
    disabled={disabled}
    onClick={() => {
      setOpen((current) => !current)
    }}
  >
    {selected?.icon}
    <span className="xmimo-voice-reading-selector-label">{selectedLabel}</span>
    <IconChevronDownOutlineRegular className={open && !disabled ? 'xmimo-voice-reading-chevron xmimo-voice-reading-chevron-open' : 'xmimo-voice-reading-chevron'} />
  </Trigger>

  return <Menu
    open={open && !disabled}
    anchor={selector}
    items={options}
    selectedId={value}
    onSelect={choose}
    onClose={closeMenu}
    align={align}
    portal
    // The list is portaled to document.body, outside our subtree, so this class
    // is the only style hook that reaches the dropdown card (Menu.tsx
    // `listClassName`). voice-reading.css caps its height at 300px there.
    listClassName="xmimo-voice-reading-menu"
  />
}
