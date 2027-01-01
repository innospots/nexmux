import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PROMPT_DIR = join(dirname(fileURLToPath(import.meta.url)), 'prompts')

function splitList(value) {
  return String(value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '')
}

function parseMeta(lines) {
  const meta = {}
  for (const line of lines) {
    const index = line.indexOf(':')
    if (index === -1) continue
    meta[line.slice(0, index).trim()] = line.slice(index + 1).trim()
  }
  return meta
}

/** Parse one markdown skill file with simple YAML-like front matter. */
function parseSkillFile(fileName) {
  const raw = readFileSync(join(PROMPT_DIR, fileName), 'utf8')
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw)
  if (match === null) return null
  const meta = parseMeta(match[1].split(/\r?\n/))
  const name = meta.name || fileName.replace(/\.md$/u, '')
  const variables = splitList(meta.variables)
  const template = match[2].trim()
  if (name === '' || template === '') return null
  const properties = {}
  for (const variable of variables) properties[variable] = { type: 'string', minLength: 1, description: variable }
  return {
    name,
    title: meta.title || name,
    description: meta.description || '',
    template,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      ...(variables.length > 0 ? { required: variables } : {}),
      properties
    },
    models: meta.models ? splitList(meta.models) : ['*'],
    tools: meta.tools ? splitList(meta.tools) : []
  }
}

/** Entry aggregates one markdown file per prompt skill. */
export function promptSkills(context) {
  const allowList = Array.isArray(context?.config?.enabledSkills) ? context.config.enabledSkills : null
  let files = []
  try {
    files = readdirSync(PROMPT_DIR).filter((file) => file.endsWith('.md')).sort()
  } catch {
    return []
  }
  const skills = []
  for (const file of files) {
    const skill = parseSkillFile(file)
    if (skill === null) continue
    if (allowList !== null && !allowList.includes(skill.name)) continue
    skills.push(skill)
  }
  return skills
}

export function diagnostics(context) {
  let files = []
  try {
    files = readdirSync(PROMPT_DIR).filter((file) => file.endsWith('.md')).sort()
  } catch {
    files = []
  }
  return {
    files: files.length,
    enabledSkills: Array.isArray(context?.config?.enabledSkills) ? context.config.enabledSkills : null
  }
}
