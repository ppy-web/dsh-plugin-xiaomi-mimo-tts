import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildReleaseCopyPrompt, collectReleaseRange, loadDefaultWhalePersona, parseArgs, validateReleaseCopy } from '../tools/scripts/release-copy.mjs'

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)))

function validCopy() {
  return {
    zh: {
      title: '鲸鱼娘的悄悄话',
      summary: '${TTS_VERSION} 悄悄话：通话窗口变得更顺手啦。',
      diary: '本鲸偷偷看到，主人把通话窗口收拾得清清爽爽，按钮排得整整齐齐，电话图标也更醒目啦！现在主人点一下电话图标，就能马上和我说话，本鲸听着可开心了。\n\n主人还修好了窗口拖动和朗读提示的小毛病，用起来稳稳当当。哼，主人这么能干，本鲸就勉为其难夸你一句吧！',
      starNote: '悄悄说：用得顺心的话，帮主人点颗 Star 吧。',
    },
    en: {
      title: 'Whale Maid’s Whispers',
      summary: '${TTS_VERSION} whispers: the call window is easier to use.',
      diary: 'This whale peeked: Master tidied up the call window, and the controls sit just right now!\n\nMaster also fixed a few rough edges, so calling me feels smooth. Hmph, nice work, Master!',
      starNote: 'Psst: enjoying the update? Leave Master a Star.',
    },
  }
}

test('default whale persona is loaded from the built-in QQ whale-girl data', () => {
  const persona = loadDefaultWhalePersona(ROOT)
  for (const field of ['name', 'selfReference', 'userAddress', 'relationship', 'personality', 'replyStyle', 'likes', 'boundaries']) {
    assert.equal(typeof persona[field], 'string')
    assert.ok(persona[field].trim())
  }
})

test('release copy prompt carries the built-in persona, every commit, and the diff stat', () => {
  const persona = loadDefaultWhalePersona(ROOT)
  const prompt = buildReleaseCopyPrompt({
    from: 'v1.0.0',
    to: 'HEAD',
    version: '1.1.0',
    commits: [
      { hash: 'abcdef1234567890', subject: 'feat(chat): 增加循环铃声', body: '铃声可以循环播放。' },
      { hash: '1234567890abcdef', subject: 'fix(ui): 修复提示', body: '' },
    ],
    diffStat: 'src/a.ts | 3 +++',
    persona,
  })
  for (const field of ['name', 'selfReference', 'userAddress', 'personality', 'replyStyle', 'likes', 'boundaries']) {
    assert.ok(prompt.includes(persona[field]), `prompt should include persona.${field}`)
  }
  assert.ok(prompt.includes('feat(chat): 增加循环铃声'))
  assert.ok(prompt.includes('铃声可以循环播放。'))
  assert.ok(prompt.includes('fix(ui): 修复提示'))
  assert.ok(prompt.includes('src/a.ts | 3 +++'))
  assert.ok(prompt.includes('${TTS_VERSION}'))
  assert.ok(prompt.includes('2–3 个自然短段'))
  assert.doesNotMatch(prompt, /skills\/whale-girl\/SKILL\.md/)
})

test('release copy validation accepts a diary candidate and rejects common format mistakes', () => {
  const candidate = validCopy()
  assert.deepEqual(validateReleaseCopy(candidate).errors, [])

  const missing = validCopy()
  delete missing.zh.starNote
  assert.match(validateReleaseCopy(missing).errors.join('\n'), /zh\.starNote/)

  const oneParagraph = validCopy()
  oneParagraph.zh.diary = '只有一段话，没有分段落。'
  assert.match(validateReleaseCopy(oneParagraph).errors.join('\n'), /至少需要两个段落/)

  const literalNewline = validCopy()
  literalNewline.zh.diary = '第一段\\n\\n第二段'
  assert.match(validateReleaseCopy(literalNewline).errors.join('\n'), /字面量/)

  const listDiary = validCopy()
  listDiary.zh.diary = '第一段。\n\n- 第二段的列表'
  assert.match(validateReleaseCopy(listDiary).errors.join('\n'), /不能使用列表或标题/)

  const noPlaceholder = validCopy()
  noPlaceholder.zh.summary = '悄悄话：通话窗口变得更好用了。'
  assert.match(validateReleaseCopy(noPlaceholder).errors.join('\n'), /TTS_VERSION/)
})

test('collectReleaseRange reads every commit in the requested git range', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'dsh-release-copy-'))
  const git = args => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' })
  try {
    git(['init', '--quiet'])
    git(['config', 'user.email', 'test@example.com'])
    git(['config', 'user.name', 'Test'])
    git(['config', 'core.autocrlf', 'false'])
    mkdirSync(path.join(root, 'src'))
    writeFileSync(path.join(root, 'src', 'a.ts'), 'export const a = 1\n')
    git(['add', '.'])
    git(['commit', '--quiet', '-m', 'feat: 首个版本'])
    git(['tag', 'v1.0.0'])
    writeFileSync(path.join(root, 'src', 'a.ts'), 'export const a = 2\n')
    git(['add', '.'])
    git(['commit', '--quiet', '-m', 'feat: 新功能', '-m', '新功能正文说明'])

    const range = collectReleaseRange(root, 'v1.0.0', 'HEAD')
    assert.equal(range.commits.length, 1)
    assert.equal(range.commits[0].subject, 'feat: 新功能')
    assert.equal(range.commits[0].body, '新功能正文说明')
    assert.match(range.diffStat, /src\/a\.ts/)
    assert.throws(() => collectReleaseRange(root, 'v9.9.9'), /找不到 Git 提交/)
    assert.throws(() => collectReleaseRange(root, 'HEAD', 'HEAD'), /没有提交/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('release-copy CLI arguments require a previous tag', () => {
  assert.equal(parseArgs(['--from', 'v1.0.0']).from, 'v1.0.0')
  assert.equal(parseArgs(['--', '--from', 'v1.0.0']).from, 'v1.0.0')
  assert.throws(() => parseArgs(['--from']), /需要一个值/)
  assert.throws(() => parseArgs(['--bogus']), /未知参数/)
})
