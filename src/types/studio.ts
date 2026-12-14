import { TTS_VOICE_DESIGN_PRESETS } from './models.js'
import { FISH_TTS_MODELS } from './providers.js'
import type { TtsProvider } from './providers.js'
import { battleThroughHeavensRoles } from '../studio-presets/battle-through-heavens.js'
export const STUDIO_MAX_LINES_PER_SCRIPT = 300
export const STUDIO_MAX_SCRIPT_TITLE_LENGTH = 80
export const STUDIO_MAX_LINE_CHARACTERS = 500
export const STUDIO_MAX_PAUSE_MS = 5000
export const STUDIO_DEFAULT_PAUSE_MS = 400
export const STUDIO_MAX_ROLES = 100
export const STUDIO_MAX_SCRIPTS = 100
export const STUDIO_MAX_TASKS = 100
export const STUDIO_MAX_STORAGE_BYTES = 1024 * 1024 * 1024
export const STUDIO_ROLE_COLORS = [ '#3b82f6', '#8b5cf6', '#f59e0b', '#10b981', '#ec4899', '#06b6d4', '#6366f1', '#f97316'] as const
export type StudioRoleProvider = TtsProvider | 'moss' | `external:${string}`
export interface StudioRole {
  id: string; name: string; color: string; provider: StudioRoleProvider; configurationId?: string; model: string; voice: string; voiceDesignPrompt?: string; speechInstruction?: string
  voiceRate: number; builtin?: boolean; enabled?: boolean; createdAt: number; updatedAt: number
}
export interface StudioRoleInput {
  id?: string; name: string; color?: string; provider: StudioRoleProvider; configurationId?: string; model?: string; voice?: string; voiceDesignPrompt?: string; speechInstruction?: string
  voiceRate?: number
}
export interface StudioLine { id: string; roleId: string; text: string; speechInstruction?: string; pauseAfterMs: number }
export interface StudioLineInput { id?: string; roleId: string; text: string; speechInstruction?: string; pauseAfterMs?: number }
export interface StudioScript { id: string; title: string; description?: string; lines: StudioLine[]; createdAt: number; updatedAt: number }
export interface StudioScriptInput { id?: string; title: string; description?: string; lines: StudioLineInput[] }
export type StudioTaskStatus = 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'canceled'
export type StudioTaskLineStatus = 'pending' | 'running' | 'completed' | 'failed'
export interface StudioTaskLine {
  lineId: string; roleId: string; roleName: string; roleColor: string; provider: StudioRoleProvider; configurationId?: string; model: string; voice: string; voiceDesignPrompt?: string
  speechInstruction?: string; voiceRate: number; text: string; pauseAfterMs: number; status: StudioTaskLineStatus; durationMs?: number; startMs?: number; endMs?: number; errorCode?: string
}
export interface StudioTask {
  id: string; scriptId?: string; title: string; status: StudioTaskStatus; createdAt: number; updatedAt: number; completedAt?: number; totalLines: number; completedLines: number
  failedLines: number; durationMs?: number; audioSize?: number; errorCode?: string; lines: StudioTaskLine[]
}
export interface StudioProgress {
  instanceId: string
  revision: number
  storageBytes: number
  progress: (Omit<StudioTask, 'lines'> & {
    lines: Pick<StudioTaskLine, 'status' | 'errorCode' | 'startMs' | 'endMs' | 'durationMs'>[]
  }) | null
}
export interface StudioSnapshot {
  instanceId?: string; revision: number; roles: StudioRole[]; scripts: StudioScript[]; tasks: StudioTask[]; storageBytes: number; maxStorageBytes: number; storageRoot?: string
}
export function pickStudioRoleColor(index: number): string { return STUDIO_ROLE_COLORS[((index % STUDIO_ROLE_COLORS.length) + STUDIO_ROLE_COLORS.length) % STUDIO_ROLE_COLORS.length]! }
export function normalizeStudioPauseMs(value: unknown, fallback = STUDIO_DEFAULT_PAUSE_MS): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback; return Math.min(STUDIO_MAX_PAUSE_MS, Math.max(0, Math.round(value)))
}
function xiaomiStudioVoiceDesign(id: typeof TTS_VOICE_DESIGN_PRESETS[number]['id']) {
  return { provider: 'xiaomi', model: 'mimo-v2.5-tts-voicedesign', voice: '', voiceDesignPrompt: TTS_VOICE_DESIGN_PRESETS.find(preset => preset.id === id)!.prompt } as const
}
export function createBuiltinStudioRoles(now = Date.now()): StudioRole[] {
  return [
    {
      id: 'builtin-narrator', name: '陆远山 · 纪录片旁白', color: '#3b82f6', ...xiaomiStudioVoiceDesign('documentary-narrator'), speechInstruction: '沉稳克制，语速舒缓，叙事纵深感强', voiceRate: 0.95, builtin: true,
      createdAt: now, updatedAt: now,
    },
    {
      id: 'builtin-moli', name: '茉莉 · 知性解说', color: '#8b5cf6', provider: 'xiaomi', model: 'mimo-v2.5-tts', voice: '茉莉', speechInstruction: '温婉知性，吐字清晰从容', voiceRate: 1, builtin: true,
      createdAt: now, updatedAt: now,
    },
    {
      id: 'builtin-night-host', name: '沈听澜 · 深夜电台主播', color: '#7c3aed', ...xiaomiStudioVoiceDesign('asmr-whisper'), speechInstruction: '像在对一个听众说话，音量平稳，短句轻轻落下', voiceRate: 0.92, builtin: true,
      createdAt: now, updatedAt: now,
    },
    {
      id: 'builtin-podcast-host', name: '许闻川 · 播客主持', color: '#b45309', ...xiaomiStudioVoiceDesign('liang-wenfeng'), speechInstruction: '男声口语，自然随和，追问简短，提到反差时有轻微笑意', voiceRate: 1,
      builtin: true, createdAt: now, updatedAt: now,
    },
    {
      id: 'builtin-chloe', name: 'Chloe · 英文女声', color: '#db2777', provider: 'xiaomi', model: 'mimo-v2.5-tts', voice: 'Chloe',
      speechInstruction: 'Speak clear, natural English with precise diction and conversational intonation.', voiceRate: 1, builtin: true, createdAt: now, updatedAt: now,
    },
    {
      id: 'builtin-dean', name: 'Dean · 英文男声', color: '#2563eb', provider: 'xiaomi', model: 'mimo-v2.5-tts', voice: 'Dean',
      speechInstruction: 'Speak clear, natural English at an even pace, with distinct pronunciation of numbers and times.', voiceRate: 1, builtin: true, createdAt: now, updatedAt: now,
    },
    {
      id: 'builtin-bite-of-china', name: '舌尖上的中国 · 美食旁白', color: '#d97706', provider: 'fish', model: FISH_TTS_MODELS[0], voice: '974cff79957e4b96b13256d90df4ff11',
      speechInstruction: '浑厚温润，语速舒缓，字里行间带着烟火气与仪式感', voiceRate: 0.96, builtin: true, createdAt: now, updatedAt: now,
    },
    {
      id: 'builtin-leather-hawker', name: '大喇叭老陈 · 街头叫卖', color: '#ef4444', provider: 'xiaomi', model: 'mimo-v2.5-tts-voicedesign', voice: '',
      voiceDesignPrompt: '成年男性35-45岁，普通话带一点接地气的市井江湖气，嗓门洪亮厚实、穿透力极强，中气十足略带微哑的扩音喇叭质感，语速偏快有强节奏感，抑扬顿挫夸张有力，街头清仓甩卖广播与夜市叫卖场景。',
      speechInstruction: '像拿大喇叭在街头清仓甩卖，字字铿锵、气势拉满，关键数字和金额重读强调', voiceRate: 1.08, builtin: true, createdAt: now, updatedAt: now,
    },
    ...battleThroughHeavensRoles.map(role => ({ ...role, provider: 'doubao' as const, model: 'seed-tts-2.0', builtin: true, createdAt: now, updatedAt: now })),
  ]
}
