import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

async function walk(root: string, dir: string, files: string[]): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      await walk(root, full, files)
    } else if (entry.isFile()) {
      files.push(full)
    }
  }
}

/** Stable SHA-256 digest over a plugin directory's sorted relative files. */
export async function computePluginDigest(pluginDir: string): Promise<string> {
  const files: string[] = []
  await walk(pluginDir, pluginDir, files)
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
