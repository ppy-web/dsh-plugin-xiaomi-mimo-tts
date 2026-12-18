import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TtsSettings } from '../../types/settings.js'

type Scope = ConfigForm<TtsSettings>
const requests = new WeakMap<Scope, { pending: boolean; listeners: Set<() => void> }>()
function state(scope: Scope) {
  let value = requests.get(scope)
  if (!value) { value = { pending: false, listeners: new Set() }; requests.set(scope, value) }
  return value
}
export function requestCallSettings(scope: Scope): void {
  const value = state(scope)
  value.pending = true
  for (const listener of value.listeners) listener()
}
export function subscribeCallSettings(scope: Scope, open: () => void): () => void {
  const value = state(scope)
  const consume = () => { if (value.pending) { value.pending = false; open() } }
  value.listeners.add(consume)
  consume()
  return () => { value.listeners.delete(consume) }
}
