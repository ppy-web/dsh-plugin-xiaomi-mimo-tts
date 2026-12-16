import type { ChatSnapshot, ChatConversationViewNode, AssistantChatData, AssistantBlock, TurnTailChatData } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { LiveMessageIdentity } from '../playback/types.js'
import type { FoldedReplies } from './automatic-reading.js'
import { latestTurn } from './turn-state.js'

type ChatNodes = readonly ChatConversationViewNode[]
function assistantData(node: ChatConversationViewNode): AssistantChatData | null {
  return node.kind === 'assistant-step' ? node.data as AssistantChatData : null
}
const assistantNodeCache = new WeakMap<ChatNodes, Map<string, NonNullable<AssistantChatData['finalNode']>>>()
function findAssistantNode(nodes: ChatNodes, messageId: string): AssistantChatData['finalNode'] {
  let byId = assistantNodeCache.get(nodes)
  if (!byId) {
    byId = new Map()
    for (const node of nodes) {
      const final = assistantData(node)?.finalNode
      if (final?.messageId !== undefined && !byId.has(final.messageId)) byId.set(final.messageId, final)
    }
    assistantNodeCache.set(nodes, byId)
  }
  return byId.get(messageId)
}
export function runningAssistant(nodes: ChatNodes): AssistantChatData | null {
  let latest: ChatConversationViewNode | undefined
  for (const node of nodes) {
    const data = assistantData(node)
    if (data?.status === 'running' && (!latest || node.anchorSeq > latest.anchorSeq)) latest = node
  }
  return latest ? assistantData(latest) : null
}
export function finalAssistantMessageId(chat: ChatSnapshot): string | null {
  const turn = latestTurn(chat); if (turn?.end?.data.reason.kind !== 'completed') return null
  for (const key of chat.locations.getTurn(turn.turn)) {
    const node = chat.nodes.get(key)
    if (node?.kind === 'turn-tail') { const final = (node.data as TurnTailChatData).closing?.finalNode; return final?.interrupted ? null : final?.messageId ?? null }
  }
  return null
}
export function messageText(nodes: ChatNodes, messageId: string): string {
  const node = findAssistantNode(nodes, messageId); return node ? assistantText(node.blocks) : ''
}
export function messageTime(nodes: ChatNodes, messageId: string): number | null { return findAssistantNode(nodes, messageId)?.time ?? null }
export function automaticAssistantMessageId(chat: ChatSnapshot, mode: FoldedReplies): string | null {
  const turn = latestTurn(chat); if (turn?.end?.data.reason.kind !== 'completed') return null; if (mode === 'final') return finalAssistantMessageId(chat)
  let latest: AssistantChatData['finalNode']
  for (const step of turn.steps) {
    const final = step.data.get('assistant-step')?.finalNode
    if (final && !final.interrupted && (!latest || final.seq > latest.seq)) latest = final
  }
  return latest?.messageId ?? null
}
export function assistantText(blocks: readonly AssistantBlock[]): string {
  return blocks.filter((block): block is { kind: 'text'; text: string } => block.kind === 'text' && typeof block.text === 'string').map(block => block.text).join('\n\n')
}
export function finalLiveMessage(nodes: ChatNodes, turn: number, step: number): LiveMessageIdentity | null {
  for (const node of nodes) {
    const final = assistantData(node)?.finalNode
    if (final?.messageId !== undefined && final.turn === turn && final.step === step) {
      return { messageId: final.messageId, turn: final.turn, step: final.step, text: assistantText(final.blocks), interrupted: final.interrupted === true }
    }
  }
  return null
}
export function messageLiveIdentity(nodes: ChatNodes, messageId: string): Pick<LiveMessageIdentity, 'turn' | 'step'> | null {
  const node = findAssistantNode(nodes, messageId); return node ? { turn: node.turn, step: node.step } : null
}
