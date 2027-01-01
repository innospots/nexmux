#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse, stringify } from 'yaml'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pluginsRoot = join(root, 'plugins')

async function walk(dir, files) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      await walk(full, files)
    } else if (entry.isFile()) {
      files.push(full)
    }
  }
}

async function digestOf(pluginDir) {
  const files = []
  await walk(pluginDir, files)
  const relativeFiles = files
    .map((file) => ({ full: file, rel: relative(pluginDir, file).split(sep).join('/') }))
    .sort((left, right) => left.rel.localeCompare(right.rel))
  const hash = createHash('sha256')
  for (const file of relativeFiles) {
    hash.update(file.rel)
    hash.update('\0')
    hash.update(await readFile(file.full))
    hash.update('\0')
  }
  return `sha256:${hash.digest('hex')}`
}

async function discoverPluginDirs(root, depth = 0, maxDepth = 3) {
  const result = []
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const directories = entries
    .filter((entry) => entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name))
  for (const directory of directories) {
    const dir = join(root, directory.name)
    let hasManifest = false
    try {
      await readFile(join(dir, 'manifest.yaml'))
      hasManifest = true
    } catch {
      hasManifest = false
    }
    if (hasManifest) {
      result.push(dir)
      continue
    }
    if (depth < maxDepth) result.push(...(await discoverPluginDirs(dir, depth + 1, maxDepth)))
  }
  return result
}

const pluginDirs = await discoverPluginDirs(pluginsRoot)
const plugins = []
for (const dir of pluginDirs) {
  const manifestPath = join(dir, 'manifest.yaml')
  const manifest = parse(await readFile(manifestPath, 'utf8'))
  plugins.push({
    id: manifest.id,
    version: manifest.version,
    kind: manifest.kind ?? 'general',
    digest: await digestOf(dir)
  })
}
plugins.sort((left, right) => left.id.localeCompare(right.id))
const lock = {
  schemaVersion: '1.0',
  generatedBy: 'scripts/lock-plugins.mjs',
  plugins
}
await writeFile(join(pluginsRoot, 'plugins.lock.yaml'), stringify(lock), 'utf8')
console.log(`Wrote plugins/plugins.lock.yaml with ${plugins.length} plugin(s)`)
for (const plugin of plugins) console.log(`- ${plugin.id}@${plugin.version} ${plugin.digest}`)
