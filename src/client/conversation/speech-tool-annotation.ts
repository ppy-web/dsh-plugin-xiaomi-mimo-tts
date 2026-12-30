import { createElement, useMemo } from 'react'
import type { ChatSnapshot, ToolCallBlock, ToolChatData, UseChat } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { Translate, LocaleKey } from '../localization.js'

interface CallIdentity { toolName: string; callId: string }

// 0.4.0 does not declare this optional outlet. slots.inject waits for its owner.
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    'tool.call.annotation': { kind: 'list'; scope: 'session'; inline: true; owner: CallIdentity }
  }
}

const receipts = {
  voice_call: ['connected', 'declined', 'missed', 'cancelled', 'failed', 'ended', 'expired', 'suppressed', 'offline', 'reported'],
  speak: ['file', 'qqbot', 'delivered'],
} as const
type SpeechTool = keyof typeof receipts
type ReceiptKey = `receipt.${typeof receipts[SpeechTool][number]}` & LocaleKey

// Share the initial lookup across mounted rows. Nested program calls live under their root Chat node.
const owners = new WeakMap<ChatSnapshot, Map<string, string>>()
function ownerKey(chat: ChatSnapshot, id: string) {
  let index = owners.get(chat)
  if (!index) {
    index = new Map()
    for (const node of chat.nodes.values()) {
      if (node.kind !== 'tool-call') continue
      const pending = [(node.data as ToolChatData).root]
      while (pending.length) {
        const call = pending.pop()!
        if (call.name === 'voice_call' || call.name === 'speak') index.set(call.callId, node.key)
        pending.push(...call.subCalls)
      }
    }
    owners.set(chat, index)
  }
  return index.get(id)
}

export function receiptSelector(tool: SpeechTool, id: string) {
  let key: string | undefined
  let previous: ToolCallBlock | undefined
  let label: ReceiptKey | undefined
  return (chat: ChatSnapshot): ReceiptKey | undefined => {
    if (!key || !chat.nodes.get(key)) key = ownerKey(chat, id)
    const node = key && chat.nodes.get(key)
    const root = node && node.kind === 'tool-call' ? (node.data as ToolChatData).root : undefined
    if (root === previous) return label
    previous = root
    label = undefined
    if (!root) return
    const pending = [root]
    while (pending.length) {
      const call = pending.pop()!
      if (call.callId !== id) {
        pending.push(...call.subCalls)
        continue
      }
      if (call.name !== tool || !('kind' in call) || call.kind !== 'tool-result' || call.isError) return
      const status = (call.meta as { xiaomiSpeech?: unknown } | undefined)?.xiaomiSpeech
      const receipt = receipts[tool].find(value => value === status)
      if (receipt) label = `receipt.${receipt}`
      return label
    }
    key = undefined
  }
}

interface Props extends CallIdentity { useChat: UseChat; t: Translate }

function Receipt({ toolName, callId, useChat, t }: Props & { toolName: SpeechTool }) {
  const select = useMemo(() => receiptSelector(toolName, callId), [toolName, callId])
  const label = useChat(select)
  return label ? createElement('span', {
    style: { color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' },
  }, t(label)) : null
}

export function SpeechToolAnnotation(props: Props) {
  const { toolName } = props
  if (toolName !== 'speak' && toolName !== 'voice_call') return null
  return createElement(Receipt, { ...props, toolName })
}
