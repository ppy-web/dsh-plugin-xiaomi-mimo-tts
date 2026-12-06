import type {} from '@deepseek-ai/dsh-client-locale/client'
import { NS, coreZh, coreEn } from './core-localization.js'
import { historyZh, historyEn } from './history/history-copy.js'
import { sidebarZh, sidebarEn } from './settings/sidebar-copy.js'
import { whaleZh, whaleEn } from './settings/whale-copy.js'
import { passportZh, passportEn } from './settings/passport-copy.js'
import { studioZh, studioEn } from './studio/studio-copy.js'
import { workbenchZh, workbenchEn } from './settings/workbench-copy.js'
export { NS }
export const zh = { ...coreZh, ...historyZh, ...sidebarZh, ...whaleZh, ...passportZh, ...studioZh, ...workbenchZh } as const
export const en: Record<keyof typeof zh, string> = { ...coreEn, ...historyEn, ...sidebarEn, ...whaleEn, ...passportEn, ...studioEn, ...workbenchEn }
export type LocaleKey = keyof typeof zh
export type Translate = (key: LocaleKey) => string
