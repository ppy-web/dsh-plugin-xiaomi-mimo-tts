import { cp, mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { CALL_LIVE2D_DIRECTORY, createCallModelDirectoryHandler, createCallModelHandler, createCallModelsHandler } from '../../src/host/call-recognition.js'
import { CALL_LIVE2D_DIRECTORY_ROUTE, CALL_LIVE2D_MODEL_ROUTE, CALL_LIVE2D_MODELS_ROUTE, TTS_WORKBENCH_ART } from '../../src/constants.js'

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

function previewAssets(): Plugin {
  const openModelDirectory = createCallModelDirectoryHandler()
  const modelStatus = createCallModelHandler(pathToFileURL(path.join(CALL_LIVE2D_DIRECTORY, 'kujira.livliv')))
  const listModels = createCallModelsHandler(CALL_LIVE2D_DIRECTORY)
  return {
    name: 'xiaomi-mimo-preview-assets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = request.url?.split('?', 1)[0]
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
