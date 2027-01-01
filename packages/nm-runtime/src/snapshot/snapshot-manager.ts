import type { ConfigSnapshot } from '@nexmux/nm-core'

export interface SnapshotSource {
  get(): Promise<ConfigSnapshot>
  peek?(): ConfigSnapshot | undefined
  isStale?(): boolean
  subscribe?(listener: () => void): () => void
}

export interface SnapshotManagerOptions {
  source?: SnapshotSource
  onRefreshFailure?: (error: unknown) => void
  onRefreshSuccess?: (snapshot: ConfigSnapshot) => void
}

/** In-memory snapshot holder; hot path reads never touch the management database. */
export class SnapshotManager {
  private current: ConfigSnapshot | undefined
  private readonly source?: SnapshotSource
  private readonly onRefreshFailure?: (error: unknown) => void
  private readonly onRefreshSuccess?: (snapshot: ConfigSnapshot) => void
  private unsubscribe?: () => void
  private inflight?: Promise<ConfigSnapshot>
  private failures = 0
  private stale = false

  constructor(options: SnapshotManagerOptions = {}) {
    this.source = options.source
    this.onRefreshFailure = options.onRefreshFailure
    this.onRefreshSuccess = options.onRefreshSuccess
  }

  start(): void {
    if (this.source?.subscribe) {
      this.unsubscribe = this.source.subscribe(() => {
        void this.refresh().catch(() => undefined)
      })
    }
  }

  dispose(): void {
    this.unsubscribe?.()
    this.unsubscribe = undefined
  }

  get statistics(): { loaded: boolean; failures: number; hash?: string } {
    return {
      loaded: this.current !== undefined,
      failures: this.failures,
      ...(this.current ? { hash: this.current.snapshotHash } : {})
    }
  }

  currentSnapshot(): ConfigSnapshot | undefined {
    return this.current
  }

  async refresh(): Promise<ConfigSnapshot> {
    if (!this.source) throw new Error('No snapshot source configured')
    if (this.inflight) return this.inflight
    this.stale = true
    this.inflight = (async () => {
      try {
        const next = await this.source!.get()
        if (!next || typeof next.snapshotHash !== 'string' || next.snapshotHash === '') {
          throw new Error('Invalid config snapshot')
        }
        this.current = next
        this.stale = false
        this.onRefreshSuccess?.(next)
        return next
      } catch (error) {
        this.failures += 1
        // Keep the last good snapshot and stop auto-retrying on every hot-path
        // read; the next periodic refresh or explicit invalidate will retry.
        this.stale = false
        this.onRefreshFailure?.(error)
        throw error
      } finally {
        this.inflight = undefined
      }
    })()
    return this.inflight
  }

  /** Mark the cached snapshot stale so the next read refreshes (keeping fallback). */
  invalidate(): void {
    this.stale = true
  }

  async get(): Promise<ConfigSnapshot> {
    if (this.current !== undefined) {
      if (this.stale || this.inflight !== undefined || this.source?.isStale?.() === true) {
        try {
          await this.refresh()
        } catch {
          // retain the last good snapshot
        }
      }
      return this.current
    }
    return this.refresh()
  }
}
