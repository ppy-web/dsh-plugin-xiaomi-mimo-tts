import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_WHALE_SETTINGS, type WhaleSettings } from '../types/whale.js'

export type { WhaleMeme } from '../types/meme-packs.js'
export const whalePackageRoot = () => dirname(fileURLToPath(import.meta.resolve('dsh-xiaomi-tts/package.json')))
const require = createRequire(import.meta.url)

export interface WhaleMemePromptState {
  signature: string
  available: boolean
  summary: string
}

const personaModule = (root: string) => require(resolve(root, 'skills', 'qqbot-whale-girl', 'persona.cjs')) as (
  root: string,
  options: object,
) => string

export function buildWhalePersona(
  settings: WhaleSettings = DEFAULT_WHALE_SETTINGS,
  root = whalePackageRoot(),
  memes?: Pick<WhaleMemePromptState, 'available' | 'summary'>,
): string {
  return personaModule(root)(root, {
    persona: settings.persona,
    memoryEnabled: settings.memory.enabled,
    memesEnabled: settings.memes?.enabled,
    memesAvailable: memes?.available === true,
    memeSummary: memes?.summary ?? '',
  })
}

export function cachedWhalePersona(
  current: () => WhaleSettings,
  memeState?: () => WhaleMemePromptState,
): () => string {
  let cached: { signature: string; text: string } | undefined
  return () => {
    const settings = current()
    const memes = memeState?.()
    const signature = `${JSON.stringify(settings)}|${memes?.signature ?? ''}`
    if (cached?.signature !== signature) {
      cached = {
        signature,
        text: buildWhalePersona(settings, whalePackageRoot(), memes),
      }
    }
    return cached.text
  }
}
