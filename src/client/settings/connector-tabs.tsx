import { useId, useRef, useState, type ReactNode } from 'react'
import { SegmentedControl } from '@deepseek-ai/dsh-client-ui-primitives/client'

// Keep inactive panels mounted so the transfer list, persona editor and device status
// retain their local state while the user moves between sections of one form.
export function useConnectorTabs<T extends string>(label: string, initial: T, options: { value: T; label: string }[], action?: ReactNode) {
  const id = useId()
  const bar = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<T>(initial)
  return {
    bar: <div ref={bar} className="xmimo-connector-tabs">
      <SegmentedControl id={id} label={label} value={active} options={options} onChange={value => {
        if (active === value) return
        setActive(value)
        const container = bar.current?.closest('.xmimo-tts-component-modal-content > :last-child')
        if (container) container.scrollTop = 0
      }} />
      {action}
    </div>,
    panel: (value: T) => ({
      id: id + '-' + value + '-panel',
      role: 'tabpanel',
      'aria-labelledby': id + '-' + value,
      className: 'xmimo-connector-panel',
      hidden: active !== value,
    }),
  }
}
