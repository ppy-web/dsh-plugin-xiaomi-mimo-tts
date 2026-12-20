import type { ReactElement, ReactNode } from 'react'
import { useRef, useState } from 'react'
import { Button, IconChevronDownOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ButtonVariant } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { TactileButton } from './controls/tactile-button.js'
export interface VoiceReadingSelectOption { id: string; label: ReactNode; icon?: ReactNode; disabled?: boolean }
interface VoiceReadingSelectProps {
  label: string; value: string; fallbackLabel?: string; options: readonly VoiceReadingSelectOption[]; disabled: boolean; buttonVariant?: ButtonVariant | 'tactile'; align?: 'start' | 'end'
  size?: 'sm' | 'md'; className?: string; onSelect: (id: string) => void
}
export function VoiceReadingSelect({ label, value, fallbackLabel, options, disabled, buttonVariant, size = 'sm', align = 'end', className, onSelect }: VoiceReadingSelectProps): ReactElement {
  const [open, setOpen] = useState(false); const selectorRef = useRef<HTMLButtonElement>(null); const closeMenu = (): void => { setOpen(false) }
  const choose = (id: string): void => {
    const picked = options.find(option => option.id === id); if (picked?.disabled) return; selectorRef.current?.focus({ preventScroll: true }); closeMenu(); onSelect(id)
  }
  const selected = options.find((option) => option.id === value); const selectedLabel = selected?.label ?? fallbackLabel ?? value; const tactile = buttonVariant === 'tactile'
  const hostVariant = tactile ? undefined : buttonVariant; const Trigger = tactile ? TactileButton : hostVariant ? Button : 'button'
  const baseClass = tactile ? undefined : hostVariant ? 'xmimo-voice-reading-button-selector' : 'xmimo-voice-reading-selector'
  const triggerClass = [baseClass, className].filter(Boolean).join(' ') || undefined
  const selector = <Trigger
    ref={selectorRef}
    type="button"
    {...(hostVariant ? { variant: hostVariant, size } : {})}
    className={triggerClass}
    aria-label={label}
    aria-haspopup="menu"
    aria-expanded={open}
    disabled={disabled}
    onClick={() => { setOpen((current) => !current) }}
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
    listClassName="xmimo-voice-reading-menu"
  />
}
