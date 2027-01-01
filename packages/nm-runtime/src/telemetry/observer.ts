export type ObserverDropReason = 'queue_full' | 'timeout' | 'error' | 'disposed'

export interface TelemetryObserver<T = unknown> {
  name: string
  handler: (event: T) => Promise<void> | void
  /** Per-observer queue capacity (defaults to dispatcher capacity). */
  capacity?: number
  /** Per-event handler timeout (defaults to dispatcher timeout). */
  timeoutMs?: number
}

export interface ObserverDispatcherOptions {
  capacity?: number
  timeoutMs?: number
  metrics?: {
    recordObserverDrop?(observer: string, reason: ObserverDropReason): void
    recordObserverProcessed?(observer: string, status: 'success' | 'error' | 'timeout'): void
  }
}

interface ObserverQueue<T> {
  name: string
  handler: (event: T) => Promise<void> | void
  capacity: number
  timeoutMs: number
  queue: T[]
  processing: boolean
  dropped: number
  processed: number
  failures: number
}

export interface ObserverDispatcherStats {
  observers: Array<{ name: string; queued: number; capacity: number; processed: number; dropped: number; failures: number; busy: boolean }>
  pending: number
}

async function runWithTimeout(task: Promise<void> | void, timeoutMs: number): Promise<'success' | 'timeout'> {
  if (timeoutMs <= 0) {
    await task
    return 'success'
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('observer timeout'), { code: 'OBSERVER_TIMEOUT' })), timeoutMs)
      timer.unref?.()
    })
    await Promise.race([Promise.resolve(task), timeout])
    return 'success'
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Bounded per-observer background dispatcher: enqueue is O(1), slow/failed
 * observers never block producers or each other, dropped events are counted.
 */
export class ObserverDispatcher<T = unknown> {
  private readonly capacity: number
  private readonly timeoutMs: number
  private readonly metrics: ObserverDispatcherOptions['metrics']
  private readonly observers = new Map<string, ObserverQueue<T>>()
  private disposed = false
  private drainWaiters: Array<() => void> = []

  constructor(options: ObserverDispatcherOptions = {}) {
    this.capacity = Math.max(1, options.capacity ?? 1_000)
    this.timeoutMs = Math.max(0, options.timeoutMs ?? 5_000)
    this.metrics = options.metrics
  }

  register(observer: TelemetryObserver<T>): this {
    this.observers.set(observer.name, {
      name: observer.name,
      handler: observer.handler,
      capacity: Math.max(1, observer.capacity ?? this.capacity),
      timeoutMs: observer.timeoutMs ?? this.timeoutMs,
      queue: [],
      processing: false,
      dropped: 0,
      processed: 0,
      failures: 0
    })
    return this
  }

  publish(event: T): void {
    for (const observer of this.observers.values()) {
      if (this.disposed) {
        this.drop(observer, 'disposed')
        continue
      }
      if (observer.queue.length >= observer.capacity) {
        this.drop(observer, 'queue_full')
        continue
      }
      observer.queue.push(event)
      if (!observer.processing) void this.consume(observer)
    }
  }

  private drop(observer: ObserverQueue<T>, reason: ObserverDropReason): void {
    observer.dropped += 1
    this.metrics?.recordObserverDrop?.(observer.name, reason)
  }

  private async consume(observer: ObserverQueue<T>): Promise<void> {
    observer.processing = true
    try {
      while (observer.queue.length > 0 && !this.disposed) {
        const event = observer.queue.shift() as T
        try {
          let task: Promise<void> | void
          try {
            task = observer.handler(event)
          } catch (error) {
            observer.failures += 1
            this.drop(observer, 'error')
            void error
            continue
          }
          const status = await runWithTimeout(task, observer.timeoutMs)
          observer.processed += 1
          this.metrics?.recordObserverProcessed?.(observer.name, status)
        } catch (error) {
          const timedOut = error instanceof Error && (error as { code?: string }).code === 'OBSERVER_TIMEOUT'
          observer.failures += 1
          this.drop(observer, timedOut ? 'timeout' : 'error')
        }
      }
    } finally {
      observer.processing = false
      if (!this.disposed && observer.queue.length > 0) void this.consume(observer)
      else this.notifyIfIdle()
    }
  }

  private notifyIfIdle(): void {
    if (this.pending() > 0) return
    const waiters = this.drainWaiters.splice(0)
    for (const resolve of waiters) resolve()
  }

  pending(): number {
    let pending = 0
    for (const observer of this.observers.values()) pending += observer.queue.length + (observer.processing ? 1 : 0)
    return pending
  }

  stats(): ObserverDispatcherStats {
    return {
      observers: [...this.observers.values()].map((observer) => ({
        name: observer.name,
        queued: observer.queue.length,
        capacity: observer.capacity,
        processed: observer.processed,
        dropped: observer.dropped,
        failures: observer.failures,
        busy: observer.processing
      })),
      pending: this.pending()
    }
  }

  /** Wait until all queues are drained and in-flight handlers finish (graceful shutdown). */
  async drain(timeoutMs = 5_000): Promise<boolean> {
    if (this.pending() === 0) return true
    return new Promise<boolean>((resolve) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        resolve(false)
      }, Math.max(0, timeoutMs))
      timer.unref?.()
      this.drainWaiters.push(() => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(true)
      })
    })
  }

  /** Stop accepting new events, discard queued events and wait for the in-flight handler. */
  async dispose(timeoutMs = 5_000): Promise<boolean> {
    this.disposed = true
    for (const observer of this.observers.values()) {
      while (observer.queue.length > 0) {
        observer.queue.shift()
        this.drop(observer, 'disposed')
      }
    }
    return this.drain(timeoutMs)
  }
}
