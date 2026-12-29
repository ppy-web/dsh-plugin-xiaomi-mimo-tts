import { breezeAudioTagGroups, type BreezeAudioTagLanguage } from '../breeze-audio-tags.js'
import { DOUBAO_INLINE_TAG_GROUPS, FISH_INLINE_TAG_GROUPS } from '../../../text/inline-audio-tags.js'
import type { AudioTagProvider } from '../../../text/provider-text.js'
import { XIAOMI_AUDIO_TAG_GROUPS } from '../../../text/xiaomi-audio-tags.js'
import type { Translate } from '../../localization.js'

export type TagSource = AudioTagProvider | 'external'
type TagGroup = { label: string; tags: readonly string[]; placement?: 'start' }

export function tagGroups(provider: TagSource, language: BreezeAudioTagLanguage, t: Translate, tags?: readonly { value: string }[]): readonly TagGroup[] {
  const chinese = language === 'zh'
  switch (provider) {
    case 'xiaomi': return XIAOMI_AUDIO_TAG_GROUPS.map(group => ({
      label: chinese ? group.zh : group.en,
      tags: (chinese ? group.tags : group.english).map(tag => `(${tag})`),
      ...('placement' in group ? { placement: group.placement } : {}),
    }))
    case 'doubao': return DOUBAO_INLINE_TAG_GROUPS.map(group => ({
      label: chinese ? group.zh : group.en, tags: chinese ? group.tags : group.english,
    }))
    case 'fish': return FISH_INLINE_TAG_GROUPS
    case 'breeze': return breezeAudioTagGroups(language)
    case 'external': return [{ label: t('settings.breezeAudioTags'), tags: (tags ?? []).map(tag => tag.value) }]
  }
}
