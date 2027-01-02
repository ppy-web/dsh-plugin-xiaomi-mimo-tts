import template from '../../skills/qqbot-whale-girl/default-persona.json' with { type: 'json' }
import { TTS_TOOLS } from '../tool-names.js'

export const DEFAULT_WHALE_PERSONA = { ...template }
export type WhalePersona = typeof DEFAULT_WHALE_PERSONA
export type StoredQqPersona = Partial<WhalePersona> & { custom?: boolean }
export const EMPTY_QQ_PERSONA: WhalePersona = {
  name: '', selfReference: '我', userAddress: '', relationship: '', personality: '', replyStyle: '', likes: '', boundaries: '',
}
export const WHALE_PERSONA_LIMITS: Readonly<Record<keyof WhalePersona, number>> = {
  name: 60, selfReference: 40, userAddress: 40, relationship: 1000, personality: 1200, replyStyle: 1200, likes: 1000, boundaries: 1200,
}
export interface WhaleSettings {
  persona: WhalePersona
  memory: { enabled: boolean }
  memes?: { enabled: boolean }
  /** Absent when the host cannot hide individual presets. */
  showPresetInPicker?: boolean
  /** Safety switch for restricting desktop tools during QQ turns. Off by default. */
  restrictDesktopTools?: boolean
}
export const DEFAULT_WHALE_SETTINGS: WhaleSettings = {
  persona: DEFAULT_WHALE_PERSONA, memory: { enabled: true }, memes: { enabled: true }, showPresetInPicker: true, restrictDesktopTools: false,
}

const fields = Object.keys(WHALE_PERSONA_LIMITS) as (keyof WhalePersona)[]
export function isDefaultPersona(persona: WhalePersona): boolean {
  return fields.every(field => persona[field] === DEFAULT_WHALE_PERSONA[field])
}

// Earlier field-level writes could persist the entire initial form alongside a single edit.
const initialForm: WhalePersona = {
  ...EMPTY_QQ_PERSONA, name: DEFAULT_WHALE_PERSONA.name, userAddress: DEFAULT_WHALE_PERSONA.userAddress,
  relationship: '蓝色鲸鱼娘女仆', likes: '米饭，只在聊吃饭、询问喜好或对方主动接梗时提及',
  replyStyle: '日常回复默认一到三句短话，优先直接回答，不总结、不复述问题、不额外寒暄；仅在明确要求时展开。',
}
const templateDetails = ['relationship', 'likes', 'personality', 'replyStyle'] as const
const previousReplyStyle = DEFAULT_WHALE_PERSONA.replyStyle.replace(TTS_TOOLS.speak, 'speak')

export function resolveQqPersona(input: StoredQqPersona): WhalePersona {
  const persona = { ...EMPTY_QQ_PERSONA }
  for (const key of fields) persona[key] = input[key] ?? persona[key]
  if (!input.custom && persona.replyStyle === previousReplyStyle) persona.replyStyle = DEFAULT_WHALE_PERSONA.replyStyle
  const empty = fields.every(key => persona[key] === EMPTY_QQ_PERSONA[key] || !persona[key].trim())
  if (empty || (!input.custom && fields.every(key => persona[key] === initialForm[key]))) {
    return { ...DEFAULT_WHALE_PERSONA }
  }

  // New saves explicitly mark user input, even if it quotes a built-in field verbatim.
  if (!input.custom && persona.name !== DEFAULT_WHALE_PERSONA.name) {
    for (const original of [initialForm, DEFAULT_WHALE_PERSONA]) {
      if (!templateDetails.some(key => original[key] && persona[key] === original[key])) continue
      for (const key of fields) {
        if (persona[key] === original[key]) persona[key] = EMPTY_QQ_PERSONA[key]
      }
    }
  }
  if (!persona.name.trim()) persona.name = '助手'
  return persona
}
