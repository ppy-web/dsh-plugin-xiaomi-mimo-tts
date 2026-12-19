import type { ComponentProps } from 'react'
import { LuAudioLines } from 'react-icons/lu'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives/client'

// Input forwards the ref and native attributes to the field, and className to its frame.
export function WorkbenchInput({ className, ...props }: ComponentProps<typeof Input>) {
  const invalid = props['aria-invalid']
  const classes = [
    'xmimo-work-input', className,
    props.disabled && 'xmimo-work-input-disabled',
    (invalid === true || invalid === 'true') && 'xmimo-work-input-invalid',
  ]
  return <Input {...props} className={classes.filter(Boolean).join(' ')} />
}

export function VoiceIdField(props: ComponentProps<typeof Input>) {
  return <WorkbenchInput type="text" autoCapitalize="none" autoCorrect="off" autoComplete="off"
    spellCheck={false} icon={<LuAudioLines size={16} aria-hidden="true" />} {...props} />
}
