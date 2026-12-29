import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import semver from 'semver'
import ts from 'typescript'

const KEBAB_FILE_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/u
const TEST_FILE_RE = /^[a-z0-9-]+\.test\.mjs$/u
const EXACT_SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u
const IMPLICIT_CLIENT_PLATFORM_MODULES = new Set([
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  'zod',
  '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-dockkit',
])
const SECRET_PATTERNS = [
  /\b(?:sk|tp)-[A-Za-z0-9_-]{24,}\b/gu,
  /\bark-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/gu,
]
const VENDORED_SEGMENTS = ['src/client/conversation/voiceorbs/']

function walkFiles(dir, root, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkFiles(full, root, out)
    else out.push({ full, rel: path.relative(root, full).split(path.sep).join('/') })
  }
  return out
}

function isVendored(rel) {
  return VENDORED_SEGMENTS.some(prefix => rel.startsWith(prefix))
}

export function checkFileNaming(root) {
  const errors = []
  for (const { rel } of walkFiles(path.join(root, 'src'), root)) {
    const base = path.posix.basename(rel)
    if (!KEBAB_FILE_RE.test(base)) {
      errors.push(`${rel}: filename must use kebab-case`)
    }
  }
  const testDir = path.join(root, 'test')
  if (existsSync(testDir)) {
    for (const entry of readdirSync(testDir, { withFileTypes: true })) {
      if (entry.isFile() && !TEST_FILE_RE.test(entry.name)) {
        errors.push(`test/${entry.name}: test file must match <kebab-case>.test.mjs`)
      }
    }
  }
  return errors
}

// Only sibling statements count. A loop header, a type member or a semicolon in
// a string/comment cannot separate two statements in the same statement list.
function packedStatementLines(sf, node) {
  const list = ts.isClassLike(node) ? node.members : node.statements
  if (!list || list.length < 2) return []
  const lines = []
  let previous
  for (const item of list) {
    if (ts.isEmptyStatement(item) || ts.isSemicolonClassElement(item)) continue
    const startLine = sf.getLineAndCharacterOfPosition(item.getStart(sf)).line
    if (previous !== undefined && previous === startLine) lines.push(startLine + 1)
    previous = sf.getLineAndCharacterOfPosition(item.getEnd() - 1).line
  }
  return lines
}

function packedBaseline(root) {
  const file = path.join(root, 'tools/scripts/packed-lines-baseline.json')
  if (!existsSync(file)) return new Map()
  return new Map(Object.entries(JSON.parse(readFileSync(file, 'utf8'))))
}

export function checkTypeScriptStyle(root) {
  const errors = []
  const baseline = packedBaseline(root)
  const tsFiles = [
    ...walkFiles(path.join(root, 'src'), root),
    ...walkFiles(path.join(root, 'test'), root),
    ...walkFiles(path.join(root, 'tools/preview'), root),
    ...walkFiles(path.join(root, 'tools/start'), root),
    ...walkFiles(path.join(root, 'tools/scripts'), root),
    ...readdirSync(root, { withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => ({ full: path.join(root, entry.name), rel: entry.name })),
  ]
    .filter(({ rel }) => /\.(?:ts|tsx)$/u.test(rel))

  for (const { full, rel } of tsFiles) {
    const text = readFileSync(full, 'utf8')
    const source = rel.startsWith('src/') && !isVendored(rel)
    if (source && text.includes('\t')) {
      errors.push(`${rel}: use two-space indentation instead of tabs`)
    }
    const lines = text.split(/\r?\n/u)
    const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true)
    const packed = []
    const reportedSemicolons = new Set()
    const endsWithEmptyBody = node => {
      if (ts.isWhileStatement(node) || ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node) || ts.isWithStatement(node)) {
        return ts.isEmptyStatement(node.statement)
      }
      if (ts.isIfStatement(node)) {
        return node.elseStatement ? ts.isEmptyStatement(node.elseStatement) : ts.isEmptyStatement(node.thenStatement)
      }
      return false
    }
    const visit = node => {
      packed.push(...packedStatementLines(sf, node))
      if (source && ts.isStatement(node) && !ts.isBlock(node) && !ts.isEmptyStatement(node) && !endsWithEmptyBody(node)) {
        const end = node.getEnd()
        if (text[end - 1] === ';' && !reportedSemicolons.has(end - 1)) {
          const { line, character } = sf.getLineAndCharacterOfPosition(end - 1)
          const after = (lines[line] ?? '').slice(character + 1).replace(/\/\*[\s\S]*?\*\//gu, '').trim()
          if (after === '' || after.startsWith('//')) {
            reportedSemicolons.add(end - 1)
            errors.push(`${rel}:${line + 1}: omit trailing semicolon`)
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)

    const allowance = baseline.get(rel) ?? 0
    if (baseline.has(rel) && (!Number.isSafeInteger(allowance) || allowance < 1)) {
      errors.push(`${rel}: invalid allowance in packed-lines-baseline.json`)
    }
    baseline.delete(rel)
    if (packed.length > allowance) {
      errors.push(`${rel}:${packed[allowance]}: use one statement per line (${packed.length} packed pairs, allowed ${allowance})`)
    } else if (packed.length < allowance) {
      errors.push(`${rel}: reduce or remove the allowance in packed-lines-baseline.json (now ${packed.length})`)
    }

    // Cordis plugin entrypoints in src/*.ts or src/client/index.tsx must declare inject/name.
    const isTopLevelEntry = /^src\/[^/]+\.ts$/u.test(rel) || rel === 'src/client/index.tsx'
    if (isTopLevelEntry) {
      let exportsApply = false
      let exportsName = false
      let exportsInject = false
      for (const stmt of sf.statements) {
        const isExported = Boolean(stmt.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword))
        if (!isExported) continue
        if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === 'apply') exportsApply = true
        if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            if (!ts.isIdentifier(decl.name)) continue
            if (decl.name.text === 'apply') exportsApply = true
            if (decl.name.text === 'name') exportsName = true
            if (decl.name.text === 'inject') exportsInject = true
          }
        }
      }
      if (exportsApply) {
        const usesContextInject = /\bctx\.inject\s*\(/u.test(text)
        if (!exportsInject && !usesContextInject) {
          errors.push(`${rel}: Cordis plugin exporting apply must declare inject or call ctx.inject(...)`)
        }
        if (rel !== 'src/client/index.tsx' && !exportsName) {
          errors.push(`${rel}: Cordis host plugin exporting apply must export name`)
        }
      }
    }
  }
  for (const rel of baseline.keys()) errors.push(`${rel}: remove missing file from packed-lines-baseline.json`)
  return errors
}

export function checkTestConventions(root) {
  const errors = []
  const testDir = path.join(root, 'test')
  if (!existsSync(testDir)) return errors
  for (const entry of readdirSync(testDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.test.mjs')) continue
    const rel = `test/${entry.name}`
    const text = readFileSync(path.join(testDir, entry.name), 'utf8')
    if (text.includes('\t')) {
      errors.push(`${rel}: use two-space indentation instead of tabs`)
    }
    if (!/from\s+['"]node:test['"]/u.test(text)) {
      errors.push(`${rel}: tests must use node:test`)
    }
    if (!/from\s+['"]node:assert\/strict['"]/u.test(text)) {
      errors.push(`${rel}: tests must use node:assert/strict`)
    }
    const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
    let readsRawSrc = false
    const visit = node => {
      if (readsRawSrc) return
      if (ts.isCallExpression(node)) {
        const callee = ts.isIdentifier(node.expression)
          ? node.expression.text
          : ts.isPropertyAccessExpression(node.expression)
            ? node.expression.name.text
            : ''
        if (callee === 'readFile' || callee === 'readFileSync') {
          const argText = node.arguments[0]?.getText(sf) ?? ''
          const touchesTemp = /\b(?:tmp|temp|sandbox|fixture|workDir|dir)\b/iu.test(argText)
          const touchesSrc = /['"`](?:[^'"`]*[/\\])?src[/\\]/u.test(argText) || /,\s*['"`]src['"`]\s*,/u.test(argText)
          if (touchesSrc && !touchesTemp) readsRawSrc = true
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
    if (readsRawSrc) {
      errors.push(`${rel}: do not read raw src/ text in tests; exercise exported APIs or loadClientModule instead`)
    }
  }
  return errors
}

function collectJsonKeyPaths(value, prefix = '', out = new Set()) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) {
      const next = prefix ? `${prefix}.${key}` : key
      if (child && typeof child === 'object' && !Array.isArray(child)) {
        collectJsonKeyPaths(child, next, out)
      } else {
        out.add(next)
      }
    }
  }
  return out
}

export function checkLocaleParity(root) {
  const errors = []
  const localeFiles = walkFiles(path.join(root, 'locale'), root)
    .filter(({ rel }) => rel.endsWith('.json'))
  const dirs = new Set(localeFiles.map(({ rel }) => path.posix.dirname(rel)))

  for (const dir of [...dirs].sort()) {
    const zhRel = `${dir}/zh.json`
    const enRel = `${dir}/en.json`
    const zhPath = path.join(root, zhRel)
    const enPath = path.join(root, enRel)
    if (!existsSync(zhPath) || !existsSync(enPath)) {
      errors.push(`${dir}: must contain both zh.json and en.json`)
      continue
    }
    const zh = JSON.parse(readFileSync(zhPath, 'utf8'))
    const en = JSON.parse(readFileSync(enPath, 'utf8'))
    const zhKeys = collectJsonKeyPaths(zh)
    const enKeys = collectJsonKeyPaths(en)
    for (const key of zhKeys) {
      if (!enKeys.has(key)) errors.push(`${enRel}: missing locale key "${key}" present in ${zhRel}`)
    }
    for (const key of enKeys) {
      if (!zhKeys.has(key)) errors.push(`${zhRel}: missing locale key "${key}" present in ${enRel}`)
    }
  }

  for (const lang of ['zh', 'en']) {
    const rel = `locale/${lang}.json`
    const full = path.join(root, rel)
    if (!existsSync(full)) continue
    const data = JSON.parse(readFileSync(full, 'utf8'))
    if (data?.meta?.detail !== 'intro.md') {
      errors.push(`${rel}: meta.detail must be "intro.md"`)
    }
  }
  return errors
}

function matchesPackageFiles(files, target) {
  const normalized = target.replace(/^\.\//u, '')
  let included = false
  for (const raw of files) {
    const negated = raw.startsWith('!')
    const pattern = (negated ? raw.slice(1) : raw).replace(/^\.\//u, '').replace(/\/+$/u, '')
    const hit = normalized === pattern
      || normalized.startsWith(`${pattern}/`)
      || (pattern.includes('*') && path.posix.matchesGlob(normalized, pattern))
    if (hit) included = !negated
  }
  return included
}

const REQUIRED_RELEASE_SECTIONS = [
  { label: '## 📋 版本说明与 DSH 限制', pattern: /^##\s+(?:[^\n]*?)版本说明与\s*DSH\s*限制/mu },
  { label: '## ✨ 更新内容', pattern: /^##\s+(?:[^\n]*?)(?:更新内容|累计更新)/mu },
  { label: '## ✅ 发布验证', pattern: /^##\s+(?:[^\n]*?)发布验证/mu },
  { label: '## 📦 安装', pattern: /^##\s+(?:[^\n]*?)安装/mu },
]

function checkReleaseDraft(root, pkg) {
  if (!semver.valid(pkg.version)) return []
  const rel = 'output/release-' + pkg.version + '.md'
  const draft = path.join(root, rel)
  if (!existsSync(draft)) return []

  const text = readFileSync(draft, 'utf8')
  const errors = []

  for (const section of REQUIRED_RELEASE_SECTIONS) {
    if (!section.pattern.test(text)) {
      errors.push(`${rel}: missing required release section (${section.label})`)
    }
  }

  const packageName = typeof pkg.name === 'string' && pkg.name.trim() ? pkg.name.trim() : 'dsh-xiaomi-tts'
  const versionedSpec = `${packageName}@${pkg.version}`
  if (!text.includes(versionedSpec)) {
    errors.push(`${rel}: include exact versioned package specifier ${versionedSpec}`)
  }

  const current = 'v' + pkg.version
  const compareError = rel + ': include a compare link from a previous release tag to ' + current
  const repository = URL.parse(String(pkg.repository?.url ?? '').replace(/^git\+/u, ''))
  let hasValidCompare = false
  if (repository) {
    const prefix = repository.pathname.replace(/(?:\.git)?\/?$/u, '') + '/compare/'
    for (const match of text.matchAll(/https?:\/\/[^\s<>()\]]+/gu)) {
      const url = URL.parse(match[0])
      if (!url || url.origin !== repository.origin || !url.pathname.startsWith(prefix)) continue
      const refs = url.pathname.slice(prefix.length).replaceAll(/%2b/giu, '+').split('...')
      if (refs.length !== 2) continue
      const [previous, next] = refs
      if (next === current && previous.startsWith('v') && semver.valid(previous) && semver.lt(previous, current)) {
        hasValidCompare = true
        break
      }
    }
  }
  if (!hasValidCompare) errors.push(compareError)
  return errors
}

export function checkPackageContracts(root) {
  const errors = []
  const pkgPath = path.join(root, 'package.json')
  if (!existsSync(pkgPath)) return ['package.json: missing']
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))

  const dshDevDeps = Object.entries(pkg.devDependencies ?? {})
    .filter(([name]) => name.startsWith('@deepseek-ai/dsh-'))
  const pinnedVersions = new Set()
  for (const [name, version] of dshDevDeps) {
    if (typeof version !== 'string' || !EXACT_SEMVER_RE.test(version)) {
      errors.push(`package.json: devDependency ${name} must be pinned to an exact version (got ${JSON.stringify(version)})`)
    } else {
      pinnedVersions.add(version)
    }
  }
  if (pinnedVersions.size > 1) {
    errors.push(`package.json: all @deepseek-ai/dsh-* devDependencies must share one version (found ${[...pinnedVersions].join(', ')})`)
  }

  const dshEngine = pkg.engines?.dsh
  if (typeof dshEngine !== 'string' || dshEngine.trim() === '' || semver.validRange(dshEngine) === null) {
    errors.push(`package.json: engines.dsh must be a valid SemVer range (got ${JSON.stringify(dshEngine)})`)
  } else if (pinnedVersions.size === 1) {
    const [pinnedDsh] = pinnedVersions
    if (!semver.satisfies(pinnedDsh, dshEngine, { includePrerelease: true })) {
      errors.push(`package.json: engines.dsh (${dshEngine}) does not satisfy pinned DSH devDependency (${pinnedDsh})`)
    }
  }
  for (const [name, range] of Object.entries(pkg.peerDependencies ?? {})) {
    if (name.startsWith('@deepseek-ai/dsh-')) {
      if (range !== dshEngine) {
        errors.push(`package.json: peerDependency ${name} (${range}) must match engines.dsh (${dshEngine})`)
      }
    } else if (name.startsWith('@deepseek-ai/')) {
      const pinnedPeer = pkg.devDependencies?.[name]
      if (typeof pinnedPeer === 'string' && EXACT_SEMVER_RE.test(pinnedPeer) && !semver.satisfies(pinnedPeer, range)) {
        errors.push(`package.json: peerDependency ${name} (${range}) does not satisfy pinned devDependency (${pinnedPeer})`)
      }
    }
    if (pkg.peerDependenciesMeta?.[name]?.optional !== true) {
      errors.push(`package.json: peerDependency ${name} must be marked optional in peerDependenciesMeta`)
    }
  }
  for (const specifier of Array.isArray(pkg.dsh?.client?.external) ? pkg.dsh.client.external : []) {
    const bare = typeof specifier === 'string' && specifier.endsWith('/client') ? specifier.slice(0, -'/client'.length) : specifier
    if (IMPLICIT_CLIENT_PLATFORM_MODULES.has(bare)) {
      errors.push(`package.json: dsh.client.external must not repeat implicit platform module ${specifier}`)
    }
  }

  const files = Array.isArray(pkg.files) ? pkg.files : []
  if (files.some(entry => !entry.startsWith('!') && /^\.?\/?\.agents(?:\/|$)/u.test(entry))) {
    errors.push('package.json: files must not include .agents/')
  }
  if (!matchesPackageFiles(files, 'intro.md')) {
    errors.push('package.json: files must include intro.md')
  }
  const introPath = path.join(root, 'intro.md')
  if (existsSync(introPath)) {
    const intro = readFileSync(introPath, 'utf8')
    for (const match of intro.matchAll(/!?\[[^\]]*\]\(([^)]+)\)|(?:src|href)="([^"]+)"/gu)) {
      const rawTarget = (match[1] ?? match[2] ?? '').trim()
      const target = match[1] ? rawTarget.split(/\s+/u, 1)[0] : rawTarget
      if (!target || /^(?:[a-z]+:|#)/iu.test(target)) continue
      const stripped = target.split(/[?#]/u, 1)[0]
      let clean = stripped
      try { clean = decodeURIComponent(stripped) } catch { /* Keep raw path if percent-encoding is malformed. */ }
      if (!existsSync(path.join(root, clean))) {
        errors.push(`intro.md: missing referenced local asset ${clean}`)
      } else if (!matchesPackageFiles(files, clean)) {
        errors.push(`package.json: files must include asset referenced by intro.md (${clean})`)
      }
    }
  }

  const verifyPath = path.join(root, 'tools/scripts/dsh-profile-verify.mjs')
  if (existsSync(verifyPath)) {
    const verifySource = readFileSync(verifyPath, 'utf8')
    if (!verifySource.includes('package.json')) {
      errors.push('tools/scripts/dsh-profile-verify.mjs: expected version must be read from package.json rather than hardcoded')
    }
  }

  return [...errors, ...checkReleaseDraft(root, pkg)]
}

export function checkNoCommittedSecrets(root) {
  const errors = []
  const targets = [
    ...walkFiles(path.join(root, 'src'), root),
    ...walkFiles(path.join(root, 'locale'), root),
    ...walkFiles(path.join(root, 'tools/scripts'), root),
  ]
  for (const single of ['cordis.patch.yml', 'package.json']) {
    const full = path.join(root, single)
    if (existsSync(full)) targets.push({ full, rel: single })
  }
  for (const { full, rel } of targets) {
    const text = readFileSync(full, 'utf8')
    for (const pattern of SECRET_PATTERNS) {
      pattern.lastIndex = 0
      if (pattern.test(text)) {
        errors.push(`${rel}: looks like a committed API key or private key`)
        break
      }
    }
  }
  return errors
}

export function lintRepo(root) {
  return [
    ...checkFileNaming(root),
    ...checkTypeScriptStyle(root),
    ...checkTestConventions(root),
    ...checkLocaleParity(root),
    ...checkPackageContracts(root),
    ...checkNoCommittedSecrets(root),
  ]
}

const isMain = (() => {
  if (!process.argv[1]) return false
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href
  }
})()
if (isMain) {
  const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)))
  const errors = lintRepo(root)
  if (errors.length > 0) {
    for (const error of errors) console.error(`[lint] ${error}`)
    process.exitCode = 1
  } else {
    console.log('[lint] All repository checks passed.')
  }
}
