export const VOICE_GENDERS = ['female', 'male'] as const
export const VOICE_LANGUAGES = ['zh', 'en', 'ja', 'ko'] as const
export const VOICE_AGE_GROUPS = ['child', 'teen', 'young', 'adult', 'middle', 'elder'] as const
export type VoiceGender = typeof VOICE_GENDERS[number]
export type VoiceLanguageCode = typeof VOICE_LANGUAGES[number]
export type VoiceAgeGroup = typeof VOICE_AGE_GROUPS[number]
export type BuiltinVoiceProvider = 'xiaomi' | 'xiaomi-design' | 'doubao' | 'fish' | 'breeze'
export type DoubaoVoiceScene = '通用' | '角色' | '配音' | '阅读' | '客服' | '教学' | '陪聊' | '口音'

export interface VoiceDisplayMeta {
  gender?: VoiceGender | undefined
  languageBadge?: string | undefined
  ageBadge?: string | undefined
  description: string
}

export interface BuiltinVoiceInit {
  id?: string | undefined
  value: string
  name: string
  provider: BuiltinVoiceProvider
  gender?: VoiceGender | undefined
  ageGroup?: VoiceAgeGroup | undefined
  language: VoiceLanguageCode
  languageNote?: string | undefined
  description: string
}

const LANGUAGE_LABELS: Record<VoiceLanguageCode, string> = {
  zh: '中文',
  en: 'EN',
  ja: '日本語',
  ko: '한국어',
}

export class BuiltinVoice {
  readonly id: string
  readonly value: string
  readonly name: string
  readonly provider: BuiltinVoiceProvider
  readonly gender?: VoiceGender | undefined
  readonly ageGroup?: VoiceAgeGroup | undefined
  readonly language: VoiceLanguageCode
  readonly languageNote?: string | undefined
  readonly description: string

  constructor(init: BuiltinVoiceInit) {
    this.id = init.id ?? init.value
    this.value = init.value
    this.name = init.name
    this.provider = init.provider
    this.gender = init.gender
    this.ageGroup = init.ageGroup
    this.language = init.language
    this.languageNote = init.languageNote
    this.description = init.description
  }

  get label(): string {
    return this.name
  }

  get summary(): string {
    return this.description
  }

  languageBadge(): string {
    const base = LANGUAGE_LABELS[this.language]
    return this.languageNote ? `${base}·${this.languageNote}` : base
  }

  ageBadge(): string | undefined {
    switch (this.ageGroup) {
      case 'child': return '儿童'
      case 'teen': return this.gender === 'male' ? '少年' : '少女'
      case 'young': return '青年'
      case 'adult': return '成年'
      case 'middle': return '中年'
      case 'elder': return '老年'
      default: return undefined
    }
  }

  matches(voiceId: string): boolean {
    return this.value === voiceId.trim()
  }

  toDisplayMeta(): VoiceDisplayMeta {
    return {
      gender: this.gender,
      languageBadge: this.languageBadge(),
      ageBadge: this.ageBadge(),
      description: this.description,
    }
  }
}

export class XiaomiBuiltinVoice extends BuiltinVoice {
  constructor(init: Omit<BuiltinVoiceInit, 'provider'>) {
    super({ ...init, provider: 'xiaomi' })
  }
}

export class XiaomiDesignVoice extends BuiltinVoice {
  readonly prompt: string

  constructor(init: Omit<BuiltinVoiceInit, 'provider' | 'value'> & { id: string; prompt: string }) {
    super({ ...init, id: init.id, value: init.prompt, provider: 'xiaomi-design' })
    this.prompt = init.prompt
  }
}

export class DoubaoBuiltinVoice extends BuiltinVoice {
  readonly scene: DoubaoVoiceScene
  readonly resourceId: 'seed-tts-2.0' | 'doubao-seed-tts-3.0'
  readonly bidirectional = true as const

  constructor(init: Omit<BuiltinVoiceInit, 'provider'> & { scene: DoubaoVoiceScene; resourceId?: DoubaoBuiltinVoice['resourceId'] }) {
    super({ ...init, provider: 'doubao' })
    this.scene = init.scene
    this.resourceId = init.resourceId ?? 'seed-tts-2.0'
  }

  override toDisplayMeta(sceneLabel?: string): VoiceDisplayMeta {
    const prefix = sceneLabel ?? this.scene
    return {
      gender: this.gender,
      languageBadge: this.languageBadge(),
      ageBadge: this.ageBadge(),
      description: this.description ? `${prefix} · ${this.description}` : prefix,
    }
  }
}

export class FishBuiltinVoice extends BuiltinVoice {
  constructor(init: Omit<BuiltinVoiceInit, 'provider'>) {
    super({ ...init, provider: 'fish' })
  }
}

export class BreezeBuiltinVoice extends BuiltinVoice {
  constructor(init: Omit<BuiltinVoiceInit, 'provider'>) {
    super({ ...init, provider: 'breeze' })
  }
}

export class VoiceCatalog<TVoice extends BuiltinVoice> implements Iterable<TVoice> {
  readonly provider: BuiltinVoiceProvider
  readonly items: readonly TVoice[]
  private readonly byValue: ReadonlyMap<string, TVoice>
  private readonly byId: ReadonlyMap<string, TVoice>

  constructor(provider: BuiltinVoiceProvider, items: readonly TVoice[]) {
    this.provider = provider
    this.items = Object.freeze([...items])
    this.byValue = new Map(this.items.map(voice => [voice.value, voice]))
    this.byId = new Map(this.items.map(voice => [voice.id, voice]))
  }

  get size(): number {
    return this.items.length
  }

  findByValue(value: string): TVoice | undefined {
    return this.byValue.get(value.trim())
  }

  findById(id: string): TVoice | undefined {
    return this.byId.get(id.trim())
  }

  has(value: string): boolean {
    return this.findByValue(value) !== undefined
  }

  labelOf(value: string, emptyFallback?: string): string {
    const trimmed = value.trim()
    if (!trimmed && emptyFallback !== undefined) return emptyFallback
    return this.byValue.get(trimmed)?.name ?? value
  }

  values(): string[] {
    return this.items.map(voice => voice.value)
  }

  filter(predicate: (voice: TVoice) => boolean): TVoice[] {
    return this.items.filter(predicate)
  }

  map<T>(fn: (voice: TVoice, index: number) => T): T[] {
    return this.items.map(fn)
  }

  [Symbol.iterator](): Iterator<TVoice> {
    return this.items[Symbol.iterator]()
  }
}
