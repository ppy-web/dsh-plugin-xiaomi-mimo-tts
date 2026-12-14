import { extname } from 'node:path'
import { MEME_MOODS, type MemeMood, type MemePickRequest, type WhaleMeme } from '../types/meme-packs.js'

export const ALLOWED_MEME_EXTENSIONS: ReadonlySet<string> = new Set(['.webp', '.jpg', '.jpeg', '.png', '.gif'])

/** 与社区 dsh-meme 一致的六情绪桶及细分类映射 */
export const MEME_FINE_TAGS: Readonly<Record<MemeMood, readonly string[]>> = {
  happy: ['happy', 'like', 'meow', 'givemoney', 'color'],
  angry: ['angry', 'fool', 'baka'],
  sad: ['sad', 'sigh'],
  shy: ['shy'],
  confused: ['confused', 'surprised', 'shocked', 'see'],
  daily: ['daily', 'sleep', 'morning', 'work', 'cpu', 'reply'],
}

export const MEME_MOOD_LABELS: Readonly<Record<MemeMood, string>> = {
  happy: '开心/喜欢/得意',
  angry: '生气/嫌弃/吐槽',
  sad: '难过/无语/求饶',
  shy: '害羞/脸红/撒娇',
  confused: '困惑/惊讶/吃瓜',
  daily: '日常/睡觉/干饭/摸鱼',
}

const MOOD_KEYWORDS: Readonly<Record<MemeMood, readonly string[]>> = {
  happy: ['开心', '高兴', '兴奋', '喜欢', '卖萌', '可爱', '比心', '哈哈', '欢迎', '得意', '好耶', '点赞', '撒花', '贴贴', '抱抱', '谢谢', '感谢'],
  angry: ['生气', '愤怒', '暴躁', '笨蛋', '傻瓜', '嫌弃', '气死', '哼', '炸毛', '破防', '吐槽'],
  sad: ['难过', '哭', '委屈', '叹气', '无语', '求饶', '晕', '伤心', '崩溃', '裂开', '绝望', '呜呜'],
  shy: ['害羞', '腼腆', '脸红', '花痴', '社恐', '捂脸', '不好意思', '撒娇'],
  confused: ['困惑', '疑惑', '惊讶', '问号', '懵', '惊吓', '震惊', '啥', '离谱', '呆', '吃瓜', '围观'],
  daily: ['困', '睡觉', '早安', '早上好', '晚安', '打招呼', '你好', '上班', '下班', '摸鱼', '摆烂', '躺平', '加班', '吃饭', '干饭', '日常'],
}

const FINE_TAG_TO_MOOD = new Map<string, MemeMood>()
for (const mood of MEME_MOODS) {
  for (const fine of MEME_FINE_TAGS[mood]) FINE_TAG_TO_MOOD.set(fine, mood)
}

export function isAllowedMemeExtension(filePath: string): boolean {
  return ALLOWED_MEME_EXTENSIONS.has(extname(filePath).toLowerCase())
}

export function isMemeMood(value: string): value is MemeMood {
  return (MEME_MOODS as readonly string[]).includes(value)
}

/** 将细分类或口语关键词归入六个标准情绪桶 */
export function normalizeMemeMood(tag?: string | null, query?: string | null): MemeMood {
  const fromTag = matchMoodText(tag)
  if (fromTag) return fromTag
  const fromQuery = matchMoodText(query)
  if (fromQuery) return fromQuery
  return 'daily'
}

export function matchMoodText(raw?: string | null): MemeMood | null {
  const value = String(raw ?? '').trim().toLowerCase()
  if (!value) return null
  const direct = FINE_TAG_TO_MOOD.get(value)
  if (direct) return direct
  for (const mood of MEME_MOODS) {
    if (MOOD_KEYWORDS[mood].some(word => value.includes(word))) return mood
  }
  return null
}

function normalizeSearchText(text: string): string {
  return text.trim().toLowerCase().replace(/[\s,，。！？、;；:：()（）“”"'【】[\]_-]+/gu, ' ').trim()
}

function queryTerms(query: string): string[] {
  const clean = normalizeSearchText(query)
  if (!clean) return []
  const parts = clean.split(' ').filter(Boolean)
  const terms = new Set<string>(parts)
  for (const part of parts) {
    if (/^[\u4e00-\u9fff]{3,}$/u.test(part)) {
      for (let i = 0; i < part.length - 1; i += 1) terms.add(part.slice(i, i + 2))
    }
  }
  return [...terms]
}

function scoreMeme(meme: WhaleMeme, targetMood: MemeMood | null, rawTag: string, query: string, terms: readonly string[]): number {
  let score = 0
  if (rawTag && meme.fineTag.toLowerCase() === rawTag) score += 4
  else if (targetMood && meme.tag === targetMood) score += 3
  if (!query) return score
  const caption = normalizeSearchText(meme.caption)
  const keywords = normalizeSearchText(meme.keywords)
  const cleanQuery = normalizeSearchText(query)
  if (cleanQuery && caption.includes(cleanQuery)) score += 8
  else if (cleanQuery && keywords.includes(cleanQuery)) score += 5
  for (const term of terms) {
    if (term.length < 1) continue
    if (caption.includes(term)) score += 3
    else if (keywords.includes(term)) score += 2
  }
  return score
}

/** 精确选图时只列出命中关键词的候选，情绪用于排序。 */
export function searchMemeList(memes: readonly WhaleMeme[], request: MemePickRequest, limit: number): WhaleMeme[] {
  const query = request.query?.trim() ?? ''
  const tag = request.tag?.trim().toLowerCase() ?? ''
  const mood = matchMoodText(tag)
  const terms = queryTerms(query)
  const recent = new Set(request.excludePaths)
  return memes.flatMap(meme => {
    const relevance = scoreMeme(meme, null, '', query, terms)
    const moodScore = scoreMeme(meme, mood, tag, '', [])
    if (query ? !relevance : !moodScore) return []
    return [{ meme, score: relevance + moodScore, recent: Number(recent.has(meme.path)) }]
  }).sort((a, b) => b.score - a.score || a.recent - b.recent)
    .slice(0, limit).map(item => item.meme)
}

/** 根据情绪桶和关键词从本地图库中挑一张最贴合的表情，并尽量避开最近发过的图 */
export function pickMemeFromList(
  memes: readonly WhaleMeme[],
  request: MemePickRequest,
  random: () => number = Math.random,
): WhaleMeme | null {
  if (memes.length === 0) return null
  const excluded = new Set(request.excludePaths ?? [])
  const rawTag = String(request.tag ?? '').trim().toLowerCase()
  const query = String(request.query ?? '').trim()
  const targetMood = matchMoodText(rawTag) ?? matchMoodText(query)
  const terms = queryTerms(query)

  const selectFrom = (pool: readonly WhaleMeme[]): WhaleMeme | null => {
    if (pool.length === 0) return null
    const scored = pool.map(meme => ({ meme, score: scoreMeme(meme, targetMood, rawTag, query, terms) }))
    let best = 0
    for (const item of scored) {
      if (item.score > best) best = item.score
    }
    const candidates = best > 0
      ? scored.filter(item => item.score >= Math.max(1, best - 1)).map(item => item.meme)
      : targetMood
        ? pool.filter(meme => meme.tag === targetMood)
        : [...pool]
    const finalPool = candidates.length > 0 ? candidates : [...pool]
    const index = Math.min(finalPool.length - 1, Math.floor(random() * finalPool.length))
    return finalPool[index] ?? null
  }

  const fresh = excluded.size > 0 ? memes.filter(meme => !excluded.has(meme.path)) : memes
  if (fresh.length > 0) {
    const picked = selectFrom(fresh)
    if (picked) {
      // 如果指定情绪桶里还有未发过的图，或者已经命中关键词，就直接用这张
      if (!targetMood || picked.tag === targetMood || !memes.some(meme => meme.tag === targetMood)) return picked
    }
  }
  return selectFrom(memes)
}

function cleanSnippet(text: string, maxLength = 16): string {
  const flat = text.replace(/[\r\n\t]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  return flat.length > maxLength ? `${flat.slice(0, maxLength - 1)}…` : flat
}

/** 生成紧凑的表情包情绪概览（约 200-350 字），避免大包撑爆提示词 */
export function buildMemePromptSummary(
  memes: readonly Pick<WhaleMeme, 'tag' | 'caption'>[],
  packLabel?: string,
  options: { totalCount?: number; omitMoodCounts?: boolean } = {},
): string {
  if (memes.length === 0) return ''
  const grouped = new Map<MemeMood, string[]>()
  for (const mood of MEME_MOODS) grouped.set(mood, [])
  for (const meme of memes) {
    const bucket = grouped.get(meme.tag)
    if (!bucket || bucket.length >= 3) continue
    const snippet = cleanSnippet(meme.caption)
    if (snippet && !bucket.includes(snippet)) bucket.push(snippet)
  }
  const lines: string[] = []
  const total = options.totalCount ?? memes.length
  if (packLabel) {
    lines.push(total > 0 ? `当前可用图库：${cleanSnippet(packLabel, 60)}（共 ${total} 张）` : `当前可用图库：${cleanSnippet(packLabel, 60)}`)
  }
  for (const mood of MEME_MOODS) {
    const count = memes.filter(meme => meme.tag === mood).length
    if (count === 0) continue
    const samples = grouped.get(mood) ?? []
    const countText = options.omitMoodCounts ? '' : `，${count} 张`
    const sampleText = samples.length > 0 ? `，如：${samples.join('、')}` : ''
    lines.push(`- ${mood}（${MEME_MOOD_LABELS[mood]}${countText}${sampleText}）`)
  }
  return lines.join('\n')
}
