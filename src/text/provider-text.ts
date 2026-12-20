import { DOUBAO_V3_MODEL } from '../types/providers.js'
import { DOUBAO_INLINE_TAGS, FISH_INLINE_TAGS } from './inline-audio-tags.js'
import { prepareBreezeTtsText, prepareInlineTtsText, prepareXiaomiTtsText, prepareXiaomiVoiceDesignText } from './normalize.js'
import { isKnownXiaomiAudioTag } from './xiaomi-audio-tags.js'
export interface AudioTagSelection { provider?: string; model?: string; doubaoModel?: string; fishModel?: string }
export type AudioTagProvider = 'xiaomi' | 'breeze' | 'doubao' | 'fish'
export function audioTagProvider(settings: AudioTagSelection): AudioTagProvider | undefined {
  if (settings.provider === 'breeze') return 'breeze'
  if (settings.provider === 'doubao' && (settings.doubaoModel ?? settings.model) === DOUBAO_V3_MODEL) return 'doubao'
  if (settings.provider === 'fish' && /^s(?:2\.1|3)-pro(?:-free)?$/u.test(settings.fishModel ?? settings.model ?? '')) return 'fish'
  return supportsXiaomiAudioTags(settings) ? 'xiaomi' : undefined
}
export function supportsXiaomiAudioTags(settings: AudioTagSelection): boolean {
  return (settings.provider ?? 'xiaomi') === 'xiaomi' && (settings.model ?? 'mimo-v2.5-tts') === 'mimo-v2.5-tts'
}
export function prepareProviderTtsText(value: string, settings: AudioTagSelection, conversation = false): string {
  const provider = audioTagProvider(settings)
  if (provider === 'doubao') return prepareInlineTtsText(value, DOUBAO_INLINE_TAGS)
  if (provider === 'fish') return prepareInlineTtsText(value, FISH_INLINE_TAGS)
  if (provider === 'breeze') return prepareBreezeTtsText(value)
  if (provider === 'xiaomi') return prepareXiaomiTtsText(value, conversation ? isKnownXiaomiAudioTag : undefined)
  return (settings.provider ?? 'xiaomi') === 'xiaomi' ? prepareXiaomiVoiceDesignText(value) : prepareInlineTtsText(value)
}
