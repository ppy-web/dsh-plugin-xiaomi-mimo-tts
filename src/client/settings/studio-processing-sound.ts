import { useEffect, useRef, useState } from 'react'
import type { SoundEffectsController } from '../sound-effects/types.js'
import type { AudioFocus } from '../playback/tab-audio-focus.js'
import { useStudioState } from '../studio/studio-client-store.js'

export function isStudioProgressVisible(state: {
  changing: boolean; studioTab: 'scripts' | 'roles' | 'tasks' | null; historyOpen: boolean; openPanel: 'mixer' | 'sound' | 'broadcast' | 'studio' | 'history' | null; minimalMode: boolean; searchActive: boolean; searchShowsStudio: boolean
}): boolean {
  if (state.changing) return false; if (state.studioTab !== null) return state.studioTab === 'tasks'; if (state.historyOpen) return false
  return (!state.minimalMode || state.searchShowsStudio) && (state.searchActive ? state.searchShowsStudio : state.openPanel === 'studio')
}
export function collectNewlyCompletedStudioTaskIds(previous: ReadonlyMap<string, string>, tasks: ReadonlyArray<{ id: string; status: string }>): string[] {
  const completed: string[] = []
  for (const task of tasks) { if (task.status !== 'completed') continue; const prior = previous.get(task.id); if (prior === 'running' || prior === 'queued') completed.push(task.id) }
  return completed
}
export function StudioProcessingSound({ controller, enabled, visible, audioFocus }: { controller: SoundEffectsController; enabled: boolean; visible: boolean; audioFocus: AudioFocus }): null {
  const studio = useStudioState(); const generating = studio.tasks.some(task => task.status === 'running' || task.status === 'queued')
  const [canPlay, setCanPlay] = useState(() => audioFocus.canPlay()); const previousTaskStatusesRef = useRef<Map<string, string> | null>(null)
  useEffect(() => { setCanPlay(audioFocus.canPlay()); return audioFocus.subscribe(() => setCanPlay(audioFocus.canPlay())) }, [audioFocus])
  useEffect(() => { controller.setLoop?.('processing', enabled && visible && generating && canPlay) }, [controller, enabled, visible, generating, canPlay])
  useEffect(() => {
    if (studio.status !== 'ready' && studio.status !== 'demo') return; const previous = previousTaskStatusesRef.current
    const next = new Map(studio.tasks.map(task => [task.id, task.status])); previousTaskStatusesRef.current = next
    if (previous !== null && collectNewlyCompletedStudioTaskIds(previous, studio.tasks).length > 0 && enabled && canPlay) {
      controller.setLoop?.('processing', enabled && visible && generating && canPlay); controller.play('success')
    }
  }, [studio.status, studio.tasks, controller, enabled, visible, generating, canPlay])
  useEffect(() => () => { controller.setLoop?.('processing', false) }, [controller]); return null
}
