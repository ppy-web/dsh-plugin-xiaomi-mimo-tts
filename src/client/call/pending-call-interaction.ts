export function pendingCallInteraction(value: unknown): 'approval' | 'plan' | 'question' | undefined {
  if (!value || typeof value !== 'object') return
  const item = value as { kind?: unknown; questions?: { intent?: { kind?: unknown } }[] }
  if (item.kind === 'approval') return 'approval'
  if (item.kind === 'plan-review') return 'plan'
  if (item.kind !== 'question') return
  const questions = Array.isArray(item.questions) ? item.questions : []
  if (questions.some(question => question?.intent?.kind === 'approval')) return 'approval'
  if (questions.some(question => question?.intent?.kind === 'plan-review')) return 'plan'
  return 'question'
}
