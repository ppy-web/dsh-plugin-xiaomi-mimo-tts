import type { Context } from '@deepseek-ai/cordis'
import type { Entry } from '@deepseek-ai/cordis-plugin-loader'

type RawConfig = Record<string, unknown>
interface ConfigEditor {
  edit(entry: Entry, change: (current: RawConfig, inherited: RawConfig) => RawConfig): Promise<void>
}

export function migrateLegacyPlayback(current: RawConfig, inherited: RawConfig): RawConfig {
  if (current.enabled !== false) return current
  const { enabled: _legacy, ...fields } = current
  const next: RawConfig = { ...fields, autoPlay: false, announcementSources: [], linkedPlayback: false }
  // Override a lower-layer mute explicitly; the editor cannot modify the inherited row.
  if (Object.hasOwn(inherited, 'enabled')) next.enabled = true
  return next
}

const unchanged = Symbol('legacy playback already migrated or externally managed')

export function registerPlaybackMigration(ctx: Context, legacyMuted: () => boolean): void {
  ctx.inject(['configEditor'] as never, owner => owner.effect(() => {
    const editor = owner.get('configEditor') as ConfigEditor | undefined
    if (!editor) return () => {}
    let disposed = false
    let attempted = false
    const schedule = () => {
      if (!legacyMuted()) { attempted = false; return }
      const entry = ctx.fiber.entry
      if (attempted || !entry || (entry.options.config as RawConfig | undefined)?.enabled !== false) return
      attempted = true
      // Do not await a config write inside apply(), or reenter the editor during Loader reconciliation.
      void Promise.resolve().then(async () => {
        await ctx.get('loader')?.await()
        if (disposed || !legacyMuted() || ctx.get('settings')?.writable === false) return
        await editor.edit(entry, (current, inherited) => {
          if (disposed) throw unchanged
          const next = migrateLegacyPlayback(current, inherited)
          if (next === current) throw unchanged
          return next
        })
      }).catch(error => {
        if (!disposed && error !== unchanged) ctx.logger.warn('Could not migrate legacy voice playback; automatic playback remains muted.')
      })
    }
    const off = ctx.on('loader/volatile-update', schedule)
    schedule()
    return () => { disposed = true; off() }
  }, 'xiaomi-mimo-tts: migrate legacy playback settings'))
}
