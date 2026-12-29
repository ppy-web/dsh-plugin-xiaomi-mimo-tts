import { readFileSync } from 'node:fs'
import path from 'node:path'
import { defineConfig, Rolldown } from 'tsdown'
import type { TsdownPlugin } from 'tsdown'
import { visualizer } from 'rollup-plugin-visualizer'

const PACKAGE_ID = 'dsh-xiaomi-tts'
const CLIENT_ENTRY = 'client.js'
const CLIENT_CHUNK = /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/u

// dsh-loader 1.3.5 drops the chunk key and replaces require with a sync-only alias.
// Use its saved DSH loader only while that exact wrapper is active. Never patch the shared facade.
function clientRegistrationBanner(chunk: { isEntry: boolean; fileName: string; imports: string[] }) {
  // The manifest is authoritative for cold loads. require.async hints fetch these
  // dependencies in parallel, including when two views first open together.
  const deps = chunk.imports.filter(file => CLIENT_CHUNK.test(file)).map(file => './' + file)
  const chunkField = chunk.isEntry ? '' : `chunk: ${JSON.stringify(chunk.fileName)}, deps: ${JSON.stringify(deps)},`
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
    renderChunk(code, chunk, _options, meta) {
      const transformed = new Rolldown.RolldownMagicString(code)
      const imports = chunk.dynamicImports.map(file => file.replace(/^\.\//u, '')).filter(file => CLIENT_CHUNK.test(file))
      const asyncImports = new Set(imports)
      const call = /Promise\.resolve\(\)\.then\(\(\)\s*=>\s*require\((['"])\.\/(client\.[\w.-]+\.js)\1\)\)|\brequire\((['"])\.\/(client(?:\.[\w.-]+)?\.js)\3\)/gu
      for (const match of code.matchAll(call)) {
        const [, , asyncFile, , file] = match
        if (asyncFile) {
          if (!imports.includes(asyncFile)) continue
          asyncImports.delete(asyncFile)
          const deps = new Set<string>()
          const collect = (file: string) => {
            for (const imported of meta.chunks[file]?.imports ?? []) {
              if (!CLIENT_CHUNK.test(imported) || deps.has(imported) || imported === asyncFile) continue
              deps.add(imported)
              collect(imported)
            }
          }
          collect(asyncFile)
          const hints = deps.size ? `, { deps: ${JSON.stringify([...deps].map(dep => './' + dep))} }` : ''
          transformed.overwrite(match.index, match.index + match[0].length, `require.async(${JSON.stringify(`./${asyncFile}`)}${hints})`)
        } else if (file === CLIENT_ENTRY) {
          transformed.overwrite(match.index, match.index + match[0].length, `require(${JSON.stringify(PACKAGE_ID)})`)
        }
      }
      if (asyncImports.size > 0) throw new Error(`Cannot find the generated imports for ${[...asyncImports].join(', ')}`)
      return transformed.hasChanged() ? transformed : null
    },
    generateBundle(_options, bundle) {
      const entry = bundle[CLIENT_ENTRY]
      if (entry?.type !== 'chunk') throw new Error(`Missing ${CLIENT_ENTRY}`)
      const dependencies = entry.imports.filter(file => CLIENT_CHUNK.test(file))
      if (dependencies.length) throw new Error(`Unexpected startup chunks: ${dependencies.join(', ')}`)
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
      // Keep the entry self-contained. Independent panels share only the dependencies that
      // DSH loads for their registrations. Isolate the icon library from the CJS runtime.
      codeSplitting: {
        groups: [
          { name: 'core', tags: ['$initial'] },
          { name: 'view-icons', test: /[\\/]react-icons[\\/]/u, includeDependenciesRecursively: false },
          { name: 'reading-controls', test: /[\\/]settings[\\/](?:voice-reading-select|plugin-links|controls[\\/]field-info|voice-id-history|controls[\\/]tactile-button)\.tsx?$/u, includeDependenciesRecursively: false },
        ],
      },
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
