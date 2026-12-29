import { BREEZE_AUDIO_TAG_GROUPS as groups } from '../../text/audio-tag-groups.js'

export type BreezeAudioTagLanguage = 'zh' | 'en' | 'ja' | 'ko'
export const breezeAudioTagGroups = (language: BreezeAudioTagLanguage) => groups.map(group => ({
  label: language === 'en' ? group.englishLabel : group.label,
  tags: group[language],
}))
