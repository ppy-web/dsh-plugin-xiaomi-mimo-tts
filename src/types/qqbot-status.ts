/** What the Host can determine without starting a QQ send. */
export type QqToolStatus = 'available' | 'missing' | 'unknown'

/** Tool declarations observed on the latest verified QQ reply. */
export interface QqLastTurnStatus {
  time: number
  sender: QqToolStatus
  voice: QqToolStatus
}

export interface QqbotStatus {
  toolsReady: boolean
  relayReady: boolean
  sender: QqToolStatus
  lastTurn: QqLastTurnStatus | null
}
