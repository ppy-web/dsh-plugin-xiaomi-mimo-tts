import { DEFAULT_TTS_SETTINGS, isSupportedTtsApiKey, type TtsSettings } from '../../src/types/settings.js'
import { resolveTtsSettings } from '../../src/utils/settings.js'
import {
  TTS_API_KEY_STATUS_ROUTE,
  TTS_MOSS_PROBE_ROUTE,
  TTS_MOSS_SYNTH_ROUTE,
  TTS_ROUTE,
  TTS_STREAM_ROUTE,
} from '../../src/constants.js'
import type { ExternalSpeechEngineState } from '../../src/host-api.js'
import { TTS_PROVIDERS, ttsApiKey } from '../../src/types/providers.js'
import type { TtsProvider } from '../../src/types/providers.js'
import {
  TTS_MAINTENANCE_ROUTE,
  TTS_ARCHIVE_ALL_ROUTE,
  TTS_ARCHIVE_AUDIO_ROUTE,
  TTS_ARCHIVE_ENTRY_AUDIO_ROUTE,
  TTS_ARCHIVE_ENTRY_FINALIZE_ROUTE,
  TTS_ARCHIVE_ENTRY_PARTS_ROUTE,
  TTS_ARCHIVE_ENTRY_ROUTE,
  TTS_ARCHIVE_LIST_ROUTE,
  TTS_ARCHIVE_STATS_ROUTE,
  TTS_DUPLEX_ROUTE,
  TTS_ENGINE_SELECTION_ROUTE,
  TTS_QQ_MEME_PACKS_ROUTE,
  TTS_QQ_MEMORY_ROUTE,
  TTS_QQ_STATUS_ROUTE,
  CALL_LIVE2D_MODELS_ROUTE,
  TTS_STUDIO_PREVIEW_ROUTE,
} from '../../src/constants.js'
import type { ArchiveRecord } from '../../src/types/archive.js'
import {
  PASSPORT_ASR_TEST_ROUTE, PASSPORT_PRESETS_ROUTE, PASSPORT_STATUS_ROUTE, PASSPORT_TOKEN_COPY_ROUTE,
  DEFAULT_PASSPORT_SETTINGS, type PassportSettings, type PassportConnectionStatus,
} from '../../src/types/passport.js'
import type { QqMemoryPeer } from '../../src/client/settings/qqbot-memory.js'
import type { AudioHistory } from '../../src/client/history/audio-history.js'
import { DEFAULT_RECOMMENDED_MEME_PACK_ID, type MemePackCatalogEntry, type MemePacksSnapshot } from '../../src/types/meme-packs.js'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { PluginsSubject } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { PcmRecording } from '../../src/client/history/pcm-recording.js'
import type { ApiKeyStatus } from '../../src/client/settings/api-key-state.js'
import { engineStateStore } from '../../src/client/engine-state.js'
import { createPreviewRoute } from './preview-route.js'

export type PreviewComponentScope<T extends object> = ConfigForm<T> & {
  setWritable(writable: boolean): void
  reset(): void
}

export function componentScope<T extends object>(initial: Readonly<T>): PreviewComponentScope<T> {
  let value = structuredClone(initial) as T
  let revision = 1
  const listeners = new Set<() => void>()
  const base = structuredClone(initial) as T
  let snapshot: ConfigFormSnapshot<T> = { status: 'ready', value, base, user: {}, writable: true, revision }
  const mutate = async (ops: readonly ({ op: 'set'; path: string[]; value: unknown } | { op: 'unset'; path: string[] })[], expectedRevision?: number): Promise<boolean> => {
    if (!snapshot.writable || (expectedRevision !== undefined && expectedRevision !== revision)) return false
    const next = structuredClone(value) as unknown as Record<string, unknown>
    for (const op of ops) {
      const [group, field] = op.path
      if (!group) continue
      const target = field ? next[group] as Record<string, unknown> : next
      const key = field ?? group
      if (op.op === 'set') target[key] = op.value
      else target[key] = field ? (base[group as keyof T] as unknown as Record<string, unknown>)[field] : base[group as keyof T]
    }
    value = next as unknown as T
    snapshot = { status: 'ready', value, base, user: value, writable: snapshot.writable, revision: ++revision }
    for (const listener of listeners) listener()
    return true
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    reset() {
      value = structuredClone(base)
      snapshot = { ...snapshot, value, user: {}, revision: ++revision }
      for (const listener of listeners) listener()
    },
    setWritable(writable) {
      snapshot = { ...snapshot, writable }
      for (const listener of listeners) listener()
    },
    async set(field, next) { return mutate([{ op: 'set', path: [field], value: next }]) },
    async unset(field) { return mutate([{ op: 'unset', path: [field] }]) },
    mutate,
  }
}

const pluginChangeListeners = new Set<() => void>()
let pluginChanging = false
export const previewPluginChanges = {
  getSnapshot: () => pluginChanging,
  subscribe: (listener: () => void) => {
    pluginChangeListeners.add(listener)
    return () => { pluginChangeListeners.delete(listener) }
  },
  set: (next: boolean) => {
    pluginChanging = next
    for (const listener of pluginChangeListeners) listener()
  },
}

const previewPluginPkg = { name: 'dsh-xiaomi-tts', installed: true, availability: 'available', official: false, enabled: true, rows: [] } as const
export const PREVIEW_PLUGIN_SUBJECT: PluginsSubject = { kind: 'bundle', pkg: previewPluginPkg }

export class PreviewSettingsScope implements ConfigForm<TtsSettings> {
  private readonly listeners = new Set<() => void>()
  private readonly base: TtsSettings = { ...DEFAULT_TTS_SETTINGS, apiKey: '' }
  private user: TtsSettings = {}
  private writable = true
  private revision = 1
  keyStatusPreview: ApiKeyStatus | null = null
  private snapshot = this.createSnapshot()

  getSnapshot(): ConfigFormSnapshot<TtsSettings> {
    return this.snapshot
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async set(field: string, value: unknown): Promise<boolean> {
    if (!this.writable) throw new Error('Preview settings are read-only')
    this.user = { ...this.user, [field]: value }
    this.publish()
    return true
  }

  async mutate(ops: Parameters<ConfigForm<TtsSettings>['mutate']>[0], revision?: number): Promise<boolean> {
    if (!this.writable) throw new Error('Preview settings are read-only')
    if (revision !== undefined && revision !== this.revision) return false
    const next = { ...this.user } as Record<string, unknown>
    for (const op of ops) {
      const field = op.path[0]
      if (field === undefined || op.path.length !== 1) continue
      if (op.op === 'set') next[field] = op.value
      else delete next[field]
    }
    this.user = next as TtsSettings
    this.publish()
    return true
  }

  async unset(field: string): Promise<boolean> {
    if (!this.writable) throw new Error('Preview settings are read-only')
    const next = { ...this.user } as Record<string, unknown>
    delete next[field]
    this.user = next as TtsSettings
    this.publish()
    return true
  }

  setWritable(writable: boolean): void {
    if (this.writable === writable) return
    this.writable = writable
    this.publish()
  }

  compact(): number {
    const fields = Object.keys(this.user) as (keyof TtsSettings)[]
    const defaults = fields.filter(key => JSON.stringify(this.user[key]) === JSON.stringify(this.base[key]))
    if (defaults.length) {
      const remaining = { ...this.user }
      for (const field of defaults) delete remaining[field]
      this.user = remaining
      this.publish()
    }
    return defaults.length
  }

  reset(): void {
    this.keyStatusPreview = null
    this.user = {}
    this.writable = true
    this.publish()
  }

  apiKeyStatus(provider: TtsProvider = this.snapshot.value?.provider ?? 'xiaomi'): { configured: boolean; supported: boolean; provider: TtsProvider } {
    if (this.keyStatusPreview !== null) return {
      configured: this.keyStatusPreview !== 'missing',
      supported: this.keyStatusPreview === 'recognized',
      provider,
    }
    const apiKey = ttsApiKey({ ...resolveTtsSettings(this.snapshot.value), provider })
    return {
      provider,
      configured: apiKey.length > 0,
      supported: isSupportedTtsApiKey(apiKey, provider),
    }
  }

  setKeyStatusPreview(status: ApiKeyStatus | null): void {
    this.keyStatusPreview = status
    this.publish()
  }

  private createSnapshot(): ConfigFormSnapshot<TtsSettings> {
    return {
      status: 'ready',
      value: { ...this.base, ...this.user },
      base: this.base,
      user: this.user,
      revision: this.revision,
      writable: this.writable,
    }
  }

  private publish(): void {
    this.revision += 1
    this.snapshot = this.createSnapshot()
    for (const listener of this.listeners) listener()
  }
}
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

/** A short local tone exercises the real playback/history UI without API credentials. */
function previewPcm(): ArrayBuffer {
  const samples = new ArrayBuffer(24000)
  const view = new DataView(samples)
  for (let index = 0; index < 12000; index += 1) {
    const envelope = Math.sin(Math.PI * index / 12000)
    view.setInt16(index * 2, Math.round(Math.sin(2 * Math.PI * 440 * index / 24000) * envelope * 4000), true)
  }
  return samples
}

function previewAudioResponse(stream: boolean): Response {
  const samples = previewPcm()
  if (stream) {
    const pcm = btoa(Array.from(new Uint8Array(samples), (byte) => String.fromCharCode(byte)).join(''))
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { audio: { data: pcm } } }] })}\n\ndata: [DONE]\n\n`, {
      headers: { 'content-type': 'text/event-stream' },
    })
  }
  const recording = new PcmRecording()
  recording.appendBytes(new Uint8Array(samples))
  return new Response(recording.toWav(), { headers: { 'content-type': 'audio/wav' } })
}

/** Keep the preview shell local: host mutations and MiMo requests are simulated. */
const PREVIEW_MEME_MAX_ZIP_BYTES = 200 * 1024 * 1024

const PREVIEW_MEME_CATALOG: readonly MemePackCatalogEntry[] = [
  {
    id: DEFAULT_RECOMMENDED_MEME_PACK_ID,
    name: '鲸鱼娘表情包',
    version: '1.0.1',
    description: '91 张鲸鱼娘日常与情绪表情包',
    count: 91,
    bytes: 3_582_345,
    maintainer: 'Luocheng114',
    license: 'noncommercial-fan',
    archiveUrl: 'https://github.com/yyh-001/dsh-meme-packs/releases/download/whale-girl-emoji-v1.0.1/whale-girl-emoji-v1.0.1.zip',
    sha256: '0'.repeat(64),
    homepage: 'https://fisharchive.pages.dev/',
    keywords: ['鲸鱼娘', 'DeepSeek'],
  },
  {
    id: 'deepseek-maojing',
    name: '猫鲸表情包',
    version: '1.0.1',
    description: '64 张猫鲸风格梗图，CC0 协议',
    count: 64,
    bytes: 10_678_897,
    maintainer: '1cyberlangke1',
    license: 'CC0-1.0',
    archiveUrl: 'https://github.com/yyh-001/dsh-meme-packs/releases/download/deepseek-maojing-v1.0.1/deepseek-maojing-v1.0.1.zip',
    sha256: '1'.repeat(64),
    homepage: 'https://xn--pssy23gqgbz2d718b.com/topics/maojing.html',
    keywords: ['猫鲸', 'CC0'],
  },
  {
    id: 'dafeiyu-001',
    name: '大肥鱼',
    version: '1.3.1',
    description: '24 张 DeepSeek 鲸鱼娘 Q 版日常表情',
    count: 24,
    bytes: 950_263,
    maintainer: 'yyh-001',
    license: 'personal',
    archiveUrl: 'https://github.com/yyh-001/dsh-meme-packs/releases/download/dafeiyu-001-v1.3.1/dafeiyu-001-v1.3.1.zip',
    sha256: '2'.repeat(64),
    homepage: 'https://github.com/yyh-001/dsh-meme',
    keywords: ['大肥鱼', 'chibi'],
  },
  {
    id: 'dafeiyu-2-emotes',
    name: '大肥鱼2.0 动态表情包',
    version: '1.0.0',
    description: '239 张高帧率动态表情包',
    count: 239,
    bytes: 170_707_186,
    maintainer: 'yyh-001',
    license: 'noncommercial-fan',
    archiveUrl: 'https://github.com/yyh-001/dsh-meme-packs/releases/download/dafeiyu-2-emotes-v1.0.0/dafeiyu-2-emotes-v1.0.0.zip',
    sha256: '3'.repeat(64),
    homepage: 'https://emotelab.app/',
    source: 'https://steamcommunity.com/sharedfiles/filedetails/?id=3811197171',
    keywords: ['大肥鱼', '动态'],
  },
]

function createPreviewMemeState(): { handle: (method: string, bodyText?: string) => Response; dispose: () => void } {
  const mode = new URL(window.location.href).searchParams.get('memes')
  let timer: ReturnType<typeof setInterval> | undefined
  const recommended = PREVIEW_MEME_CATALOG[0]!
  let state: MemePacksSnapshot = {
    managedByExternal: mode === 'external',
    externalPackCount: mode === 'external' ? 3 : 0,
    recommendedId: DEFAULT_RECOMMENDED_MEME_PACK_ID,
    maxZipBytes: PREVIEW_MEME_MAX_ZIP_BYTES,
    installed: mode === 'installed' || mode === 'update' ? {
      id: recommended.id,
      name: recommended.name,
      version: mode === 'update' ? '1.0.0' : recommended.version,
      description: recommended.description,
      count: mode === 'update' ? 85 : recommended.count,
      maintainer: recommended.maintainer,
      license: recommended.license,
      ...(recommended.homepage ? { homepage: recommended.homepage } : {}),
      ...(recommended.source ? { sourceUrl: recommended.source } : {}),
      installedAt: Date.now() - 60_000,
      source: 'local',
    } : null,
    sharedPacks: [],
    availableUpdate: mode === 'update' ? {
      packId: recommended.id,
      version: recommended.version,
      count: recommended.count,
      currentVersion: '1.0.0',
    } : null,
    catalog: mode === 'update' ? PREVIEW_MEME_CATALOG : null,
    catalogCheckedAt: mode === 'update' ? Date.now() : null,
    catalogCached: false,
    catalogError: mode === 'error' ? 'pack-offline' : null,
    job: mode === 'error' ? { status: 'failed', packId: recommended.id, error: 'pack-offline' } : { status: 'idle' },
  }
  const clearTimer = (): void => {
    if (timer !== undefined) {
      clearInterval(timer)
      timer = undefined
    }
  }
  return {
    dispose: clearTimer,
    handle(method, bodyText) {
      if (method === 'GET') return jsonResponse(state)
      const body = JSON.parse(bodyText || '{}') as { action?: string; packId?: string }
      if (body.action === 'check') {
        state = {
          ...state,
          catalog: PREVIEW_MEME_CATALOG,
          catalogCheckedAt: Date.now(),
          catalogError: null,
          availableUpdate: state.installed
            ? (() => {
              const latest = PREVIEW_MEME_CATALOG.find(item => item.id === state.installed!.id)
              return latest && latest.version !== state.installed!.version
                ? { packId: latest.id, version: latest.version, count: latest.count, currentVersion: state.installed!.version }
                : null
            })()
            : null,
        }
        return jsonResponse(state)
      }
      if (body.action === 'cancel') {
        clearTimer()
        state = { ...state, job: { status: 'idle' } }
        return jsonResponse(state)
      }
      if (body.action === 'remove') {
        clearTimer()
        state = { ...state, installed: null, availableUpdate: null, job: { status: 'idle' } }
        return jsonResponse(state)
      }
      if (body.action === 'install') {
        clearTimer()
        const target = PREVIEW_MEME_CATALOG.find(item => item.id === body.packId) ?? recommended
        const total = 1800 * 1024
        let received = 220 * 1024
        state = { ...state, catalog: PREVIEW_MEME_CATALOG, catalogError: null, job: { status: 'installing', packId: target.id, received, total } }
        timer = setInterval(() => {
          received += 450 * 1024
          if (received >= total) {
            clearTimer()
            state = {
              ...state,
              installed: {
                id: target.id, name: target.name, version: target.version, description: target.description,
                count: target.count, maintainer: target.maintainer, license: target.license,
                ...(target.homepage ? { homepage: target.homepage } : {}),
                ...(target.source ? { sourceUrl: target.source } : {}),
                installedAt: Date.now(), source: 'local',
              },
              availableUpdate: null,
              job: { status: 'idle' },
            }
          } else {
            state = { ...state, job: { status: 'installing', packId: target.id, received, total } }
          }
        }, 300)
        return jsonResponse(state, 202)
      }
      return jsonResponse({ error: 'invalid-pack-action' }, 400)
    },
  }
}

function createMemoryPreview() {
  const now = Date.now()
  const peer: QqMemoryPeer = {
    key: 'demo', appId: 'preview', scope: 'c2c', peerId: 'Demo', memoryEnabled: true,
    entries: [{ id: '1', kind: 'preference', text: '喜欢用茉莉的声音听故事', updatedAt: now }],
    topics: [{ id: '2', title: '下次继续聊海洋', updatedAt: now, expiresAt: now + 86400000 }],
  }
  return (method: string, body?: BodyInit | null): Response => {
    if (method === 'GET') return jsonResponse({ peers: [peer] })
    if (method !== 'POST' || typeof body !== 'string') return jsonResponse({}, 400)
    const { key, action, id, text } = JSON.parse(body)
    if (key !== peer.key) return jsonResponse({}, 404)
    if (action === 'pause' || action === 'resume') peer.memoryEnabled = action === 'resume'
    if (action === 'clear' || action === 'delete') {
      peer.entries = peer.entries.filter(item => action !== 'clear' && item.id !== id)
      peer.topics = peer.topics.filter(item => action !== 'clear' && item.id !== id)
    }
    if (action === 'save') {
      for (const entry of peer.entries) if (entry.id === id) entry.text = text
      for (const topic of peer.topics) if (topic.id === id) topic.title = text
    }
    return jsonResponse(peer)
  }
}

export function installPreviewFetch(
  scope: PreviewSettingsScope, history: AudioHistory, passport: ConfigForm<PassportSettings>, resetComponents: () => void,
): () => void {
  const memory = createMemoryPreview()
  let cleanupPending = false
  const originalFetch = globalThis.fetch.bind(globalThis)
  const previewRoute = createPreviewRoute(document.baseURI)
  const restoreSockets = installPreviewSockets(previewRoute)
  const previewMemes = createPreviewMemeState()
  const previewArchive = new Map<string, { record: ArchiveRecord; blob?: Blob }>()
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = input instanceof Request ? input.url : String(input)
    const url = new URL(rawUrl, document.baseURI)
    const pathname = previewRoute(url)
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
    if (!import.meta.env.DEV && pathname === CALL_LIVE2D_MODELS_ROUTE && method === 'GET') {
      return jsonResponse({ directory: '~/.dsh-xiaomi-tts/livliv', models: ['kujira.livliv'] })
    }
    if (pathname === TTS_ARCHIVE_LIST_ROUTE && method === 'GET') {
      const entries = [...previewArchive.values()].map(item => item.record).sort((a, b) => b.createdAt - a.createdAt)
      return jsonResponse({ entries, total: entries.length, bytes: entries.reduce((sum, item) => sum + item.bytes, 0) })
    }
    if (pathname === TTS_ARCHIVE_STATS_ROUTE && method === 'GET') {
      const view = history.getSnapshot()
      const capacity = history.getCapacity()
      return jsonResponse({
        count: view.entries.length, bytes: view.totalBytes, directory: 'preview/',
        maxEntries: capacity.entries, maxBytes: capacity.bytes,
      })
    }
    if (pathname === TTS_MAINTENANCE_ROUTE) {
      if (method === 'GET') return jsonResponse({ pending: cleanupPending })
      if (method !== 'POST' || typeof init?.body !== 'string') return jsonResponse({ error: 'invalid-method' }, 405)
      const { action } = JSON.parse(init.body)
      if (action === 'clear-data') {
        cleanupPending = true
        return jsonResponse({ pending: true })
      }
      if (action === 'reset') {
        scope.reset()
        resetComponents()
        return jsonResponse({ changed: 3, failed: 0 })
      }
      if (action === 'compact') return jsonResponse({ changed: scope.compact(), failed: 0 })
      return jsonResponse({ error: 'invalid-action' }, 400)
    }
    if (pathname === TTS_ARCHIVE_ALL_ROUTE && method === 'DELETE') {
      previewArchive.clear()
      return jsonResponse({ cleared: true })
    }
    if (pathname === TTS_ARCHIVE_ENTRY_ROUTE) {
      if (method === 'GET') {
        const key = url.searchParams.get('replyId') ?? url.searchParams.get('id') ?? ''
        const found = previewArchive.get(key)
        if (!found || (url.searchParams.has('replyId') && found.record.status !== 'complete')) return jsonResponse({ error: 'archive-entry-not-found' }, 404)
        return jsonResponse(found.record)
      }
      if (method === 'DELETE') {
        const id = url.searchParams.get('id') ?? ''
        previewArchive.delete(id)
        return jsonResponse({ deleted: id })
      }
      if (method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Partial<ArchiveRecord>
        const now = Date.now()
        const id = body.id ?? body.replyId ?? crypto.randomUUID()
        const text = body.text ?? ''
        const record: ArchiveRecord = {
          version: 1,
          id,
          ...(body.replyId ? { replyId: body.replyId } : {}),
          ...(body.sessionId ? { sessionId: body.sessionId } : {}),
          ...(body.messageId ? { messageId: body.messageId } : {}),
          source: body.source ?? 'preview',
          status: body.status ?? 'recording',
          createdAt: body.createdAt ?? now,
          updatedAt: now,
          text,
          textLength: Array.from(text).length,
          format: body.format ?? 'wav',
          bytes: 0,
          voiceRateApplied: body.voiceRateApplied === true,
          ...(body.configFingerprint ? { configFingerprint: body.configFingerprint } : {}),
          ...(body.configLabel ? { configLabel: body.configLabel } : {}),
          ...(body.engine ? { engine: body.engine } : {}),
        }
        previewArchive.set(id, { record })
        return jsonResponse({ entry: record }, 201)
      }
    }
    if (pathname === TTS_ARCHIVE_ENTRY_AUDIO_ROUTE && method === 'PUT') {
      const id = url.searchParams.get('id') ?? ''
      const found = previewArchive.get(id)
      if (!found) return jsonResponse({ error: 'archive-entry-not-found' }, 404)
      const blob = init?.body instanceof Blob ? init.body : new Blob([init?.body as BlobPart ?? ''])
      found.blob = blob
      found.record = { ...found.record, status: (url.searchParams.get('status') as 'complete' | 'partial') || 'complete', bytes: blob.size, updatedAt: Date.now() }
      return jsonResponse({ entry: found.record })
    }
    if (pathname === TTS_ARCHIVE_ENTRY_PARTS_ROUTE && method === 'POST') {
      const id = url.searchParams.get('id') ?? ''
      const found = previewArchive.get(id)
      if (!found) return jsonResponse({ error: 'archive-entry-not-found' }, 404)
      const blob = init?.body instanceof Blob ? init.body : new Blob([init?.body as BlobPart ?? ''])
      found.blob = blob
      return jsonResponse({ id, seq: Number(url.searchParams.get('seq') ?? 0), bytes: blob.size })
    }
    if (pathname === TTS_ARCHIVE_ENTRY_FINALIZE_ROUTE && method === 'POST') {
      const id = url.searchParams.get('id') ?? ''
      const found = previewArchive.get(id)
      if (!found) return jsonResponse({ error: 'archive-entry-not-found' }, 404)
      found.record = { ...found.record, status: 'complete', bytes: found.blob?.size ?? 0, updatedAt: Date.now() }
      return jsonResponse({ entry: found.record, skipped: false })
    }
    if (pathname === TTS_ARCHIVE_AUDIO_ROUTE && (method === 'GET' || method === 'HEAD')) {
      const id = url.searchParams.get('id') ?? ''
      const found = previewArchive.get(id)
      if (!found?.blob) return jsonResponse({ error: 'archive-audio-not-found' }, 404)
      return new Response(method === 'HEAD' ? null : found.blob, {
        status: 200,
        headers: { 'content-type': found.record.format === 'mp3' ? 'audio/mpeg' : 'audio/wav', 'content-length': String(found.blob.size) },
      })
    }
    if (pathname === TTS_QQ_MEMORY_ROUTE) return memory(method, init?.body)
    if (pathname === PASSPORT_STATUS_ROUTE && method === 'GET') {
      const { accessToken, host, port } = passport.getSnapshot().value ?? DEFAULT_PASSPORT_SETTINGS
      const demo: PassportConnectionStatus = {
        configured: !!accessToken, listening: !!accessToken, connected: false, servicesReady: true, recognitionReady: true,
        host, port, addresses: [{ name: document.documentElement.lang.startsWith('zh') ? '演示电脑' : 'Demo computer', address: '192.168.1.10' }],
        recognitionChoices: [{ id: 'deepseek-asr', name: 'DeepSeek', configured: true }, { id: 'sensevoice', name: 'SenseVoice', configured: true },
          { id: 'xiaomi-mimo-tts-asr', name: 'Xiaomi MiMo ASR', configured: true }, { id: 'xiaomi-mimo-tts-doubao-asr', name: 'Doubao ASR', configured: true }],
      }
      return jsonResponse(demo)
    }
    if (pathname === PASSPORT_PRESETS_ROUTE && method === 'GET') {
      return jsonResponse({ presets: [{ id: 'standard', name: document.documentElement.lang.startsWith('zh') ? '通用助手' : 'General assistant' }] })
    }
    if (pathname === PASSPORT_ASR_TEST_ROUTE && method === 'POST') return jsonResponse({ ok: true })
    if (pathname === PASSPORT_TOKEN_COPY_ROUTE && method === 'POST') return jsonResponse({ token: passport.getSnapshot().value?.accessToken ?? '' })
    if (pathname === TTS_QQ_MEME_PACKS_ROUTE) {
      return previewMemes.handle(method, typeof init?.body === 'string' ? init.body : undefined)
    }
    if (pathname === TTS_QQ_STATUS_ROUTE && method === 'GET') {
      const state = new URL(window.location.href).searchParams.get('qqstatus')
      return jsonResponse({ toolsReady: true, relayReady: true, sender: state === 'ready' ? 'available' : state === 'unknown' ? 'unknown' : 'missing',
        lastTurn: state === 'ready' ? { time: Date.now(), sender: 'available', voice: 'available' } : null })
    }
    if (pathname === TTS_ENGINE_SELECTION_ROUTE) {
      const body = JSON.parse(String(init?.body))
      const state = engineStateStore.getSnapshot().engine!
      if (body.engineRevision !== state.revision) return jsonResponse({ error: 'speech-engine-changed' }, 409)
      const external = state.external ?? (state.provider.startsWith('external:') ? state as ExternalSpeechEngineState : undefined)
      if (body.configurationId !== undefined || !external || body.provider !== external.provider) return jsonResponse({ error: 'external-selection-invalid' }, 400)
      const revision = state.revision + 1
      const updated = { ...external, revision, selection: body.selection }
      const next = state.provider === external.provider ? { ...updated, external: updated } : { ...state, revision, external: updated }
      engineStateStore.accept(next)
      return jsonResponse(next)
    }

    if (pathname === TTS_API_KEY_STATUS_ROUTE) {
      if (scope.keyStatusPreview === 'unavailable') return jsonResponse({}, 503)
      if (scope.keyStatusPreview === 'loading') return new Promise((_resolve, reject) => {
        const abort = (): void => reject(new DOMException('Aborted', 'AbortError'))
        if (init?.signal?.aborted) abort()
        else init?.signal?.addEventListener('abort', abort, { once: true })
      })
      if (url.searchParams.get('provider') === 'open-api') {
        const saved = scope.getSnapshot().value
        const configured = Boolean(saved && 'openApiToken' in saved && saved.openApiToken)
        return jsonResponse({ configured, supported: configured })
      }
      const provider = TTS_PROVIDERS.find(item => item === url.searchParams.get('provider'))
      return jsonResponse(scope.apiKeyStatus(provider))
    }
    if (pathname === TTS_STUDIO_PREVIEW_ROUTE) return previewAudioResponse(false)
    if (pathname === TTS_ROUTE || pathname === TTS_STREAM_ROUTE) {
      const engine = engineStateStore.getSnapshot().engine
      if (engine?.provider.startsWith('external:') && !engine.ready) return jsonResponse({ error: 'external-provider-not-ready' }, 409)
      return previewAudioResponse(pathname === TTS_STREAM_ROUTE)
    }
    if (pathname === TTS_MOSS_PROBE_ROUTE) {
      return jsonResponse({
        ok: true,
        baseURL: 'http://127.0.0.1:18083',
        health: { status: 'ok', device: 'cpu', cpuRuntimeLoaded: true, textNormalizationStatus: 'preview' },
        warmup: { ready: true, failed: false, state: 'ready', progress: 1, message: 'Warmup complete.' },
        voices: [
          { id: 'demo-1', name: '🇨🇳 欢迎关注模思智能', prompt_speech: 'assets/audio/zh_1.wav' },
          { id: 'demo-2', name: '🇨🇳 深夜温柔晚安', prompt_speech: 'assets/audio/zh_6.wav' },
          { id: 'demo-3', name: '🇨🇳 台湾腔', prompt_speech: 'assets/audio/zh_4.wav' },
        ],
      })
    }
    if (pathname === TTS_MOSS_SYNTH_ROUTE) {
      return previewAudioResponse(false)
    }
    return originalFetch(input, init)
  }
  return () => {
    previewMemes.dispose()
    globalThis.fetch = originalFetch
    restoreSockets()
  }
}

/** Standalone previews exercise the real duplex consumer using a local synthetic tone. */
function installPreviewSockets(previewRoute: ReturnType<typeof createPreviewRoute>): () => void {
  const NativeSocket = globalThis.WebSocket
  const sockets = new Set<LocalSocket>()
  class LocalSocket extends EventTarget {
    readyState = 0
    binaryType = 'arraybuffer'
    onopen: ((event: Event) => void) | null = null
    onmessage: ((event: MessageEvent) => void) | null = null
    onclose: ((event: Event) => void) | null = null
    onerror: ((event: Event) => void) | null = null
    constructor() {
      super()
      sockets.add(this)
      queueMicrotask(() => { if (this.readyState === 0) {
        this.readyState = 1
        this.onopen?.(new Event('open'))
      } })
    }
    private emit(data: unknown): void { if (this.readyState === 1) this.onmessage?.(new MessageEvent('message', { data })) }
    send(raw: string): void {
      const command = JSON.parse(raw) as { type: string }
      queueMicrotask(() => {
        if (command.type === 'start') this.emit(JSON.stringify({ type: 'ready', sampleRate: 24000, channels: 1, sampleFormat: 's16le', format: 'pcm' }))
        if (command.type === 'text') this.emit(previewPcm())
        if (command.type === 'finish') {
          this.emit(JSON.stringify({ type: 'done' }))
          this.close()
        }
        if (command.type === 'cancel') this.close()
      })
    }
    close(): void {
      if (this.readyState === 3) return
      this.readyState = 3
      sockets.delete(this)
      queueMicrotask(() => this.onclose?.(new Event('close')))
    }
  }
  const PreviewSocket = function (url: string | URL, protocols?: string | string[]): WebSocket {
    if (previewRoute(new URL(url, document.baseURI)) === TTS_DUPLEX_ROUTE) return new LocalSocket() as unknown as WebSocket
    return new NativeSocket(url, protocols)
  }
  Object.assign(PreviewSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })
  globalThis.WebSocket = PreviewSocket as unknown as typeof WebSocket
  return () => {
    for (const socket of sockets) socket.close()
    globalThis.WebSocket = NativeSocket
  }
}
