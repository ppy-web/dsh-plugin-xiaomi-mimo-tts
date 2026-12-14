export const MEME_MOODS = ['happy', 'angry', 'sad', 'shy', 'confused', 'daily'] as const
export type MemeMood = typeof MEME_MOODS[number]

export const DEFAULT_RECOMMENDED_MEME_PACK_ID = 'whale-girl-emoji'
export const SUPPORTED_DSH_MEME_CONTRACT_VERSION = 1
export const DSH_MEME_REPO_URL = 'https://github.com/yyh-001/dsh-meme'
export const DSH_MEME_PACKS_REPO_URL = 'https://github.com/yyh-001/dsh-meme-packs'
export const DSH_MEME_PACKS_LICENSES_URL = 'https://github.com/yyh-001/dsh-meme-packs/blob/main/LICENSES.md'

export interface MemePackCatalogEntry {
  id: string
  name: string
  version: string
  description: string
  count: number
  bytes?: number
  maintainer: string
  license: string
  archiveUrl: string
  sha256: string
  homepage?: string
  source?: string
  preview?: string
  keywords?: readonly string[]
}

export interface InstalledMemePack {
  id: string
  name: string
  version: string
  description: string
  count: number
  maintainer: string
  license: string
  homepage?: string
  sourceUrl?: string
  installedAt: number
  source: 'local' | 'shared'
  sha256?: string
}

export type MemePackJobState =
  | { status: 'idle' }
  | { status: 'installing'; packId: string; received: number; total: number }
  | { status: 'failed'; packId: string; error: string }

export interface MemePackAvailableUpdate {
  packId: string
  version: string
  count: number
  currentVersion: string
}

export interface MemePacksSnapshot {
  managedByExternal: boolean
  externalPackCount: number
  recommendedId: string
  maxZipBytes: number
  installed: InstalledMemePack | null
  sharedPacks: readonly InstalledMemePack[]
  availableUpdate: MemePackAvailableUpdate | null
  catalog: readonly MemePackCatalogEntry[] | null
  catalogCheckedAt: number | null
  catalogCached: boolean
  catalogError: string | null
  job: MemePackJobState
}

export interface WhaleMeme {
  id: string
  tag: MemeMood
  fineTag: string
  caption: string
  keywords: string
  path: string
  packId: string
}

export interface MemePickRequest {
  tag?: string
  query?: string
  excludePaths?: readonly string[]
}

export interface MemePickResult {
  path: string
  tag: string
  caption: string
  packId: string
  source: 'dsh-meme' | 'local' | 'shared'
}

export interface DshMemePackMeta {
  id: string
  name?: string
  count?: number
  description?: string
}

export interface DshMemeSearchItem {
  path: string
  tag?: string
  caption?: string
  keywords?: string
  pack?: string
  packName?: string
}

export interface DshMemeSearchResponse {
  ok: boolean
  query?: string
  memes?: readonly DshMemeSearchItem[]
}

export interface DshMemePickResponse {
  ok: boolean
  path?: string
  tag?: string
  caption?: string
  keywords?: string
  pack?: string
  packName?: string
  reason?: string
}

/** Read-only service provided by community plugin `dsh-meme` (`ctx.provide('dshMeme', ...)`). */
export interface DshMemeService {
  contractVersion?: number
  packs(): readonly DshMemePackMeta[]
  search(options?: { query?: string; tag?: string; limit?: number; packId?: string }): DshMemeSearchResponse
  pick(options?: { query?: string; tag?: string; limit?: number; packId?: string }): DshMemePickResponse
}
