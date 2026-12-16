import type { Context } from '@deepseek-ai/cordis'
import type { SoundCue, SoundEffectsController, SoundEffectsPlayOptions, SoundEffectsSettings } from './types.js'
import { DEFAULT_SOUND_SETTINGS } from '../../types/sound.js'
type SoundRuntimeModule = typeof import('./index.js')
type TaskWatcherModule = typeof import('./task-watcher.js')
export interface LazySoundEffectsRuntime {
  readonly controller: SoundEffectsController; start(ctx: Context, getSettings: () => SoundEffectsSettings): () => void; onSettings(settings: SoundEffectsSettings): void
}
export function createLazySoundEffects(
  canPlay: () => boolean = () => true,
  canPlayMicrophoneCue = canPlay,
): LazySoundEffectsRuntime {
  let latestSettings: SoundEffectsSettings = { enabled: false, volume: DEFAULT_SOUND_SETTINGS.soundVolume, pack: DEFAULT_SOUND_SETTINGS.soundPack, taskSounds: true, clickSounds: true }
  let real: SoundEffectsController | null = null; let loading: Promise<SoundRuntimeModule> | null = null; let activeCtx: Context | null = null
  let activeGetSettings: (() => SoundEffectsSettings) | null = null; let offWatchers: (() => void) | null = null; let disposed = false; const pendingLoops = new Map<SoundCue, boolean>()
  const loadRuntime = (): Promise<SoundRuntimeModule> => {
    if (loading === null) {
      loading = import('./index.js').then(mod => {
        if (!disposed && real === null) {
          real = mod.createSoundEffectsController(canPlay, canPlayMicrophoneCue); real.update(latestSettings); for (const [cue, active] of pendingLoops) real.setLoop?.(cue, active)
          pendingLoops.clear()
          if (activeCtx !== null && activeGetSettings !== null && offWatchers === null) {
            const offClick = mod.installClickSounds(activeCtx, real, activeGetSettings); let offTask: (() => void) | null = null; let stopped = false
            void import('./task-watcher.js').then((watcher: TaskWatcherModule) => {
              if (!stopped && !disposed && real !== null && activeCtx !== null && activeGetSettings !== null) {
                offTask = watcher.installTaskSoundWatcher(activeCtx, real, activeGetSettings)
              }
            }).catch(() => {})
            offWatchers = () => { stopped = true; offClick(); offTask?.() }
          }
        }
        return mod
      }).catch(error => { loading = null; throw error })
    }
    return loading
  }
  const ensureLoaded = (): void => { if (disposed || real !== null) return; void loadRuntime().catch(() => {}) }
  const controller: SoundEffectsController = {
    play(cue: SoundCue, options?: SoundEffectsPlayOptions): void {
      if (real !== null) { real.play(cue, options); return } if (!latestSettings.enabled) return; void loadRuntime().then(() => real?.play(cue, options)).catch(() => {})
    },
    playRingtone(cue) {
      if (real !== null) return real.playRingtone(cue)
      if (!latestSettings.enabled) return () => {}
      let cancelled = false
      let stop: (() => void) | undefined
      void loadRuntime().then(() => {
        if (!cancelled) stop = real?.playRingtone(cue)
      }).catch(() => {})
      return () => { cancelled = true; stop?.() }
    },
    preview(cue: SoundCue): void { if (real !== null) { real.preview(cue); return } void loadRuntime().then(() => real?.preview(cue)).catch(() => {}) },
    setLoop(cue: SoundCue, active: boolean): void {
      if (real !== null) { real.setLoop?.(cue, active); return } if (!active) { pendingLoops.delete(cue); return } pendingLoops.set(cue, true); if (latestSettings.enabled) ensureLoaded()
    },
    setVolume(value: number): void { latestSettings = { ...latestSettings, volume: value }; real?.setVolume(value) },
    previewVolume(voiceVolume?: number): void {
      if (real !== null) { real.previewVolume(voiceVolume); return } void loadRuntime().then(() => real?.previewVolume(voiceVolume)).catch(() => {})
    },
    playMicrophoneCue(recording: boolean): void {
      if (real !== null) { real.playMicrophoneCue(recording); return } if (!latestSettings.enabled) return; void loadRuntime().then(() => real?.playMicrophoneCue(recording)).catch(() => {})
    },
    update(settings: SoundEffectsSettings): void { latestSettings = settings; if (real !== null) { real.update(settings); return } if (settings.enabled) ensureLoaded() },
    async dispose(): Promise<void> { pendingLoops.clear(); if (real !== null) await real.dispose() },
  }
  return {
    controller,
    start(ctx: Context, getSettings: () => SoundEffectsSettings): () => void {
      disposed = false; activeCtx = ctx; activeGetSettings = getSettings; latestSettings = getSettings(); if (latestSettings.enabled) ensureLoaded()
      return () => { disposed = true; offWatchers?.(); offWatchers = null; activeCtx = null; activeGetSettings = null; void controller.dispose() }
    },
    onSettings(settings: SoundEffectsSettings): void { controller.update(settings) },
  }
}
