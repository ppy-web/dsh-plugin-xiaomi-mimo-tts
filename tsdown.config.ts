import { readFileSync } from 'node:fs'
import path from 'node:path'
import { defineConfig, Rolldown } from 'tsdown'
import type { TsdownPlugin } from 'tsdown'
import { visualizer } from 'rollup-plugin-visualizer'
import { SourceMapConsumer, SourceMapGenerator } from 'source-map-js'

const PACKAGE_ID = 'dsh-xiaomi-tts'
const CLIENT_ENTRY = 'client.js'
const CLIENT_CHUNK = /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/u
const SOURCE_MAP_TRAILER = /\/\/#[ \t]*sourceMappingURL=[^\r\n]*\s*$/u

// dsh-loader 1.3.5 drops the chunk key and replaces require with a sync-only alias.
// Use its saved DSH loader only while that exact wrapper is active. Never patch the shared facade.
function clientRegistrationBanner(chunk: { isEntry: boolean; fileName: string }) {
  const chunkField = chunk.isEntry ? '' : `chunk: ${JSON.stringify(chunk.fileName)},`
  return `;((loader, spec) => {
    const wrap = loader[Symbol.for("@dsh-plugin/dsh-loader:load-wrap")]
    const load = wrap && loader.load === wrap.ours && typeof wrap.original === "function" ? wrap.original : loader.load
    load.call(loader, spec)
  })(window.__ModuleLoader__, { id: ${JSON.stringify(PACKAGE_ID)}, ${chunkField} factory: (require) => {`
}

function bundleVisualizer(target: 'client' | 'host') {
  return visualizer({
    filename: path.resolve('output/bundle-analysis', `${target}.html`),
    title: `${PACKAGE_ID} / ${target}`,
    template: 'treemap',
    gzipSize: true,
    brotliSize: true,
    sourcemap: target !== 'host',
    open: target === 'client' && process.env.DSH_BUNDLE_ANALYZE === '1',
  })
}

const CLIENT_EXTERNALS: readonly string[] = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-slots/client',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-primitives/client',
]

const INLINE_SAFE = /^@deepseek-ai\/dsh-(host-apiproxy|file-reference|session|llm|tools|brand)(\/|$)/
const VENDORED_LIBRARY = /^@deepseek-ai\/(cosmokit|schemastery)(\/|$)/
const GENERATED_REMOTE = /^@deepseek-ai\/dsh-[a-z0-9]+(?:-[a-z0-9]+)*\/remote$/

/**
 * Vite-style `?raw` text imports for the client bundle (tsdown/rolldown has
 * no built-in support; see src/client/style/index.ts). `<file>.css?raw` resolves
 * to the real file and imports as its text content as the default export.
 */
function rawTextImports() {
  return {
    name: 'dsh-raw-text-imports',
    resolveId(source, importer) {
      if (!source.endsWith('?raw')) return null
      const target = source.slice(0, -'?raw'.length)
      if (!importer) return null
      const resolved = path.resolve(path.dirname(importer), target)
      return resolved + '?raw'
    },
    load(id) {
      if (!id.endsWith('?raw')) return null
      const target = id.slice(0, -'?raw'.length)
      let content = readFileSync(target, 'utf8')
      if (target.endsWith('.css')) {
        content = content
          .replace(/\/\*[\s\S]*?\*\//gu, '')
          .replace(/[ \t]*\r?\n[ \t]*/gu, ' ')
          .replace(/\s{2,}/gu, ' ')
          .replace(/\s*([{;}])\s*/gu, '$1')
          .trim()
      }
      return `export default ${JSON.stringify(content)};`
    },
  }
}

/** Use DSH's versioned chunk transport for package-local dynamic imports. */
function clientChunkImports(): TsdownPlugin {
  return {
    name: 'dsh-client-chunk-imports',
    renderChunk(code, chunk) {
      const transformed = new Rolldown.RolldownMagicString(code)
      const imports = chunk.dynamicImports.map(file => file.replace(/^\.\//u, '')).filter(file => CLIENT_CHUNK.test(file))
      const asyncImports = new Set(imports)
      const call = /Promise\.resolve\(\)\.then\(\(\)\s*=>\s*require\((['"])\.\/(client\.[\w.-]+\.js)\1\)\)|\brequire\((['"])\.\/(client(?:\.[\w.-]+)?\.js)\3\)/gu
      for (const match of code.matchAll(call)) {
        const [, , asyncFile, , file] = match
        if (asyncFile) {
          if (!imports.includes(asyncFile)) continue
          asyncImports.delete(asyncFile)
          transformed.overwrite(match.index, match.index + match[0].length, `require.async(${JSON.stringify(`./${asyncFile}`)})`)
        } else {
          const id = file === CLIENT_ENTRY ? PACKAGE_ID : `${PACKAGE_ID}/${file}`
          transformed.overwrite(match.index, match.index + match[0].length, `require(${JSON.stringify(id)})`)
        }
      }
      if (asyncImports.size > 0) throw new Error(`Cannot find the generated imports for ${[...asyncImports].join(', ')}`)
      return transformed.hasChanged() ? transformed : null
    },
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const entry = bundle[CLIENT_ENTRY]
        if (entry?.type !== 'chunk') throw new Error(`Missing ${CLIENT_ENTRY}`)
        const chunks = Object.values(bundle).filter(file => file.type === 'chunk')
        const shared = chunks.filter(chunk => !chunk.isEntry && !chunk.isDynamicEntry)
        const deferred = new Set(chunks.filter(chunk => chunk.isDynamicEntry).map(chunk => chunk.fileName))
        for (const chunk of chunks) {
          const callers = chunks.filter(caller => caller.dynamicImports.includes(chunk.fileName))
          for (const dependency of chunk.imports.filter(file => deferred.has(file))) {
            if (!chunk.isDynamicEntry || callers.length === 0 || callers.some(caller => caller.fileName !== dependency)) {
              throw new Error(`${chunk.fileName} requires deferred chunk ${dependency} before it has loaded`)
            }
          }
        }
        if (shared.length === 0) return

        // Place each shared chunk into the narrowest host chunk that is guaranteed to load
        // before every consumer: either a single parent dynamic chunk (e.g. voice-settings-page
        // for chunks shared only with its child studio-page) or the entry script.
        const dynamicByName = new Map(chunks.filter(c => c.isDynamicEntry).map(c => [c.fileName, c]))
        const importersOf = (fileName: string) => chunks.filter(c => c.imports.includes(fileName))
        const dynamicAncestors = (fileName: string): Set<string> => {
          const parents = new Set<string>()
          const stack = [fileName]
          const seen = new Set<string>(stack)
          while (stack.length > 0) {
            const cur = stack.pop()!
            for (const c of chunks) {
              if (c.dynamicImports.includes(cur) || c.imports.includes(cur)) {
                if (c.isEntry) { parents.add(entry.fileName); continue }
                if (c.isDynamicEntry) parents.add(c.fileName)
                if (!seen.has(c.fileName)) { seen.add(c.fileName); stack.push(c.fileName) }
              }
            }
          }
          return parents
        }
        const hostAssignments = new Map<typeof entry, typeof shared>()
        const assignTo = (host: typeof entry, chunk: typeof entry) => {
          const list = hostAssignments.get(host) ?? []
          list.push(chunk)
          hostAssignments.set(host, list)
        }
        for (const chunk of shared) {
          const direct = importersOf(chunk.fileName)
          let target: typeof entry = entry
          if (!direct.some(c => c.isEntry)) {
            // Find dynamic chunks that dominate every direct importer (either the importer itself or its sole dynamic caller).
            const roots = new Set<string>()
            let entryNeeded = false
            for (const imp of direct) {
              if (imp.isDynamicEntry) {
                const callers = chunks.filter(c => c.dynamicImports.includes(imp.fileName))
                if (callers.length === 1 && callers[0]!.isDynamicEntry) {
                  roots.add(callers[0]!.fileName)
                } else {
                  roots.add(imp.fileName)
                }
              } else {
                const anc = dynamicAncestors(imp.fileName)
                if (anc.has(entry.fileName)) entryNeeded = true
                else for (const a of anc) roots.add(a)
              }
            }
            if (!entryNeeded && roots.size === 1) {
              const onlyRoot = dynamicByName.get([...roots][0]!)
              if (onlyRoot) target = onlyRoot
            }
          }
          assignTo(target, chunk)
        }

        const mergeIntoHost = (host: typeof entry, prepend: typeof shared) => {
          const startup: string[] = []
          const combinedMap = new SourceMapGenerator({ file: host.fileName })
          let lineOffset = 0
          for (const chunk of [...prepend, host]) {
            const code = chunk.code.replace(SOURCE_MAP_TRAILER, '')
            if (chunk.map) {
              const map = new SourceMapConsumer(JSON.parse(chunk.map.toString()))
              map.eachMapping(mapping => {
                const generated = { line: mapping.generatedLine + lineOffset, column: mapping.generatedColumn }
                if (mapping.source === null || mapping.originalLine === null || mapping.originalColumn === null) {
                  combinedMap.addMapping({ generated })
                } else {
                  combinedMap.addMapping({ generated, source: mapping.source, name: mapping.name,
                    original: { line: mapping.originalLine, column: mapping.originalColumn } })
                }
              })
              for (const source of map.sources) combinedMap.setSourceContent(source, map.sourceContentFor(source, true))
            }
            startup.push(code)
            lineOffset += code.split('\n').length
          }
          const map = bundle[`${host.fileName}.map`]
          host.code = startup.join('\n') + '\n'
          if (map?.type === 'asset') {
            map.source = combinedMap.toString()
            host.code += `//# sourceMappingURL=${map.fileName}\n`
          }
          const removed = new Set(prepend.map(c => c.fileName))
          host.imports = host.imports.filter(file => !removed.has(file))
          for (const chunk of prepend) {
            delete bundle[chunk.fileName]
            delete bundle[`${chunk.fileName}.map`]
          }
        }

        for (const [host, list] of hostAssignments) mergeIntoHost(host, list)
      },
    },
  }
}

export function createClientConfig() {
  return defineConfig({
    name: `${PACKAGE_ID}/client`,
    entry: { client: 'src/client/index.tsx' },
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    dts: false,
    inputOptions: { preserveEntrySignatures: 'allow-extension' },
    sourcemap: true,
    minify: true,
    clean: false,
    deps: {
      neverBundle: [...CLIENT_EXTERNALS],
      alwaysBundle: (id: string) => (CLIENT_EXTERNALS.includes(id) ? undefined : true),
    },
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
      'import.meta.env.MODE': JSON.stringify('production'),
      'import.meta.env': JSON.stringify({ MODE: 'production' }),
    },
    plugins: [rawTextImports(), {
      name: 'dsh-client-bundle-purity',
      resolveId(source: string) {
        if (!source.startsWith('@deepseek-ai/')) return null
        if (CLIENT_EXTERNALS.includes(source)) return null
        if (VENDORED_LIBRARY.test(source)) return null
        if (INLINE_SAFE.test(source) || GENERATED_REMOTE.test(source)) return null
        throw new Error(
          `client bundle purity: "${source}" is not an allowed DSH client external or inline-safe package`,
        )
      },
    }, clientChunkImports(), ...(process.env.DSH_BUNDLE_ANALYZE === '1' ? [bundleVisualizer('client')] : [])],
    outputOptions: {
      comments: { legal: true },
      exports: 'named',
      entryFileNames: CLIENT_ENTRY,
      chunkFileNames: 'client.[name].js',
      banner: clientRegistrationBanner,
      footer: 'return module.exports; } });',
      intro: 'var module = { exports: {} }; var exports = module.exports;',
    },
  })
}

export default defineConfig([{
  name: PACKAGE_ID,
  entry: {
    index: 'src/index.ts',
    'client-api': 'src/client-api.ts',
    'host-api': 'src/host-api.ts',
    'studio-worker': 'src/host/studio-worker.ts',
    'speech-host': 'src/speech-host.ts',
    'speech-agent': 'src/speech-agent.ts',
    'studio-agent': 'src/studio-agent.ts',
    qqbot: 'src/qqbot.ts',
    passport: 'src/passport.ts',
    'qqbot-agent': 'src/qqbot-agent.ts',
    'pcm-stream': 'src/pcm-stream.ts',
    shared: 'src/shared.ts',
  },
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  deps: { neverBundle: ['@deepseek-ai/cordis-plugin-loader', '@deepseek-ai/dsh-agent-preset', '@deepseek-ai/dsh-scope', '@deepseek-ai/dsh-tools', '@deepseek-ai/dsh-tools/pipeline', '@deepseek-ai/dsh-llm', 'silk-wasm'] },
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  minify: true,
  plugins: process.env.DSH_BUNDLE_ANALYZE === '1' ? [bundleVisualizer('host')] : [],
  outputOptions: { keepNames: true, comments: { legal: true } },
  clean: true,
}, createClientConfig()])
