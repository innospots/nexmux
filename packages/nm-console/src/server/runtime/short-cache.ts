export interface ShortTtlCacheOptions {
  now?: () => number
  maxEntries?: number
}

interface CacheEntry {
  value: unknown
  expiresAt: number
}

/**
 * Process-local short TTL cache with in-flight request deduplication.
 * Used by Console read models (stats aggregates, live DB fallback) to absorb
 * polling bursts without introducing cross-instance state.
 */
export class ShortTtlCache {
  private readonly entries = new Map<string, CacheEntry>()
  private readonly inflight = new Map<string, Promise<unknown>>()
  private readonly now: () => number
  private readonly maxEntries: number
  private hitCount = 0
  private missCount = 0

  constructor(options: ShortTtlCacheOptions = {}) {
    this.now = options.now ?? (() => Date.now())
    this.maxEntries = Math.max(1, options.maxEntries ?? 200)
  }

  get hits(): number {
    return this.hitCount
  }

  get misses(): number {
    return this.missCount
  }

  get size(): number {
    return this.entries.size
  }

  async getOrSet<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
    const now = this.now()
    const existing = this.entries.get(key)
    if (existing !== undefined) {
      if (existing.expiresAt > now) {
        this.hitCount += 1
        return existing.value as T
      }
      this.entries.delete(key)
    }
    const pending = this.inflight.get(key)
    if (pending !== undefined) {
      this.hitCount += 1
      return pending as Promise<T>
    }
    this.missCount += 1
    const promise = loader()
      .then((value) => {
        if (ttlMs > 0) {
          this.entries.set(key, { value, expiresAt: this.now() + ttlMs })
          if (this.entries.size > this.maxEntries) {
            const oldest = this.entries.keys().next().value
            if (oldest !== undefined) this.entries.delete(oldest)
          }
        }
        return value
      })
      .finally(() => {
        this.inflight.delete(key)
      })
    this.inflight.set(key, promise)
    return promise
  }

  clear(): void {
    this.entries.clear()
    this.inflight.clear()
  }

  stats(): { hits: number; misses: number; size: number } {
    return { hits: this.hitCount, misses: this.missCount, size: this.entries.size }
  }
}
