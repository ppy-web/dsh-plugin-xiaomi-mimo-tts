import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_WHALE_SETTINGS, type WhaleSettings } from '../types/whale.js'

export const whalePackageRoot = () => dirname(fileURLToPath(import.meta.resolve('dsh-xiaomi-tts/package.json')))
const require = createRequire(import.meta.url)

export interface WhaleMeme {
  id: string
  label: string
  path: string
}

const personaModule = (root: string) => require(resolve(root, 'skills', 'qqbot-whale-girl', 'persona.cjs')) as {
  (root: string, options: object): string
  loadWhaleMemes(directory: string): WhaleMeme[]
}

export function loadWhaleMemes(root = whalePackageRoot()): WhaleMeme[] {
  return personaModule(whalePackageRoot()).loadWhaleMemes(resolve(root, 'skills', 'qqbot-whale-girl'))
}

/** Render the QQ Whale Girl character skill with its saved configuration. */
export function buildWhalePersona(settings: WhaleSettings = DEFAULT_WHALE_SETTINGS, root = whalePackageRoot()): string {
  return personaModule(root)(root, { persona: settings.persona, memoryEnabled: settings.memory.enabled, memesEnabled: settings.memes?.enabled })
}

/** Keep the QQ prompt cache tied to its current settings. */
export function cachedWhalePersona(current: () => WhaleSettings): () => string {
  let cached: { signature: string; text: string } | undefined
  return () => {
    const settings = current(), signature = JSON.stringify(settings)
    if (cached?.signature !== signature) cached = { signature, text: buildWhalePersona(settings) }
    return cached.text
  }
}
