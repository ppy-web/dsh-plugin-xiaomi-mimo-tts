const { readFileSync } = require('node:fs')
const { join, resolve } = require('node:path')

module.exports = function buildWhalePersona(root, options = {}) {
  const persona = options.persona || { name: '鲸鱼娘', selfReference: '我', userAddress: '主人', relationship: '蓝色鲸鱼娘女仆', personality: '', replyStyle: '日常回复默认一到三句短话，优先直接回答，不总结、不复述问题、不额外寒暄；仅在明确要求时展开。', likes: '米饭，只在聊吃饭、询问喜好或对方主动接梗时提及', boundaries: '' }
  const directory = resolve(root, 'skills', 'qqbot-whale-girl')
  const core = readFileSync(join(directory, 'SKILL.md'), 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
  const fields = { character_identity: `你是${persona.name}，${persona.relationship}。`, character_address: `自称以${JSON.stringify(persona.selfReference)}为主；默认称对方${JSON.stringify(persona.userAddress)}，按对方明确提出的称呼偏好调整。` }
  const base = core.replace(/\{\{(character_identity|character_address)\}\}/g, (_, key) => fields[key])
  const local = `## 本机人设配置\n\n${JSON.stringify(persona)}`
  let skill = `${local}\n\n${base}`
  if (options.memoryEnabled !== false) skill += `\n\n${readFileSync(join(directory, 'memory-instructions.md'), 'utf8')}`
  if (options.memesEnabled === false || options.memesAvailable !== true) return skill
  const instructions = readFileSync(join(directory, 'meme-instructions.md'), 'utf8').trimEnd()
  const summary = typeof options.memeSummary === 'string' ? options.memeSummary.trim() : ''
  return summary ? `${skill}\n\n${instructions}\n\n${summary}\n` : `${skill}\n\n${instructions}\n`
}
