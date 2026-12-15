import type { Context } from '@deepseek-ai/cordis'
import type { Entry } from '@deepseek-ai/cordis-plugin-loader'
import { isDeepStrictEqual } from 'node:util'
import { TTS_MAINTENANCE_ROUTE } from '../constants.js'
import { DEFAULT_PASSPORT_SETTINGS } from '../types/passport.js'
import { DEFAULT_TTS_SETTINGS } from '../types/settings.js'
import { DEFAULT_WHALE_SETTINGS } from '../types/whale.js'
import { isJsonContentType, json, sameOriginRequest } from './http.js'
import { TtsProviderError } from './provider-error.js'
import { readJsonObject, registerSameOriginRoute } from './route-kit.js'
import { prepareSpeechData, scheduleSpeechDataCleanup, speechDataCleanupStatus, SPEECH_DATA_ROOT } from './speech-data.js'

type RawConfig = Record<string, unknown>
interface ConfigEditor {
  configuration(): Array<{ entry: Entry; inherited: RawConfig; override: RawConfig }>
  editRow(entry: Entry, change: (current: RawConfig, inherited: RawConfig) => RawConfig): Promise<void>
}

const defaultsByPlugin = new Map<string, Readonly<Record<string, unknown>>>([
  ['dsh-xiaomi-tts', { ...DEFAULT_TTS_SETTINGS, openApiToken: '' }],
  ['dsh-xiaomi-tts/qqbot', { ...DEFAULT_WHALE_SETTINGS }],
  ['dsh-xiaomi-tts/passport', { ...DEFAULT_PASSPORT_SETTINGS }],
])

function plainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
}

function omitDefaults(current: Record<string, unknown>, inherited: Record<string, unknown>, defaults: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const next = { ...current }
  for (const [key, value] of Object.entries(current)) {
    if (Object.hasOwn(inherited, key) || !Object.hasOwn(defaults, key)) continue
    const defaultValue = defaults[key]
    // A custom QQ persona is one complete profile. Its fields do not inherit the template.
    if (plainObject(value) && plainObject(defaultValue) && defaultValue !== DEFAULT_WHALE_SETTINGS.persona) {
      const compacted = omitDefaults(value, {}, defaultValue)
      if (Object.keys(compacted).length) next[key] = compacted
      else delete next[key]
    } else if (isDeepStrictEqual(value, defaultValue)) delete next[key]
  }
  return next
}

async function maintainPluginSettings(ctx: Context, action: 'compact' | 'reset') {
  const editor = ctx.get('configEditor') as ConfigEditor | undefined
  if (!editor) throw new TtsProviderError('config-editor-unavailable', undefined, 503)
  let changed = 0, failed = 0
  for (const { entry, inherited, override } of editor.configuration()) {
    const defaults = entry.options.name && defaultsByPlugin.get(entry.options.name)
    if (!defaults) continue
    const current = (entry.options.config ?? {}) as RawConfig
    const previous = omitDefaults(current, inherited, defaults)
    if (action === 'compact' && isDeepStrictEqual(previous, current) && (!isDeepStrictEqual(previous, inherited) || !Object.keys(override).length)) continue
    let changedRow = false
    try {
      await editor.editRow(entry, (current, inherited) => {
        const next = action === 'reset' ? inherited : omitDefaults(current, inherited, defaults)
        // The Host removes the override row when the candidate matches the inherited config.
        changedRow = !isDeepStrictEqual(next, current) || (isDeepStrictEqual(next, inherited) && Object.keys(override).length > 0)
        return next
      })
      if (changedRow) changed++
    } catch {
      failed++
      ctx.logger.warn('Could not %s configuration for %s.', action, entry.options.id)
    }
  }
  return { changed, failed }
}

export function registerMaintenanceRoute(ctx: Context): void {
  let busy = false
  registerSameOriginRoute(ctx, {
    path: TTS_MAINTENANCE_ROUTE, methods: ['GET', 'POST'], fallbackError: 'maintenance-failed',
    description: 'xiaomi-mimo-tts: configuration and data maintenance',
    async handler(req, res) {
      if (req.method === 'GET') {
        await prepareSpeechData(SPEECH_DATA_ROOT)
        json(res, 200, await speechDataCleanupStatus())
        return
      }
      if (!sameOriginRequest(req, true)) throw new TtsProviderError('cross-origin-denied', undefined, 403)
      if (!isJsonContentType(req)) throw new TtsProviderError('json-required', undefined, 415)
      const { action } = await readJsonObject(req, { limit: 256 })
      if (action !== 'compact' && action !== 'reset' && action !== 'clear-data') throw new TtsProviderError('invalid-maintenance-action', undefined, 400)
      if (busy) throw new TtsProviderError('maintenance-busy', undefined, 409)
      busy = true
      try {
        if (action === 'clear-data') {
          await scheduleSpeechDataCleanup()
          json(res, 200, { pending: true })
        } else {
          json(res, 200, await maintainPluginSettings(ctx, action))
        }
      } finally {
        busy = false
      }
    },
  })
}
