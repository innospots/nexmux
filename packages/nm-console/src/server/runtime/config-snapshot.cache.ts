import type { ConfigSnapshot, ConfigSnapshotBuilder } from '@nexmux/nm-core'

/**
 * In-memory cache for the content-hashed ConfigSnapshot.
 *
 * Writes mark the cache stale; the next read rebuilds atomically. A failed
 * rebuild keeps the last good snapshot in memory and surfaces the error to the
 * caller instead of replacing it with partial/failed data.
 */
export class ConfigSnapshotCache {
  private current: ConfigSnapshot | undefined
  private stale = true
  private inflight: Promise<ConfigSnapshot> | undefined

  constructor(private readonly builder: ConfigSnapshotBuilder) {}

  async get(): Promise<ConfigSnapshot> {
    if (!this.stale && this.current !== undefined) return this.current
    if (this.inflight !== undefined) return this.inflight
    this.inflight = this.rebuild().finally(() => {
      this.inflight = undefined
    })
    return this.inflight
  }

  /** Last successfully built snapshot, if any (never triggers a rebuild). */
  peek(): ConfigSnapshot | undefined {
    return this.current
  }

  /** Mark the snapshot stale; the retained snapshot remains available as fallback. */
  invalidate(): void {
    this.stale = true
  }

  private async rebuild(): Promise<ConfigSnapshot> {
    const next = await this.builder.build()
    if (!next.snapshotHash) throw new Error('Snapshot builder returned an empty snapshotHash')
    this.current = next
    this.stale = false
    return next
  }
}
