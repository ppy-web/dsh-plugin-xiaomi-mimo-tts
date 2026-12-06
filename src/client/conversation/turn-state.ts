import type { ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
export function latestTurn(chat: Pick<ChatSnapshot, 'timeline'> | undefined) {
  const turn = chat?.timeline.turnOrder.at(-1); return turn === undefined ? undefined : chat?.timeline.turns.get(turn)
}
