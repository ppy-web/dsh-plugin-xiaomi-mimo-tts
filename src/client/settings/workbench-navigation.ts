import type { LocaleKey } from '../localization.js'

export const WORKBENCH_UTILITIES = ['appearance', 'settings', 'connections'] as const
export const WORKBENCH_SECTIONS = ['overview', 'voices', 'providers', 'playback', 'call', 'studio', 'archive', ...WORKBENCH_UTILITIES] as const
export type WorkbenchSection = typeof WORKBENCH_SECTIONS[number]
export type WorkbenchPage = WorkbenchSection | 'api'
export type WorkbenchNavigate = (page: WorkbenchPage) => void

// Follow the DSH plugin manager's phone viewport, including short touch screens in landscape.
// A narrow panel inside a desktop window still uses the icon rail.
export const MOBILE_NAVIGATION_QUERY = '(max-width: 767px), (pointer: coarse) and (max-height: 500px) and (max-width: 1000px)'
export const MOBILE_PRIMARY = [
  ['overview', 'workbench.homeShort'], ['voices', 'workbench.voiceShort'],
  ['playback', 'workbench.playShort'], ['call', 'workbench.callShort'],
] as const satisfies readonly (readonly [WorkbenchSection, LocaleKey])[]

export function mobileMoreSections(sections: readonly WorkbenchSection[]): WorkbenchSection[] {
  return sections.filter(section => !MOBILE_PRIMARY.some(([id]) => id === section))
}

export const SECTION_LABELS = {
  overview: 'workbench.overview', voices: 'workbench.voices', providers: 'workbench.providers',
  playback: 'workbench.playback', call: 'workbench.call', studio: 'studio.title',
  archive: 'archive.title', appearance: 'workbench.appearance', settings: 'workbench.settings', connections: 'workbench.connections',
} as const satisfies Record<WorkbenchSection, LocaleKey>

export const PAGE_LABELS = {
  ...SECTION_LABELS, api: 'workbench.api',
} as const satisfies Record<WorkbenchPage, LocaleKey>

export const PAGE_DESCRIPTIONS = {
  overview: 'workbench.homeSubtitle', voices: 'workbench.voicesSubtitle', providers: 'workbench.providersSubtitle',
  playback: 'workbench.playSubtitle', call: 'workbench.callSubtitle', studio: 'studio.subtitle',
  connections: 'workbench.connectionsSubtitle', archive: 'archive.subtitle', appearance: 'workbench.appearanceSubtitle',
  settings: 'workbench.settingsSubtitle', api: 'workbench.apiSubtitle',
} as const satisfies Record<WorkbenchPage, LocaleKey>

export function workbenchSection(page: WorkbenchPage): WorkbenchSection {
  if (page === 'api') return 'connections'
  return page
}

export function workbenchSections(hasArchive: boolean): readonly WorkbenchSection[] {
  return WORKBENCH_SECTIONS.filter(section => section !== 'archive' || hasArchive)
}
