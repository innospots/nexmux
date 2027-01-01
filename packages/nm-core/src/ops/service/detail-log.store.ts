import { mkdir, readFile, readdir, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'

export interface DetailLogRef {
  type: 'local'
  path: string
  writtenAt: string
  size: number
}

export interface DetailLogEntry {
  requestId: string
  prompt?: unknown
  response?: unknown
  meta?: Record<string, unknown>
  at?: Date
}

function safeSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120) || 'unknown'
}

/** Local filesystem JSON detail log storage with retention cleanup. */
export class DetailLogStore {
  private readonly root: string

  constructor(rootDir: string) {
    this.root = resolve(rootDir)
  }

  get rootDir(): string {
    return this.root
  }

  async write(entry: DetailLogEntry): Promise<DetailLogRef> {
    const at = entry.at ?? new Date()
    const day = at.toISOString().slice(0, 10)
    const relative = join(day, `${safeSegment(entry.requestId)}.json`)
    const full = resolve(this.root, relative)
    await mkdir(dirname(full), { recursive: true })
    const payload = JSON.stringify({
      requestId: entry.requestId,
      writtenAt: at.toISOString(),
      prompt: entry.prompt ?? null,
      response: entry.response ?? null,
      meta: entry.meta ?? null
    })
    await writeFile(full, payload, 'utf8')
    return {
      type: 'local',
      path: relative,
      writtenAt: at.toISOString(),
      size: Buffer.byteLength(payload)
    }
  }

  async read(ref: Record<string, unknown> | null | undefined): Promise<Record<string, unknown> | null> {
    if (!ref || ref.type !== 'local' || typeof ref.path !== 'string') return null
    const full = resolve(this.root, ref.path)
    if (full !== this.root && !full.startsWith(`${this.root}${sep}`)) return null
    try {
      const text = await readFile(full, 'utf8')
      const parsed = JSON.parse(text) as unknown
      return parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
    } catch {
      return null
    }
  }

  async cleanup(retentionDays: number, now: Date = new Date()): Promise<{ removed: number }> {
    const cutoff = now.getTime() - Math.max(0, retentionDays) * 86_400_000
    let removed = 0
    const directories = await readdir(this.root, { withFileTypes: true }).catch(() => [])
    for (const directory of directories) {
      if (!directory.isDirectory()) continue
      const dayPath = join(this.root, directory.name)
      const dayMs = Date.parse(`${directory.name}T00:00:00.000Z`)
      const entries = await readdir(dayPath, { withFileTypes: true }).catch(() => [])
      if (Number.isFinite(dayMs) && dayMs + 86_400_000 < cutoff) {
        for (const entry of entries) {
          if (!entry.isFile()) continue
          await unlink(join(dayPath, entry.name)).catch(() => undefined)
          removed += 1
        }
        await rmdir(dayPath).catch(() => undefined)
        continue
      }
      for (const entry of entries) {
        if (!entry.isFile()) continue
        const full = join(dayPath, entry.name)
        const info = await stat(full).catch(() => null)
        if (info !== null && info.mtimeMs < cutoff) {
          await unlink(full).catch(() => undefined)
          removed += 1
        }
      }
    }
    return { removed }
  }
}
