import type { SpeechCapabilities } from '../host-api.js'
import type { ResolvedTtsSettings } from '../types/settings.js'
import { TTS_VOICES } from '../types/models.js'
import type { StudioChapterCastEntry, StudioReadyRole, StudioRole, StudioRoleProfile } from '../types/studio.js'

export const VOICE_DESIGN_MODEL = 'mimo-v2.5-tts-voicedesign'

const STYLE_TAGS = [
  ['warm', /温柔|温和|亲切|柔和|warm|gentle/iu],
  ['bright', /灵动|活泼|阳光|元气|bright|lively/iu],
  ['calm', /沉着|沉稳|冷静|从容|calm|steady/iu],
  ['serious', /严肃|克制|威严|serious|stern/iu],
  ['mysterious', /悬疑|神秘|mysterious/iu],
  ['deep', /低沉|浑厚|deep/iu],
] as const

function tagsOf(value: string): string[] {
  return STYLE_TAGS.filter(([, pattern]) => pattern.test(value)).map(([tag]) => tag)
}

export function profileOf(role: StudioRole): StudioRoleProfile {
  const description = [role.name, role.voice, role.voiceDesignPrompt, role.speechInstruction].join(' ')
  const female = /女|御姐|\bfemale\b|\bwoman\b|\bgirl\b/iu.test(description)
  const male = /男|先生|少年|老者|\bmale\b|\bman\b|\bboy\b/iu.test(description)
  const age = /儿童|幼童|孩童|童声|child/iu.test(description) ? 'child'
    : /老者|老年|老人|年迈|elder|senior/iu.test(description) ? 'elder'
    : /少年|少女|青年|teen|youth/iu.test(description) ? 'youth' : 'adult'
  return {
    gender: female ? 'female' : male ? 'male' : 'neutral',
    age,
    isNarrator: role.id === 'builtin-narrator' || /旁白|解说|讲述|narrat/iu.test(description),
    tags: tagsOf(description),
  }
}

export function readyRoleOf(role: StudioRole, capabilities: SpeechCapabilities, settings: ResolvedTtsSettings): StudioReadyRole {
  const provider = capabilities.providers.find(item => item.id === role.provider)
  const external = role.provider.startsWith('external:')
  const model = provider?.models.find(item => item.id === (role.model || provider.selectedModel))
  let unavailableReason: string | undefined
  if (role.enabled === false) unavailableReason = 'studio-role-disabled'
  else if (role.provider === 'moss') {
    if (!settings.mossEnabled) unavailableReason = 'moss-disabled'
    else if (!role.voice.trim()) unavailableReason = 'moss-voice-required'
  } else if (!provider) unavailableReason = 'studio-provider-unavailable'
  else if (!provider.ready && (external || !provider.configured || provider.unavailableReason !== 'voice-required')) {
    unavailableReason = provider.unavailableReason ?? 'studio-provider-unavailable'
  } else if (external) {
    const engine = capabilities.engine
    if (!engine?.formats.includes('wav')) unavailableReason = 'audio-format-unsupported'
    else if (role.model || role.voice || role.speechInstruction) {
      const selected = model?.voices.some(voice => voice.id === (role.voice || provider.selectedVoice))
      if (!selected) unavailableReason = 'external-selection-invalid'
    }
  } else if (!model) unavailableReason = 'invalid-model'
  else if (model.voiceDesign && !role.voiceDesignPrompt?.trim()) unavailableReason = 'voice-required'
  else if (role.provider === 'xiaomi' && !model.voiceDesign && !TTS_VOICES.some(voice => voice === role.voice)) {
    unavailableReason = 'voice-unavailable'
  } else if (role.provider !== 'fish' && !model.voiceDesign && !role.voice.trim()) unavailableReason = 'voice-required'
  return {
    role: structuredClone(role),
    ready: unavailableReason === undefined,
    ...(unavailableReason ? { unavailableReason } : {}),
    supportsSpeechInstruction: model?.speechInstruction ?? false,
    supportsAudioTags: model?.audioTags ?? false,
    profile: profileOf(role),
  }
}

export function matchStudioRole(
  roles: readonly StudioReadyRole[],
  speaker: Pick<StudioChapterCastEntry, 'gender' | 'age' | 'styleHint'>,
  cast: Iterable<StudioChapterCastEntry>,
  narrator = false,
): StudioReadyRole | undefined {
  const uses = new Map<string, number>()
  for (const member of cast) {
    if (!member.adHocVoiceDesignPrompt) uses.set(member.roleId, (uses.get(member.roleId) ?? 0) + 1)
  }
  const tags = tagsOf(speaker.styleHint ?? '')
  const score = ({ role, profile }: StudioReadyRole) => (
    (narrator && profile.isNarrator ? 8 : 0)
    + (speaker.gender && speaker.gender !== 'neutral' && profile.gender === speaker.gender ? 6 : 0)
    + (speaker.age === profile.age ? 2 : 0)
    + tags.filter(tag => profile.tags.includes(tag)).length
    - (uses.get(role.id) ?? 0) * 10
  )
  return roles.filter(role => role.ready).sort((a, b) => score(b) - score(a) || a.role.id.localeCompare(b.role.id, 'en'))[0]
}

export function voiceDesignFor(speaker: Pick<StudioChapterCastEntry, 'gender' | 'age' | 'styleHint'>): string {
  const gender = speaker.gender === 'male' ? '男声' : speaker.gender === 'female' ? '女声' : '中性声线'
  const age = { child: '儿童', youth: '青年', adult: '成年', elder: '年长' }[speaker.age ?? 'adult']
  return [age + gender, speaker.styleHint?.trim().slice(0, 120), '吐字清晰，适合小说对白'].filter(Boolean).join('，')
}
