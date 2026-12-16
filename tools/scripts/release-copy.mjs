import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const PERSONA_FILE = 'skills/qqbot-whale-girl/default-persona.json'
const COPY_FIELDS = ['title', 'summary', 'diary', 'starNote']
const PERSONA_FIELDS = ['name', 'selfReference', 'userAddress', 'relationship', 'personality', 'replyStyle', 'likes', 'boundaries']
const SAMPLE_TITLES = ['鲸鲸的观察日记', '鲸鱼娘的悄悄话', '鲸鲸的碎碎念']
const USAGE = `用法：
  node tools/scripts/release-copy.mjs --from <上一发布 tag> [--to <目标提交，默认 HEAD>] [--json]
  node tools/scripts/release-copy.mjs --check <candidate.json>`

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

export function loadDefaultWhalePersona(root = ROOT) {
  const source = join(root, PERSONA_FILE)
  let persona
  try { persona = JSON.parse(readFileSync(source, 'utf8')) } catch (error) { throw new Error(`无法读取内置 QQ 鲸鱼娘人设 ${PERSONA_FILE}: ${error.message}`) }
  for (const field of PERSONA_FIELDS) {
    if (typeof persona?.[field] !== 'string' || !persona[field].trim()) throw new Error(`内置 QQ 鲸鱼娘人设缺少 ${field} 字段: ${PERSONA_FILE}`)
  }
  return persona
}

export function collectReleaseRange(root, from, to = 'HEAD') {
  if (typeof from !== 'string' || !from.trim()) throw new Error(`缺少 --from <上一发布 tag>。\n${USAGE}`)
  for (const ref of [from, to]) {
    try { git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) } catch { throw new Error(`找不到 Git 提交：${ref}`) }
  }
  const log = git(root, ['log', '--reverse', '--format=%H%x1f%s%x1f%b%x1e', `${from}..${to}`])
  const commits = log.split('\x1e').map(entry => entry.trim()).filter(Boolean).map(entry => {
    const [hash, subject, ...body] = entry.split('\x1f')
    return { hash, subject, body: body.join('\x1f').trim() }
  })
  if (commits.length === 0) throw new Error(`范围 ${from}..${to} 内没有提交`)
  const diffStat = git(root, ['diff', '--stat', `${from}..${to}`]).trim()
  return { from, to, commits, diffStat }
}

export function buildReleaseCopyPrompt({ from, to, version, commits, diffStat, persona }) {
  const commitText = commits.map(commit => `- ${commit.hash.slice(0, 12)} ${commit.subject}${commit.body ? `\n  ${commit.body.replaceAll('\n', '\n  ')}` : ''}`).join('\n')
  return `你正在为 dsh-xiaomi-tts 准备版本新功能引导（升级弹窗）文案。请严格以项目内置的 QQ 鲸鱼娘人设，用第一人称写一篇口语化的日记或碎碎念。

## 内置 QQ 鲸鱼娘人设（来自 ${PERSONA_FILE}）
${JSON.stringify(persona, null, 2)}

## 写作要求
- 只写这个变更范围内用户可感知、当前仍存在的新能力与明显体验改进；必须能追溯到下面的提交和实际 diff。
- 完整阅读范围内的全部提交与相关源码，按功能合并重复提交；排除已回退、已移除和上个版本已有的能力。不要直接照抄提交标题，不要编造未实现的能力。
- 使用鲸鱼娘第一人称，称呼用户为主人，可自然用本鲸、鲸鲸等自称和白米饭等小梗；可顺着具体新功能自然夸夸主人。
- 写 2–3 个自然短段，口语化，不要写成项目符号、编号、清单或冷冰冰的更新日志；不要用 emoji。
- 中文正文约 100–200 字；英文保持同等紧凑可读。
- title 可用「${SAMPLE_TITLES.join('」「')}」一类名字；summary 是一句引子，必须以 \${TTS_VERSION} 开头；diary 是正文，段落之间用真实换行（空行）分隔；starNote 是俏皮求 Star 的附言。
- 这是升级弹窗用的日记，不要照搬 GitHub Release 的正文模板。

## 本次变更范围：${from}..${to}
- 版本：${version}
- 提交（共 ${commits.length} 条，时间正序）：
${commitText}

- 改动统计：
\`\`\`
${diffStat}
\`\`\`

## 输出格式
只输出以下 JSON 对象，不要 Markdown 代码块或额外解释。diary 里的段落用 JSON 的 \\n\\n 表示真实空行。
{
  "zh": { "title": "…", "summary": "\${TTS_VERSION} …", "diary": "…\\n\\n…", "starNote": "…" },
  "en": { "title": "…", "summary": "\${TTS_VERSION} …", "diary": "…\\n\\n…", "starNote": "…" }
}`
}

export function validateReleaseCopy(value) {
  const errors = []
  const warnings = []
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { errors: ['文案必须是 { zh, en } 对象'], warnings }
  }
  for (const locale of ['zh', 'en']) {
    const copy = value[locale]
    if (!copy || typeof copy !== 'object' || Array.isArray(copy)) { errors.push(`缺少 ${locale} 文案对象`); continue }
    for (const field of COPY_FIELDS) {
      if (typeof copy[field] !== 'string' || !copy[field].trim()) errors.push(`${locale}.${field} 必须是非空字符串`)
    }
    const summary = typeof copy.summary === 'string' ? copy.summary : ''
    if (summary && !summary.startsWith('${TTS_VERSION}')) errors.push(`${locale}.summary 必须以 \${TTS_VERSION} 开头`)
    const diary = typeof copy.diary === 'string' ? copy.diary : ''
    if (diary.includes('\\n')) errors.push(`${locale}.diary 不能包含字面量 \\n，请使用真实换行`)
    const paragraphs = diary.split(/\r?\n[ \t]*\r?\n/u).map(part => part.trim()).filter(Boolean)
    if (diary && paragraphs.length < 2) errors.push(`${locale}.diary 至少需要两个段落，段落间用空行分隔`)
    if (paragraphs.length > 3) warnings.push(`${locale}.diary 有 ${paragraphs.length} 个段落，建议 2–3 段`)
    if (diary.split(/\r?\n/u).some(line => /^\s*(?:[-*+•]|\d+[.)、])\s|^\s*#{1,6}\s/u.test(line))) errors.push(`${locale}.diary 必须写成自然段，不能使用列表或标题`)
    if (locale === 'zh' && diary) {
      const characters = [...diary.replace(/\s/gu, '')].length
      if (characters < 100 || characters > 200) warnings.push(`zh.diary 约 ${characters} 字，建议 100–200 字`)
    }
    if (/\b[0-9a-f]{7,40}\b/iu.test(diary)) warnings.push(`${locale}.diary 中出现了疑似提交哈希，弹窗正文通常不需要`)
  }
  return { errors, warnings }
}

export function parseArgs(argv) {
  const options = { from: undefined, to: 'HEAD', json: false, check: undefined, help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--') continue
    if (arg === '--from' || arg === '--to' || arg === '--check') {
      const value = argv[index + 1]
      if (!value || value.startsWith('--')) throw new Error(`${arg} 需要一个值。\n${USAGE}`)
      options[arg.slice(2)] = value
      index += 1
    } else if (arg === '--json') options.json = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else throw new Error(`未知参数：${arg}\n${USAGE}`)
  }
  return options
}

const isMain = (() => {
  if (!process.argv[1]) return false
  try { return pathToFileURL(process.argv[1]).href === import.meta.url } catch { return false }
})()

if (isMain) {
  try {
    const options = parseArgs(process.argv.slice(2))
    if (options.help) { console.log(USAGE); process.exitCode = 0 }
    else if (options.check) {
      const candidate = JSON.parse(readFileSync(resolve(options.check), 'utf8'))
      const { errors, warnings } = validateReleaseCopy(candidate)
      for (const warning of warnings) console.warn(`[release-copy] 提示：${warning}`)
      if (errors.length > 0) { for (const error of errors) console.error(`[release-copy] 错误：${error}`); process.exitCode = 1 }
      else console.log('[release-copy] 发版文案检查通过。')
    } else {
      if (!options.from) throw new Error(`缺少 --from <上一发布 tag>。\n${USAGE}`)
      const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
      const range = collectReleaseRange(ROOT, options.from, options.to)
      const persona = loadDefaultWhalePersona(ROOT)
      if (options.json) console.log(JSON.stringify({ ...range, version: manifest.version, persona }, null, 2))
      else console.log(buildReleaseCopyPrompt({ ...range, version: manifest.version, persona }))
    }
  } catch (error) {
    console.error(`[release-copy] ${error.message}`)
    process.exitCode = 1
  }
}
