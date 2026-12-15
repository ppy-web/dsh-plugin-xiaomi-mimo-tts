const { readFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const defaults = require('./default-persona.json')

const labels = {
  name: '角色名', selfReference: '自称', userAddress: '对用户的称呼', relationship: '关系与背景',
  personality: '性格', replyStyle: '回复风格', likes: '喜好', boundaries: '避雷与禁忌',
}

module.exports = function buildWhalePersona(root, options = {}) {
  const persona = options.persona && Object.keys(labels).some(key => options.persona[key]?.trim()) ? options.persona : defaults
  const directory = resolve(root, 'skills', 'qqbot-whale-girl')
  const core = readFileSync(join(directory, 'SKILL.md'), 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
  const fields = Object.entries(labels)
    .filter(([key]) => persona[key]?.trim())
    .map(([key, label]) => `- ${label}：${JSON.stringify(persona[key])}`)
  let skill = core.replace('{{persona}}', () => fields.join('\n'))
  if (options.memoryEnabled !== false) skill += `\n\n${readFileSync(join(directory, 'memory-instructions.md'), 'utf8')}`
  if (options.memesEnabled === false || options.memesAvailable !== true) return skill
  const instructions = readFileSync(join(directory, 'meme-instructions.md'), 'utf8').trimEnd()
  // Pack names and sample captions can contain another character's identity.
  const isDefault = Object.keys(labels).every(key => persona[key] === defaults[key])
  const summary = isDefault && typeof options.memeSummary === 'string' ? options.memeSummary.trim() : ''
  return summary ? `${skill}\n\n${instructions}\n\n${summary}\n` : `${skill}\n\n${instructions}\n`
}
