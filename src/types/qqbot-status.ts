export type QqToolStatus = 'available' | 'missing' | 'unknown'
export interface QqLastTurnStatus { time: number; sender: QqToolStatus; voice: QqToolStatus }
export interface QqbotStatus { toolsReady: boolean; relayReady: boolean; sender: QqToolStatus; lastTurn: QqLastTurnStatus | null }
