import type { TtsProvider } from './providers.js'

/** A Host-owned voice made available to QQ conversations. */
export interface QqbotVoice {
  id: string
  name: string
  provider: TtsProvider | `external:${string}`
  model: string
  voice: string
  voiceDesignPrompt: string
  configurationId: string
}

export function isQqbotVoice(value: unknown): value is QqbotVoice {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const item = value as Record<string, unknown>
  return typeof item.id === 'string' && !!item.id.trim() && item.id.length <= 200
    && typeof item.name === 'string' && !!item.name.trim() && item.name.length <= 200
    && typeof item.provider === 'string' && (/^(xiaomi|doubao|fish|breeze)$/u.test(item.provider) || /^external:[a-z0-9._-]+$/iu.test(item.provider))
    && typeof item.model === 'string' && !!item.model.trim() && item.model.length <= 200
    && typeof item.voice === 'string' && item.voice.length <= 200
    && typeof item.voiceDesignPrompt === 'string' && item.voiceDesignPrompt.length <= 4096
    && typeof item.configurationId === 'string' && item.configurationId.length <= 200
    && (item.provider === 'xiaomi' && item.model === 'mimo-v2.5-tts-voicedesign' ? !!item.voiceDesignPrompt.trim() : item.provider === 'fish' || !!item.voice.trim())
}

export function normalizeQqbotVoices(value: unknown): QqbotVoice[] {
  if (!Array.isArray(value)) return []
  const ids = new Set<string>()
  return value.filter(isQqbotVoice).filter(item => {
    if (ids.has(item.id)) return false
    ids.add(item.id)
    return true
  }).map(item => ({ ...item }))
}
