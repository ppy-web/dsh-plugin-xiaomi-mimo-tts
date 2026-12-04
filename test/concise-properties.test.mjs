import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { prepareConciseTtsText } = await loadClientModule('src/text/concise.ts')
const SEED = 0xfd9e1d5

test('short generated prose retains each sentence and its order within the speech budget', () => {
  const word = fc.array(fc.constantFrom('甲', '乙', 'A', '1', '𠀀'), { minLength: 1, maxLength: 7 }).map(parts => parts.join(''))
  fc.assert(fc.property(fc.array(word, { minLength: 1, maxLength: 10 }), fc.boolean(), (words, paragraphs) => {
    const sentences = words.map(word => `条目${word}结束`)
    const input = sentences.map(sentence => `${sentence}。`).join(paragraphs ? '\n\n' : '')
    const output = prepareConciseTtsText(input)
    assert.equal(output, sentences.map(sentence => `${sentence}.`).join(' '))
    assert.ok([...output].length <= 150)
  }), { seed: SEED, numRuns: 300 })
})

test('generated omitted conditions never leave their action or dependent continuation in concise speech', () => {
  const label = fc.array(fc.constantFrom('甲', '乙', 'A', '1', '𠀀'), { minLength: 1, maxLength: 8 }).map(parts => parts.join(''))
  fc.assert(fc.property(label, fc.integer({ min: 1, max: 30 }), (suffix, copies) => {
    const background = '普通说明。'.repeat(copies)
    const input = `建议清理${suffix}。但只有在 \`status === "ready"\` 时才能清理。因此可以删除${suffix}。${background}下一步核对备份。`
    const output = prepareConciseTtsText(input)
    assert.doesNotMatch(output, /清理|删除/u)
    assert.match(output, /下一步核对备份/u)
    assert.ok([...output].length <= 150)
  }), { seed: SEED + 1, numRuns: 200 })
})

test('generated summaries keep a concrete tail within the Unicode character budget', () => {
  const word = fc.array(fc.constantFrom('甲', '乙', '丙', '𠀀'), { minLength: 1, maxLength: 8 }).map(parts => parts.join(''))
  fc.assert(fc.property(word, fc.integer({ min: 20, max: 150 }), (suffix, copies) => {
    const input = `优先检查备份。\n\n${'普通背景说明。'.repeat(copies)}\n\n最后请确认${suffix}。`
    const output = prepareConciseTtsText(input)
    assert.match(output, new RegExp(`最后请确认${suffix}`, 'u'))
    assert.ok([...output].length <= 150)
  }), { seed: SEED + 2, numRuns: 200 })
})

test('a single generated sentence respects the 150-code-point boundary for mixed UTF-16 lengths', () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 180 }), fc.integer({ min: 0, max: 180 }), (basic, supplementary) => {
    fc.pre(basic + supplementary > 0)
    const sentence = '甲'.repeat(basic) + '𠀀'.repeat(supplementary)
    const output = prepareConciseTtsText(`${sentence}。`)
    assert.equal(output, basic + supplementary + 1 <= 150 ? `${sentence}.` : '')
  }), { seed: SEED + 3, numRuns: 300 })
})

test('generated adjacent restrictions stay attached in order across paragraph boundaries', () => {
  const restriction = fc.constantFrom('但请先检查备份', '不过请先核对权限', '不可删除原始记录', '切勿跳过确认')
  fc.assert(fc.property(fc.array(restriction, { minLength: 1, maxLength: 6 }), fc.boolean(), (restrictions, paragraphs) => {
    const sentences = ['建议先保存数据', ...restrictions, '下一步核对结果']
    const input = sentences.map(sentence => `${sentence}。`).join(paragraphs ? '\n\n' : '')
    assert.equal(prepareConciseTtsText(input), sentences.map(sentence => `${sentence}.`).join(' '))
  }), { seed: SEED + 4, numRuns: 200 })
})
