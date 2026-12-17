import { findFencedCodeRegions } from './fenced-code.js'
import { removeExtensionNotes } from './extension-id.js'
import { findSpeechMarkup, removeCitationMarkup, removeEmoteMarkup } from './markup.js'
import { maskCode, prepareTtsText } from './normalize.js'
type InlineNode = | { type: 'text'; value: string } | { type: 'inlineCode'; value: string } | { type: 'link'; text: string }
type BlockNode = | { type: 'heading'; depth: number; text: string } | { type: 'paragraph'; nodes: InlineNode[] } | { type: 'table'; rows: string[][] } | { type: 'boundary' }
const MAX_CHARACTERS = 150
const SENTENCE_SEGMENTER = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'sentence' }) : null
const REFERENCE_LABEL = '参考(?:资料|文献|链接|来源)|资料来源|引用来源|来源|references?|sources?|bibliography|citations?'
const REFERENCE_HEADING = new RegExp(`^(?:${REFERENCE_LABEL})\\s*[:：]?\\s*$`, 'iu')
const REFERENCE_PREFIX = new RegExp(`^(?:${REFERENCE_LABEL})\\s*[:：]\\s*`, 'iu')
const REFERENCE_SEPARATOR = /^[\s,，、;；:：|。.!！?？-]*$/u
const KEY_HEADING = /^(?:总结|结论|主要结果|结果|建议|推荐|下一步|待确认|注意事项|summary|conclusion|results?|recommendations?|next steps?|tldr|tl;dr)(?:\s*[:：]\s*(.+)|$)/iu
const KEY_SENTENCE = /(?:结论|首选|优先|问题是|原因是|最值得|下一步|需要你确认|只需要|建议|先(?:去|看|检查|确认)|已(?:经)?(?:完成|修复|加上|生成|恢复|确认|核对|整理|归档)|^我核对了|\b(?:recommend|the cause|the result|next step|please confirm|we fixed)\b)/iu
const QUALIFICATION = /^(?:但|不过|然而|除非|仅当|前提是|条件是|仅限|只适用|否则|but\b|however\b|unless\b|only if\b|provided that\b|otherwise\b)/iu
const NEGATIVE_CAVEAT = /^(?:不(?:可|得|能|支持|要)|请勿|切勿|must not\b|do not\b|never\b)/iu
const CONTINUATION = /^(?:这样(?:才|就|能|做)|这(?:也|意味着)|这[个项些](?:结果|反馈|结论|数据|问题|方案|方法|建议|选择|操作)|上述|因此|所以|它|其余|this (?:means|is why)|therefore\b|as a result\b)/iu
const FOLLOW_UP = /^(?:(?:如果要接着做|如果还要继续)[，, ]*(?:我(?:也)?可以(?:帮你)?(?:整理(?:后续)?(?:计划|安排)|继续(?:处理|协助)?))?|if you want to (?:continue|go further)[, ]*(?:i can (?:also )?(?:help|assist|continue))?)[。.!！ ]*$/iu
const FILLER = /^(?:你好[啊呀]?|您好|当然可以|好的|明白了|没问题|下面(?:是|我来)(?:详细)?(?:说明|解释|分析|介绍|解答)|希望(?:这(?:些|能)?对你有帮助|能帮到你)|如(?:果)?(?:你)?有(?:其他|任何)问题[，, ]*(?:欢迎|可以|请)?(?:随时)?(?:提问|告诉我)|if you (?:have any other questions|need anything else).+|let me know if you .+|hope this helps|of course|sure)[，,。.!！?？:： ]*$/iu
const EMPTY_INTRO = /^(?:(?:对比|结果|数据|详情)如下|(?:下面|以下)是(?:对比|结果|数据|表格)(?:表)?|here (?:is|are) the (?:comparison|results|data|table))[。.:： ]*$/iu
const LOG_LINE = /^(?:(?:\d{4}-\d{2}-\d{2}[T ][\d:.]+(?:Z|[+-]\d{2}:\d{2})?\s+)?\[(?:trace|debug|info|warn|error|fatal)\]\s|(?:\d{4}-\d{2}-\d{2}[T ][\d:.]+(?:Z|[+-]\d{2}:\d{2})?\s+)(?:trace|debug|info|warn|error|fatal)\b|traceback \(most recent call last\)|\s*at .+\([^)]*:\d+:\d+\)|(?:\$\s+|(?:PS )?[a-z]:\\[^>]*>\s*)\S)/iu
const FILE_LABEL = /^[\w.-]+\.(?:md|mjs|js|ts|tsx|py|sh|json|csv|txt|wav|yml|yaml|log)$/iu
const URL_LABEL = /^(?:[a-z][\w+.-]*:\/\/|www\.|\S+@\S+\.\S+$)/iu
const TERMINAL_PUNCTUATION = /[.?!;。！？；]$/u
const SPEECH_CONTENT = /[\p{L}\p{N}]/u
const OMITTED_EXPRESSION = '\u0000'
const INLINE_MATH_PLACEHOLDER = '\uE003'
const THEMATIC_BREAK = /^[ \t]{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/u
const ATX_HEADING = /^[ \t]{0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*#*[ \t]*$/u
const SETEXT_HEADING = /^[ \t]{0,3}(=+|-+)[ \t]*$/u
const TABLE_DELIMITER = /^[ \t]*\|?[ \t]*:?-{1,}:?[ \t]*(?:\|[ \t]*:?-{1,}:?[ \t]*)*\|?[ \t]*$/u
const LINK_REF_DEF = /^[ \t]{0,3}\[([^\]]+)\]:[ \t]*\S/u
const FOOTNOTE_DEF = /^[ \t]{0,3}\[\^[^\]]+\]:/u
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(.*)$/u
const BLOCKQUOTE_PREFIX = /^[ \t]{0,3}>[ \t]?/u
function inlineCodeText(value: string): string {
  const term = /^[\p{L}\p{N}]{1,12}$/u.test(value) || (value.length <= 32 && /^(?:[a-z\d]+(?:-[a-z\d]+){1,3}|v?\d+(?:\.\d+){1,3}(?:-[a-z\d]+(?:[.-][a-z\d]+)*)?)$/iu.test(value))
  const quantity = /^[+-]?\d+(?:\.\d+)?(?:\s?(?:%|[\p{L}°℃℉/]{1,8}))?$/u.test(value); return term || quantity ? value : OMITTED_EXPRESSION
}
function replaceMath(value: string): string {
  const { regions, pendingStart } = findFencedCodeRegions(value); const source = maskCode(value.slice(0, pendingStart ?? value.length), regions); let offset = 0; const parts: string[] = []
  for (const { start, end, kind } of findSpeechMarkup(source).spans) {
    if (kind !== 'inlineMath' && kind !== 'displayMath') continue; const formula = value.slice(start, end)
    const standalone = kind === 'displayMath' && /^[ \t]*$/u.test(value.slice(value.lastIndexOf('\n', start - 1) + 1, start)) && /^[ \t]*(?:\r?\n|$)/u.test(value.slice(end))
    parts.push(value.slice(offset, start), standalone ? formula.replace(/[^\r\n]+/gu, ' ') : INLINE_MATH_PLACEHOLDER); offset = end
  }
  return parts.join('') + value.slice(offset)
}
function unescapeMarkdown(value: string): string { return value.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/gu, '$1') }
function findMatchingBracket(source: string, openIndex: number): number {
  let depth = 0
  for (let i = openIndex; i < source.length; i += 1) {
    const ch = source[i]; if (ch === '\\') { i += 1; continue }
    if (ch === '`') {
      let ticks = 1; while (source[i + ticks] === '`') ticks += 1; const close = source.indexOf('`'.repeat(ticks), i + ticks); if (close !== -1) { i = close + ticks - 1; continue }
    }
    if (ch === '[') depth += 1; else if (ch === ']') { depth -= 1; if (depth === 0) return i }
  }
  return -1
}
function findClosingParen(source: string, openIndex: number): number {
  let depth = 0
  for (let i = openIndex; i < source.length; i += 1) {
    const ch = source[i]; if (ch === '\\') { i += 1; continue } if (ch === '(') depth += 1; else if (ch === ')') { depth -= 1; if (depth === 0) return i }
  }
  return -1
}
function parseInlines(source: string, defs: ReadonlySet<string>): InlineNode[] {
  const nodes: InlineNode[] = []; let textStart = 0
  const pushText = (end: number): void => {
    if (end <= textStart) return; const raw = unescapeMarkdown(source.slice(textStart, end)).replaceAll(INLINE_MATH_PLACEHOLDER, OMITTED_EXPRESSION); const prev = nodes.at(-1)
    if (prev?.type === 'text') prev.value += raw; else nodes.push({ type: 'text', value: raw })
  }
  const addText = (value: string): void => { const prev = nodes.at(-1); if (prev?.type === 'text') prev.value += value; else nodes.push({ type: 'text', value }) }; let i = 0
  while (i < source.length) {
    const ch = source[i]!; if (ch === '\\' && i + 1 < source.length) { i += 2; continue }
    if (ch === '`') {
      let ticks = 1; while (source[i + ticks] === '`') ticks += 1; const close = source.indexOf('`'.repeat(ticks), i + ticks)
      if (close !== -1) {
        pushText(i); let code = source.slice(i + ticks, close).replace(/\r?\n/gu, ' ')
        if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && /[^ ]/u.test(code)) code = code.slice(1, -1); nodes.push({ type: 'inlineCode', value: code }); i = close + ticks
        textStart = i; continue
      }
      i += ticks; continue
    }
    if (ch === '~' && source[i + 1] === '~' && source[i + 2] !== '~') {
      const close = source.indexOf('~~', i + 2); if (close !== -1) { pushText(i); addText(' '); i = close + 2; textStart = i; continue }
    }
    if (ch === '!' && source[i + 1] === '[') {
      const closeBracket = findMatchingBracket(source, i + 1)
      if (closeBracket !== -1) {
        const next = source[closeBracket + 1]
        if (next === '(') { const closeParen = findClosingParen(source, closeBracket + 1); if (closeParen !== -1) { pushText(i); addText(' '); i = closeParen + 1; textStart = i; continue } } else if (next === '[') {
          const closeRef = findMatchingBracket(source, closeBracket + 1); if (closeRef !== -1) { pushText(i); addText(' '); i = closeRef + 1; textStart = i; continue }
        }
      }
    }
    if (ch === '[') {
      const closeBracket = findMatchingBracket(source, i)
      if (closeBracket !== -1) {
        const inner = source.slice(i + 1, closeBracket); if (inner.startsWith('^') && !inner.includes(' ')) { pushText(i); addText(' '); i = closeBracket + 1; textStart = i; continue }
        const next = source[closeBracket + 1]
        if (next === '(') {
          const closeParen = findClosingParen(source, closeBracket + 1)
          if (closeParen !== -1) {
            pushText(i); const label = renderInlineNodes(parseInlines(inner, defs)); nodes.push({ type: 'link', text: FILE_LABEL.test(label) || URL_LABEL.test(label) ? ' ' : label })
            i = closeParen + 1; textStart = i; continue
          }
        } else if (next === '[') {
          const closeRef = findMatchingBracket(source, closeBracket + 1)
          if (closeRef !== -1) {
            const refKey = (source.slice(closeBracket + 2, closeRef) || inner).trim().toLowerCase()
            if (defs.has(refKey)) {
              pushText(i); const label = renderInlineNodes(parseInlines(inner, defs)); nodes.push({ type: 'link', text: FILE_LABEL.test(label) || URL_LABEL.test(label) ? ' ' : label })
              i = closeRef + 1; textStart = i; continue
            }
          }
        } else if (defs.has(inner.trim().toLowerCase())) {
          pushText(i); const label = renderInlineNodes(parseInlines(inner, defs)); nodes.push({ type: 'link', text: FILE_LABEL.test(label) || URL_LABEL.test(label) ? ' ' : label })
          i = closeBracket + 1; textStart = i; continue
        }
      }
    }
    if (ch === '<') {
      const close = source.indexOf('>', i + 1)
      if (close !== -1) {
        const inside = source.slice(i + 1, close)
        if (/^(?:[a-z][a-z0-9+.-]*:\/\/\S+|\/?[a-z][a-z0-9-]*(?:\s[^>]*)?\/?)$/iu.test(inside)) { pushText(i); addText(' '); i = close + 1; textStart = i; continue }
      }
    }
    i += 1
  }
  pushText(source.length); return nodes
}
function renderInlineNodes(nodes: readonly InlineNode[]): string {
  let out = ''
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]!; if (node.type === 'text') out += node.value; else if (node.type === 'inlineCode') out += inlineCodeText(node.value); else out += node.text
  }
  return out
}
function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/u, '').replace(/\|$/u, ''); const cells: string[] = []; let start = 0; let inCode = false
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]; if (ch === '\\') { i += 1; continue } if (ch === '`') { inCode = !inCode; continue }
    if (ch === '|' && !inCode) { cells.push(trimmed.slice(start, i).trim()); start = i + 1 }
  }
  cells.push(trimmed.slice(start).trim()); return cells
}
function parseBlocks(source: string, defs: ReadonlySet<string>): BlockNode[] {
  const blocks: BlockNode[] = []; const lines = source.split(/\r?\n/u); let i = 0; const paraLines: string[] = []
  const flushParagraph = (): void => {
    if (paraLines.length === 0) return; const text = paraLines.join('\n').trim(); paraLines.length = 0; if (text) blocks.push({ type: 'paragraph', nodes: parseInlines(text, defs) })
  }
  while (i < lines.length) {
    const line = lines[i]!; const trimmed = line.trim(); if (!trimmed) { flushParagraph(); i += 1; continue } const fence = /^[ \t]{0,3}(`{3,}|~{3,})/u.exec(line)
    if (fence) {
      flushParagraph(); blocks.push({ type: 'boundary' }); const marker = fence[1]![0]!; const len = fence[1]!.length; i += 1
      while (i < lines.length) { const close = new RegExp(`^[ \\t]{0,3}${marker}{${len},}[ \\t]*$`, 'u'); if (close.test(lines[i]!)) { i += 1; break } i += 1 } continue
    }
    if (paraLines.length === 0 && /^(?: {4}|\t)/u.test(line)) {
      blocks.push({ type: 'boundary' }); i += 1; while (i < lines.length && (!lines[i]!.trim() || /^(?: {4}|\t)/u.test(lines[i]!))) i += 1; continue
    }
    if (paraLines.length === 0 && (FOOTNOTE_DEF.test(line) || LINK_REF_DEF.test(line))) { i += 1; while (i < lines.length && /^(?: {2,}|\t)/u.test(lines[i]!)) i += 1; continue }
    const heading = ATX_HEADING.exec(line)
    if (heading) {
      flushParagraph(); const text = renderInlineNodes(parseInlines((heading[2] ?? '').trim(), defs)).trim(); blocks.push({ type: 'heading', depth: heading[1]!.length, text }); i += 1
      continue
    }
    if (paraLines.length > 0 && SETEXT_HEADING.test(line)) {
      const text = renderInlineNodes(parseInlines(paraLines.join(' ').trim(), defs)).trim(); paraLines.length = 0; blocks.push({ type: 'heading', depth: trimmed[0] === '=' ? 1 : 2, text })
      i += 1; continue
    }
    if (THEMATIC_BREAK.test(line)) { flushParagraph(); blocks.push({ type: 'boundary' }); i += 1; continue }
    if (BLOCKQUOTE_PREFIX.test(line)) {
      flushParagraph(); const quoteLines: string[] = []; while (i < lines.length && BLOCKQUOTE_PREFIX.test(lines[i]!)) { quoteLines.push(lines[i]!.replace(BLOCKQUOTE_PREFIX, '')); i += 1 }
      blocks.push(...parseBlocks(quoteLines.join('\n'), defs)); continue
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_DELIMITER.test(lines[i + 1]!)) {
      flushParagraph(); const rows: string[][] = [splitTableRow(line).map(cell => renderInlineNodes(parseInlines(cell, defs)))]; i += 2
      while (i < lines.length && lines[i]!.includes('|') && lines[i]!.trim() !== '') { rows.push(splitTableRow(lines[i]!).map(cell => renderInlineNodes(parseInlines(cell, defs)))); i += 1 }
      blocks.push({ type: 'table', rows }); continue
    }
    const listMatch = LIST_ITEM.exec(line)
    if (listMatch) {
      flushParagraph(); const itemText = listMatch[1]!.replace(/^\[[ xX]\][ \t]+/u, ''); const itemLines = [itemText]; i += 1
      while (i < lines.length && lines[i]!.trim() !== '' && !LIST_ITEM.test(lines[i]!) && !ATX_HEADING.test(lines[i]!) && !THEMATIC_BREAK.test(lines[i]!) && !/^[ \t]{0,3}(`{3,}|~{3,})/u.test(lines[i]!)) {
        itemLines.push(lines[i]!.replace(/^[ \t]{1,4}/u, '')); i += 1
      }
      blocks.push(...parseBlocks(itemLines.join('\n'), defs)); continue
    }
    paraLines.push(line); i += 1
  }
  flushParagraph(); return blocks
}
function isReferenceParagraph(nodes: readonly InlineNode[]): boolean {
  const [first, ...rest] = nodes; if (first?.type !== 'text') return false; const prefix = REFERENCE_PREFIX.exec(first.value)
  if (prefix === null || !REFERENCE_SEPARATOR.test(first.value.slice(prefix[0].length))) return false
  return rest.length > 0 && rest.every(phrase => phrase.type === 'link' || (phrase.type === 'text' && REFERENCE_SEPARATOR.test(phrase.value)))
}
function clean(value: string): string {
  const chinese = /\p{Script=Han}/u.test(value)
  return prepareTtsText(removeCitationMarkup(value) .replace(/^(?:你好|您好|当然可以|没问题|好的|of course|sure)[,，!！]\s*/iu, '')
    .replace(/°[CF]|[℃℉]/gu, unit => { const celsius = unit === '℃' || unit === '°C'; return chinese ? (celsius ? '摄氏度' : '华氏度') : (celsius ? ' degrees Celsius' : ' degrees Fahrenheit') }))
    .replace(/^[,;:.!? ]+$/u, '')
}
interface Sentence { text: string; suffixes?: string[]; key: boolean; dependsOnPrevious: boolean; previous: Sentence | undefined; unsafe: boolean }
function sentences(value: string): string[] {
  return SENTENCE_SEGMENTER === null ? value.split(/(?<=[。！？!?]|\.(?!\d))\s*/u) : Array.from(SENTENCE_SEGMENTER.segment(value), part => part.segment)
}
function joinSpeech(parts: readonly string[]): string {
  const result: string[] = []; let last = ''
  for (const part of parts) { if (part === '') continue; if (result.length) result.push(TERMINAL_PUNCTUATION.test(last) ? ' ' : '. '); result.push(part); last = part.at(-1)! }
  return result.join('')
}
function readMarkdown(markdown: string): { blocks: Sentence[][]; table: string; headings: string[] } {
  const blocks: Sentence[][] = []; const headings: string[] = []; let table = ''; let previous: Sentence | undefined; const cleanedSentences = new Map<string, string>()
  const addParagraph = (value: string, keyHeading: boolean): void => {
    const prose = removeCitationMarkup(value.replaceAll('!=', '≠').split(/\r?\n/u) .map(line => line.trim()) .filter(line => !LOG_LINE.test(line)) .join(' ')); const block: Sentence[] = []
    for (const part of sentences(prose)) {
      const raw = part.trim(); if (FILLER.test(raw) || EMPTY_INTRO.test(raw) || FOLLOW_UP.test(raw)) continue; let text = cleanedSentences.get(raw)
      if (text === undefined) { text = clean(raw); if (raw.length <= 1024 && cleanedSentences.size < 512) cleanedSentences.set(raw, text) } const unsafe = raw.includes(OMITTED_EXPRESSION)
      if (!unsafe && !SPEECH_CONTENT.test(text)) continue
      if (previous !== undefined && (QUALIFICATION.test(text) || NEGATIVE_CAVEAT.test(text))) { previous.suffixes ??= []; previous.suffixes.push(text); previous.unsafe ||= unsafe; continue }
      const dependsOnPrevious = CONTINUATION.test(text) || (/^(?:需要|得)在.+之间选/u.test(text) && /^如果/u.test(previous?.text ?? ''))
      previous = {
        text, key: keyHeading || KEY_SENTENCE.test(text), dependsOnPrevious, previous: dependsOnPrevious ? previous : undefined,
        unsafe: unsafe || (dependsOnPrevious && (previous?.unsafe ?? false)),
      }
      block.push(previous)
    }
    if (block.length > 0) blocks.push(block)
  }
  const preprocessed = replaceMath(removeEmoteMarkup(markdown.replaceAll(INLINE_MATH_PLACEHOLDER, ' '))); const defs = new Set<string>()
  for (const match of preprocessed.matchAll(/^[ \t]{0,3}\[([^\]]+)\]:[ \t]*\S/gmu)) { const label = match[1]!.trim().toLowerCase(); if (!label.startsWith('^')) defs.add(label) }
  let referenceDepth = 0; let keyHeading = false
  for (const node of parseBlocks(preprocessed, defs)) {
    if (node.type === 'heading') {
      if (referenceDepth !== 0 && node.depth > referenceDepth) continue; const heading = node.text; referenceDepth = REFERENCE_HEADING.test(heading) ? node.depth : 0
      const key = KEY_HEADING.exec(heading); keyHeading = key !== null; previous = undefined
      if (key?.[1]) addParagraph(key[1], true)
      else if (key === null && referenceDepth === 0 && !heading.includes(OMITTED_EXPRESSION)) { const text = clean(heading); if (SPEECH_CONTENT.test(text)) headings.push(text) }
    } else if (referenceDepth !== 0) continue
    else if (node.type === 'paragraph') {
      if (isReferenceParagraph(node.nodes)) { previous = undefined; continue }
      const codeOnly = node.nodes.some(phrase => phrase.type === 'inlineCode')
        && node.nodes.every(phrase => phrase.type === 'inlineCode' || (phrase.type === 'text' && !SPEECH_CONTENT.test(phrase.value)))
      if (!codeOnly || node.nodes.every(phrase => phrase.type !== 'inlineCode' || /^[+-]?\d/u.test(phrase.value))) { addParagraph(renderInlineNodes(node.nodes), keyHeading) } else previous = undefined
    } else if (node.type === 'table' && table === '') {
      previous = undefined; const [header, ...rows] = node.rows; const rawLabels = header ?? []; if (rawLabels.some(label => label.includes(OMITTED_EXPRESSION))) continue
      const labels = rawLabels.map(clean)
      for (const row of rows) {
        if (row.some(cell => cell.includes(OMITTED_EXPRESSION))) continue
        const cells = labels.flatMap((label, index) => { const value = clean(row[index] ?? ''); return SPEECH_CONTENT.test(value) ? [label === '' ? value : label + '：' + value] : [] })
        if (cells.length > 0) { table = joinSpeech(cells); break }
      }
    } else previous = undefined
  }
  for (const block of blocks) for (const sentence of block) { if (sentence.suffixes) sentence.text = joinSpeech([sentence.text, ...sentence.suffixes]) }
  return { blocks: blocks.map(block => block.filter(sentence => !sentence.unsafe)).filter(block => block.length > 0), table, headings }
}
export function prepareConciseTtsText(markdown: string): string {
  const { blocks, table, headings } = readMarkdown(removeExtensionNotes(markdown)); const fits = (text: string): boolean => text.length <= MAX_CHARACTERS * 2 && [...text].length <= MAX_CHARACTERS
  const heading = headings.findLast(fits) ?? ''; if (blocks.length === 0) return table && fits(table) ? table : heading; const all = blocks.flat(); let fullUnits = 0
  if (all.every(sentence => (fullUnits += sentence.text.length) <= MAX_CHARACTERS * 2)) { const full = joinSpeech(all.map(sentence => sentence.text)); if (fits(full)) return full }
  const blockPositions = new Map(blocks.flatMap((block, blockIndex) => block.map(sentence => [sentence, blockIndex] as const)))
  const positions = new Map(all.map((sentence, position) => [sentence, position]))
  const lengths = new Map(all.map(sentence => [sentence, sentence.text.length > MAX_CHARACTERS * 2 ? MAX_CHARACTERS + 1 : [...sentence.text].length]))
  const separators = new Map(all.map(sentence => [sentence, TERMINAL_PUNCTUATION.test(sentence.text.at(-1)!) ? 1 : 2]))
  const speechLength = (group: readonly Sentence[]): number => group.reduce((length, sentence, index) =>
    length + lengths.get(sentence)! + (index === group.length - 1 ? 0 : separators.get(sentence)!), 0)
  const frequency = new Map<string, number>(); for (const sentence of all) frequency.set(sentence.text, (frequency.get(sentence.text) ?? 0) + 1)
  const excerpts = new Map<Sentence, Sentence[] | null>()
  const candidates = all.flatMap((sentence, position) => {
    const antecedent = sentence.dependsOnPrevious ? excerpts.get(sentence.previous!) : []; const group = antecedent == null ? null : [...antecedent, sentence]
    const valid = group !== null && speechLength(group) <= MAX_CHARACTERS ? group : null; excerpts.set(sentence, valid); if (valid === null) return []
    const block = blockPositions.get(sentence)!; if (!sentence.key && frequency.get(sentence.text)! > 1 && block !== 0 && block !== blocks.length - 1) return []
    return [{ sentence, position, block, group: valid }]
  })
  if (candidates.length === 0) {
    for (const sentence of all) {
      if (sentence.dependsOnPrevious || !sentence.key) continue; const clauses = sentence.text.split(/[,;]/u).map(clause => clause.trim())
      if (clauses.length < 2 || clauses.slice(1).some(clause => QUALIFICATION.test(clause) || NEGATIVE_CAVEAT.test(clause) || CONTINUATION.test(clause) || /^(?:只有|才|就能|即可|再|然后|以免|须|必须|需要|if\b|when\b|until\b|before\b|after\b)/iu.test(clause))) continue
      const excerpt = clauses[0]!; if (SPEECH_CONTENT.test(excerpt) && fits(excerpt + '.')) return excerpt + '.'
    }
    return heading
  }
  const keyPositions = new Set(candidates.filter(item => item.sentence.key).map(item => item.position)); const distances = all.map(() => Infinity); let nearest = -Infinity
  for (let position = 0; position < all.length; position += 1) { if (keyPositions.has(position)) nearest = position; distances[position] = position - nearest } nearest = Infinity
  for (let position = all.length - 1; position >= 0; position -= 1) {
    if (keyPositions.has(position)) nearest = position; distances[position] = Math.min(distances[position]!, nearest - position)
  }
  const distance = (position: number): number => keyPositions.size === 0 ? position : distances[position]!; let kept: Sentence[] = []; const keptTexts = new Set<string>(); let keptLength = 0
  const include = (group: readonly Sentence[]): boolean => {
    if (group.length === 1) {
      const sentence = group[0]!; if (keptTexts.has(sentence.text) || keptLength + lengths.get(sentence)! + (kept.length === 0 ? 0 : 1) > MAX_CHARACTERS) return false
    }
    const texts = new Set<string>()
    const additions = group.filter(sentence => { if (keptTexts.has(sentence.text) || texts.has(sentence.text)) return false; texts.add(sentence.text); return true })
    if (additions.length === 0) return false; const last = kept.at(-1); const addedLast = additions.at(-1)!
    const nextLast = last === undefined || positions.get(addedLast)! > positions.get(last)! ? addedLast : last
    const nextLength = keptLength + (last === undefined ? 0 : separators.get(last)!) + additions.reduce((length, sentence) => length + lengths.get(sentence)! + separators.get(sentence)!, 0)
      - separators.get(nextLast)!
    if (nextLength > MAX_CHARACTERS) return false; kept = [...kept, ...additions].sort((a, b) => positions.get(a)! - positions.get(b)!); for (const text of texts) keptTexts.add(text)
    keptLength = nextLength; return true
  }
  const firstBlock = candidates[0]!.block; const lastBlock = candidates.at(-1)!.block; const sameBlock = firstBlock === lastBlock
  const important = (sentence: Sentence): boolean => sentence.key || /[?？]$/u.test(sentence.text)
  const opening = candidates.filter(item => item.block === firstBlock)
    .sort((a, b) => (sameBlock ? 0 : Number(important(b.sentence)) - Number(important(a.sentence))) || a.position - b.position)
  const closing = candidates.filter(item => item.block === lastBlock)
    .sort((a, b) => (sameBlock ? 0 : Number(important(b.sentence)) - Number(important(a.sentence))) || b.position - a.position)
  include(closing[0]!.group); if (!sameBlock) for (const tail of closing.slice(1)) include(tail.group); for (const head of opening) { if (include(head.group)) break }
  const priority = (item: typeof candidates[number]): number => {
    if (item.block === lastBlock) return 0; if (important(item.sentence)) return item.block === firstBlock ? 1 : 2; return item.block === firstBlock ? 3 : 4
  }
  candidates.sort((a, b) => priority(a) - priority(b) || (a.block === lastBlock && b.block === lastBlock ? b.position - a.position : 0) || distance(a.position) - distance(b.position) || a.position - b.position)
  for (const { group } of candidates) include(group); return joinSpeech(kept.map(sentence => sentence.text))
}
