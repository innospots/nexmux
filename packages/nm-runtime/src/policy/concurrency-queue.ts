import PQueue from 'p-queue'
import { InMemoryPolicyMetrics, PolicyError, type PolicyMetricsSink } from './types.js'

export interface QueueGroupConfig {
  concurrency: number
  maxQueue?: number
  timeoutMs?: number
}

export interface QueueRunOptions {
  timeoutMs?: number
  signal?: AbortSignal
  priority?: number
}

export class QueueFullError extends PolicyError {
  readonly group: string

  constructor(group: string) {
    super('NMX_QUEUE_FULL', `queue is full for ${group}`)
    this.name = 'QueueFullError'
    this.group = group
  }
}

export class QueueTimeoutError extends PolicyError {
  readonly group: string

  constructor(group: string, timeoutMs: number) {
    super('NMX_TIMEOUT', `queue timeout after ${timeoutMs}ms for ${group}`)
    this.name = 'QueueTimeoutError'
    this.group = group
  }
}

/** Grouped concurrency queue backed by P-Queue with bounded queue size and timeout. */
export class ConcurrencyQueueService {
  private readonly queues = new Map<string, PQueue>()
  private readonly metrics: PolicyMetricsSink

  constructor(
    private readonly defaultConfig: QueueGroupConfig,
    metrics: PolicyMetricsSink = new InMemoryPolicyMetrics()
  ) {
    this.metrics = metrics
  }

  get depth(): number {
    let total = 0
    for (const queue of this.queues.values()) total += queue.size + queue.pending
    return total
  }

  queueDepth(group: string): number {
    const queue = this.queues.get(group)
    return queue ? queue.size + queue.pending : 0
  }

  async run<T>(
    group: string,
    fn: (signal: AbortSignal | undefined) => Promise<T> | T,
    options: QueueRunOptions = {}
  ): Promise<T> {
    const queue = this.queueFor(group)
    const maxQueue = this.defaultConfig.maxQueue
    if (maxQueue !== undefined && queue.size >= maxQueue) {
      this.metrics.increment('nexmux_queue_rejected_total', { group, reason: 'queue_full' })
      throw new QueueFullError(group)
    }
    const timeoutMs = options.timeoutMs ?? this.defaultConfig.timeoutMs
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let timedOut = false
    if (timeoutMs !== undefined) {
      timer = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, timeoutMs)
      timer.unref?.()
    }
    const onExternalAbort = (): void => controller.abort()
    options.signal?.addEventListener('abort', onExternalAbort, { once: true })
    this.metrics.gauge?.('nexmux_queue_depth', queue.size + queue.pending, { group })
    try {
      const promise = queue.add(
        async (task) => {
          const signal = task.signal ?? controller.signal
          return fn(signal)
        },
        {
          signal: controller.signal,
          ...(options.priority !== undefined ? { priority: options.priority } : {})
        }
      )
      try {
        return await promise
      } catch (error) {
        if (timedOut) {
          this.metrics.increment('nexmux_queue_rejected_total', { group, reason: 'timeout' })
          throw new QueueTimeoutError(group, timeoutMs ?? 0)
        }
        throw error
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
      options.signal?.removeEventListener('abort', onExternalAbort)
      this.metrics.gauge?.('nexmux_queue_depth', queue.size + queue.pending, { group })
    }
  }

  dispose(): void {
    for (const queue of this.queues.values()) queue.clear()
    this.queues.clear()
  }

  private queueFor(group: string): PQueue {
    const existing = this.queues.get(group)
    if (existing) return existing
    const queue = new PQueue({ concurrency: Math.max(1, this.defaultConfig.concurrency) })
    this.queues.set(group, queue)
    return queue
  }
}
