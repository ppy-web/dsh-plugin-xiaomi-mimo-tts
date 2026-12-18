import { useEffect, useState, type ReactEventHandler } from 'react'
export function useNestedDisclosure(parentOpen: boolean, forceOpen: boolean, openRequest = 0) {
  const [expanded, setExpanded] = useState(false); useEffect(() => { if (!parentOpen) setExpanded(false) }, [parentOpen])
  useEffect(() => { if (openRequest > 0) setExpanded(true) }, [openRequest])
  const onToggle: ReactEventHandler<HTMLDetailsElement> = event => { if (!forceOpen && parentOpen) setExpanded(event.currentTarget.open) }
  return { open: forceOpen || (parentOpen && expanded), onToggle }
}
