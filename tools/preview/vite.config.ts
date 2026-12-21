import { execFile } from 'node:child_process'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { CALL_LIVE2D_DIRECTORY, createCallModelDirectoryHandler, createCallModelHandler, createCallModelsHandler } from '../../src/host/call-recognition.js'
import { CALL_LIVE2D_DIRECTORY_ROUTE, CALL_LIVE2D_MODEL_ROUTE, CALL_LIVE2D_MODELS_ROUTE, TTS_WORKBENCH_ART } from '../../src/constants.js'

const execFileAsync = promisify(execFile)
const RELEASES_SNAPSHOT_REPO = 'ppy-web/dsh-plugin-xiaomi-mimo-tts'
const RELEASES_SNAPSHOT_API = `https://api.github.com/repos/${RELEASES_SNAPSHOT_REPO}/releases?per_page=100`
const RELEASES_SNAPSHOT_ROUTE = '/releases.json'

const require = createRequire(import.meta.url)
const uiPrimitivesEntry = require.resolve('@deepseek-ai/dsh-client-ui-primitives/src/client/index.ts')

const previewRoot = fileURLToPath(new URL('.', import.meta.url))
const repositoryRoot = path.resolve(previewRoot, '..', '..')
const pluginRoute = '/plugins/xiaomi-mimo-tts/'
const repositoryName = process.env.GITHUB_REPOSITORY?.split('/', 2)[1]
const pagesBase = process.env.GITHUB_ACTIONS === 'true' && repositoryName !== undefined
  ? `/${repositoryName}/`
  : '/'

const assetDirectories = new Map([
  ['preview-audio', path.join(previewRoot, 'assets', 'audio')],
])

const assetFiles = new Map([
  ['passport-screen.webp', path.join(repositoryRoot, 'assets', 'ui', 'passport-screen.webp')],
  ['passport-device.webp', path.join(repositoryRoot, 'assets', 'ui', 'passport-device.webp')],
  ['update-celebration-whale.webp', path.join(repositoryRoot, 'assets', 'ui', 'update-celebration-whale.webp')],
  ['mimo.svg', path.join(repositoryRoot, 'assets', 'mimo.svg')],
  ['provider-moss-logo.svg', path.join(repositoryRoot, 'assets', 'ui', 'provider-moss-logo.svg')],
  ['toggle-characters.webp', path.join(repositoryRoot, 'assets', 'ui', 'toggle-characters.webp')],
  ['sound-effects-toggle-characters.webp', path.join(repositoryRoot, 'assets', 'ui', 'sound-effects-toggle-characters.webp')],
  ['provider-mimo.webp', path.join(repositoryRoot, 'assets', 'ui', 'provider-mimo.webp')],
  ['provider-doubao.webp', path.join(repositoryRoot, 'assets', 'ui', 'provider-doubao.webp')],
  ['provider-fish.webp', path.join(repositoryRoot, 'assets', 'ui', 'provider-fish.webp')],
  ['provider-breeze.webp', path.join(repositoryRoot, 'assets', 'ui', 'provider-breeze.webp')],
  ['provider-external-takeover.webp', path.join(repositoryRoot, 'assets', 'ui', 'provider-external-takeover.webp')],
  ['api-key-whale.webp', path.join(repositoryRoot, 'assets', 'ui', 'api-key-whale.webp')],
  ['call-whale.webp', path.join(repositoryRoot, 'assets', 'ui', 'call-whale.webp')],
  ['call-live2d-kujira.livliv', path.join(repositoryRoot, 'assets', 'live2d', 'kujira.livliv')],
  ['history-empty-whale.webp', path.join(repositoryRoot, 'assets', 'plugin-icons', 'avatar.webp')],
  ['archive-empty-whale.webp', path.join(repositoryRoot, 'assets', 'ui', 'archive-empty-whale.webp')],
  ['studio-empty-whale.webp', path.join(repositoryRoot, 'assets', 'ui', 'studio-empty-whale.webp')],
  ['qqbot-icon.webp', path.join(repositoryRoot, 'assets', 'plugin-icons', 'qqbot.webp')],
  ['passport-icon.webp', path.join(repositoryRoot, 'assets', 'plugin-icons', 'passport.webp')],
  ...Object.values(TTS_WORKBENCH_ART).flat().map(route => {
    const name = path.basename(route)
    return [name, path.join(repositoryRoot, 'assets', 'ui', name)] as const
  }),
  ['qq-group.webp', path.join(repositoryRoot, 'assets', 'ui', 'qq-group.webp')],
  ['provider-mimo-logo.png', path.join(repositoryRoot, 'assets', 'ui', 'provider-mimo-logo.png')],
  ['provider-doubao-logo.png', path.join(repositoryRoot, 'assets', 'ui', 'provider-doubao-logo.png')],
  ['provider-fish-logo.png', path.join(repositoryRoot, 'assets', 'ui', 'provider-fish-logo.png')],
  ['provider-breeze-logo.png', path.join(repositoryRoot, 'assets', 'ui', 'provider-breeze-logo.png')],
])

function resolvePreviewAsset(url: string | undefined): string | undefined {
  if (url === undefined) return undefined
  const pathname = decodeURIComponent(url.split('?', 1)[0] ?? '')
  if (!pathname.startsWith(pluginRoute)) return undefined
  const relative = pathname.slice(pluginRoute.length)
  const direct = assetFiles.get(relative)
  if (direct !== undefined) return direct
  const separator = relative.indexOf('/')
  if (separator < 1) return undefined
  const directory = assetDirectories.get(relative.slice(0, separator))
  if (directory === undefined) return undefined
  const filename = relative.slice(separator + 1)
  if (filename !== path.basename(filename)) return undefined
  return path.join(directory, filename)
}

function contentType(filename: string): string {
  if (filename.endsWith('.svg')) return 'image/svg+xml'
  if (filename.endsWith('.png')) return 'image/png'
  if (filename.endsWith('.webp')) return 'image/webp'
  if (filename.endsWith('.mp3')) return 'audio/mpeg'
  return 'application/octet-stream'
}

function compactReleasePayload(rawList: unknown): string | null {
  if (!Array.isArray(rawList) || rawList.length === 0) return null
  const releases = rawList
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && (item as Record<string, unknown>).draft !== true))
    .map(item => ({
      id: item.id,
      tag_name: item.tag_name,
      name: item.name,
      body: item.body,
      published_at: item.published_at,
      created_at: item.created_at,
      prerelease: item.prerelease,
      draft: false,
      html_url: item.html_url,
      assets: Array.isArray(item.assets)
        ? item.assets
          .filter((asset): asset is Record<string, unknown> => Boolean(asset && typeof asset === 'object'))
          .map(asset => ({
            name: asset.name,
            size: asset.size,
            browser_download_url: asset.browser_download_url,
          }))
        : [],
    }))
  if (releases.length === 0) return null
  return JSON.stringify({ fetchedAt: new Date().toISOString(), releases })
}

let cachedReleasesSnapshot: Promise<string | null> | null = null

function loadReleasesSnapshot(): Promise<string | null> {
  if (cachedReleasesSnapshot) return cachedReleasesSnapshot
  cachedReleasesSnapshot = (async () => {
    const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'dsh-plugin-xiaomi-mimo-tts-preview',
    }
    if (token) headers.Authorization = `Bearer ${token}`
    try {
      const response = await fetch(RELEASES_SNAPSHOT_API, {
        headers,
        signal: AbortSignal.timeout(8000),
      })
      if (response.ok) {
        const compacted = compactReleasePayload(await response.json())
        if (compacted) return compacted
      }
    } catch {
      // Fall through to optional local gh CLI fallback.
    }
    if (process.env.GITHUB_ACTIONS !== 'true') {
      try {
        const { stdout } = await execFileAsync(
          'gh',
          ['api', `repos/${RELEASES_SNAPSHOT_REPO}/releases?per_page=100`],
          { timeout: 8000, maxBuffer: 8 * 1024 * 1024 },
        )
        const compacted = compactReleasePayload(JSON.parse(stdout))
        if (compacted) return compacted
      } catch {
        // Offline or gh unavailable; preview will rely on runtime GitHub API fetch.
      }
    }
    return null
  })()
  return cachedReleasesSnapshot
}

function previewAssets(): Plugin {
  const openModelDirectory = createCallModelDirectoryHandler()
  const modelStatus = createCallModelHandler(pathToFileURL(path.join(CALL_LIVE2D_DIRECTORY, 'kujira.livliv')))
  const listModels = createCallModelsHandler(CALL_LIVE2D_DIRECTORY)
  return {
    name: 'xiaomi-mimo-preview-assets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = request.url?.split('?', 1)[0]
        if (pathname === RELEASES_SNAPSHOT_ROUTE && request.method === 'GET') {
          void loadReleasesSnapshot().then(body => {
            if (body === null) {
              response.statusCode = 404
              response.end()
              return
            }
            response.statusCode = 200
            response.setHeader('content-type', 'application/json; charset=utf-8')
            response.setHeader('cache-control', 'no-cache')
            response.end(body)
          }).catch(() => next())
          return
        }
        if (pathname === CALL_LIVE2D_DIRECTORY_ROUTE || pathname === CALL_LIVE2D_MODELS_ROUTE || (pathname === CALL_LIVE2D_MODEL_ROUTE && (request.method === 'HEAD' || request.method === 'GET'))) {
          const remote = request.socket.remoteAddress ?? ''
          if (remote !== '::1' && !/^127\./u.test(remote) && !/^::ffff:127\./u.test(remote)) { response.statusCode = 403; response.end(); return }
          void (pathname === CALL_LIVE2D_DIRECTORY_ROUTE ? openModelDirectory(request, response, { principal: { kind: 'owner' } }) : pathname === CALL_LIVE2D_MODELS_ROUTE ? listModels(request, response) : modelStatus(request, response))
          return
        }
        const filename = resolvePreviewAsset(request.url)
        if (filename === undefined) return next()
        void readFile(filename).then((body) => {
          response.statusCode = 200
          response.setHeader('content-type', contentType(filename))
          response.end(body)
        }).catch(() => next())
      })
    },
    async writeBundle(options) {
      if (options.dir === undefined) return
      const destination = path.join(options.dir, pluginRoute)
      await mkdir(destination, { recursive: true })
      for (const [name, source] of assetFiles) {
        await cp(source, path.join(destination, name))
      }
      for (const [name, source] of assetDirectories) {
        await cp(source, path.join(destination, name), { recursive: true })
      }
      const snapshot = await loadReleasesSnapshot()
      if (snapshot !== null) {
        await writeFile(path.join(options.dir, 'releases.json'), snapshot, 'utf8')
      }
    },
  }
}

export default defineConfig(({ command }) => ({
  root: previewRoot,
  base: pagesBase,
  publicDir: false,
  plugins: [previewAssets()],
  resolve: {
    alias: [
      {
        find: /^@deepseek-ai\/dsh-client-ui-primitives(?:\/client)?$/,
        replacement: uiPrimitivesEntry,
      },
    ],
  },
  optimizeDeps: {
    exclude: ['@deepseek-ai/dsh-client-ui-primitives', '@deepseek-ai/dsh-client-ui-primitives/client'],
    include: ['anser', 'mdast-util-from-markdown > micromark > debug'],
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify(command === 'serve' ? 'development' : 'production'),
  },
  server: {
    host: true,
    open: false,
  },
  build: {
    outDir: path.join(repositoryRoot, '.preview-dist'),
    emptyOutDir: true,
  },
}))
