import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'

export const QQBOT_FILE_TOOL = 'qqbot_send_file'
const deliveries = new Map<string, { agent: Agent; verified: boolean }>()

/** Only the fixed Host delivery program and its child calls carry this authority. */
export function trackQqbotDelivery(id: string, agent: Agent, verified: boolean): () => void {
  deliveries.set(id, { agent, verified })
  return () => { deliveries.delete(id) }
}

export function isQqbotDelivery(exec: Pick<ToolExecution, 'rootCallId' | 'callId' | 'agent'>, verified = false): boolean {
  const delivery = deliveries.get(exec.rootCallId ?? exec.callId)
  return delivery?.agent === exec.agent && delivery !== undefined && (!verified || delivery.verified)
}
