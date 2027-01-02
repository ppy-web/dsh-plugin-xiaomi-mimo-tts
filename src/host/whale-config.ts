import z from '@deepseek-ai/schemastery'
import type { Volatile } from '@deepseek-ai/cordis'
import { readFileSync } from 'node:fs'
import { DEFAULT_WHALE_PERSONA, resolveQqPersona, WHALE_PERSONA_LIMITS } from '../types/whale.js'
import type { StoredQqPersona, WhaleSettings } from '../types/whale.js'
export { DEFAULT_WHALE_PERSONA } from '../types/whale.js'
export type { WhalePersona, WhaleSettings } from '../types/whale.js'
const messages = (language: string) => JSON.parse(readFileSync(new URL(`./locale/qqbot/${language}.json`, import.meta.resolve('dsh-xiaomi-tts/package.json')), 'utf8')).config
export function whaleConfigFields(supportsHiddenPreset: boolean) {
  const zh = messages('zh'), en = messages('en')
  const Persona = z.object({
    custom: z.boolean(),
    name: z.string().min(1).max(WHALE_PERSONA_LIMITS.name),
    selfReference: z.string().min(1).max(WHALE_PERSONA_LIMITS.selfReference).default('我'),
    userAddress: z.string().max(WHALE_PERSONA_LIMITS.userAddress).default(''),
    relationship: z.string().max(WHALE_PERSONA_LIMITS.relationship).default(''), personality: z.string().max(WHALE_PERSONA_LIMITS.personality).default(''),
    replyStyle: z.string().max(WHALE_PERSONA_LIMITS.replyStyle).default(''),
    likes: z.string().max(WHALE_PERSONA_LIMITS.likes).default(''), boundaries: z.string().max(WHALE_PERSONA_LIMITS.boundaries).default(''),
  }).i18n({ zh: zh.persona, en: en.persona })
  const Memory = z.object({ enabled: z.boolean().default(true) }) .i18n({ zh: zh.memory, en: en.memory })
  const Memes = z.object({ enabled: z.boolean().default(true) }) .i18n({ zh: zh.memes, en: en.memes })
  return {
    persona: Persona.default(DEFAULT_WHALE_PERSONA).volatile(),
    memory: Memory.default({ enabled: true }).volatile(),
    memes: Memes.default({ enabled: true }).volatile(),
    restrictDesktopTools: z.boolean().default(false).i18n({ zh: zh.restrictDesktopTools, en: en.restrictDesktopTools }).volatile(),
    ...(supportsHiddenPreset ? {
      showPresetInPicker: z.boolean().default(true).i18n({ zh: zh.showPresetInPicker, en: en.showPresetInPicker }).volatile(),
    } : {}),
  }
}
export interface WhaleConfig {
  persona: Volatile<StoredQqPersona>
  memory: Volatile<WhaleSettings['memory']>
  memes: Volatile<NonNullable<WhaleSettings['memes']>>
  restrictDesktopTools?: Volatile<boolean>
  showPresetInPicker?: Volatile<boolean>
}
export function readWhaleConfig(config: WhaleConfig): WhaleSettings {
  return {
    persona: resolveQqPersona(config.persona.get()), memory: config.memory.get(), memes: config.memes.get(),
    restrictDesktopTools: config.restrictDesktopTools?.get() ?? false,
    ...(config.showPresetInPicker ? { showPresetInPicker: config.showPresetInPicker.get() } : {}),
  }
}
