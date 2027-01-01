import type { ConfigSnapshot } from '@nexmux/nm-core'
import { CircuitBreakerManager, type CircuitBreakerConfig } from '../policy/circuit-breaker.js'
import { ConcurrencyQueueService, type QueueGroupConfig } from '../policy/concurrency-queue.js'
import { QuotaService, type QuotaDecision, type QuotaRule, type QuotaUsage } from '../policy/quota.js'
import { RateLimitService, type GatewayRateLimitRule, type RateLimitDecision } from '../policy/rate-limit.js'
import { RetryService, type RetryConfig } from '../policy/retry.js'
import { executeWithTimeout } from '../policy/timeout.js'
import { InMemoryPolicyMetrics, type PolicyMetricsSink } from '../policy/types.js'
import type { RuntimeTelemetry } from '../telemetry/runtime-telemetry.js'
import type { DistributedRateLimiter } from '../policy/distributed-rate-limit.js'
import type { DistributedQuotaService } from '../policy/distributed-quota.js'

export interface GatewayPolicyOptions {
  metrics?: PolicyMetricsSink
  telemetry?: RuntimeTelemetry
  circuitBreaker?: Partial<CircuitBreakerConfig>
  queue?: Partial<QueueGroupConfig>
  retry?: Partial<RetryConfig>
  rateLimit?: RateLimitService
  quota?: QuotaService
  distributedRateLimit?: DistributedRateLimiter
  distributedQuota?: DistributedQuotaService
}

export interface DriveRateLimitInput {
  clientId: string
  routeId: string
  modelFamily: string
  rules: ReadonlyArray<GatewayRateLimitRule>
  totalTokens?: number
}

/** Unified policy facade used by the gateway: rate limit, quota, circuit, queue, retry, timeout. */
export class GatewayPolicyEngine {
  readonly metrics: PolicyMetricsSink
  readonly rateLimit: RateLimitService
  readonly quota: QuotaService
  readonly breakers: CircuitBreakerManager
  readonly queue: ConcurrencyQueueService
  readonly retry: RetryService
  private readonly distributedRateLimit?: DistributedRateLimiter
  private readonly distributedQuota?: DistributedQuotaService

  constructor(options: GatewayPolicyOptions = {}) {
    this.metrics = options.metrics ?? options.telemetry?.policySink() ?? new InMemoryPolicyMetrics()
    this.rateLimit = options.rateLimit ?? new RateLimitService(this.metrics)
    this.quota = options.quota ?? new QuotaService(this.metrics)
    this.breakers = new CircuitBreakerManager(options.circuitBreaker ?? {}, this.metrics)
    this.queue = new ConcurrencyQueueService(
      {
        concurrency: options.queue?.concurrency ?? 64,
        maxQueue: options.queue?.maxQueue ?? 1_000,
        ...(options.queue?.timeoutMs !== undefined ? { timeoutMs: options.queue.timeoutMs } : {})
      },
      this.metrics
    )
    this.retry = new RetryService({ maxAttempts: 2, initialDelayMs: 50, maxDelayMs: 250, ...(options.retry ?? {}) })
    this.distributedRateLimit = options.distributedRateLimit
    this.distributedQuota = options.distributedQuota
    if (options.telemetry) {
      this.breakers.onStateChange((target, _from, to) => options.telemetry!.recordCircuitState(target, to))
    }
  }

  /** Check non-TPM rate limits (RPM etc.) before calling upstream. */
  async checkRateLimit(input: DriveRateLimitInput): Promise<RateLimitDecision> {
    const rules = input.rules.filter((rule) => rule.limitType !== 'TPM' && rule.limitType !== 'CONCURRENCY')
    if (rules.length === 0) return { allowed: true }
    const request = { clientId: input.clientId, routeId: input.routeId, modelFamily: input.modelFamily, points: 1 }
    if (this.distributedRateLimit !== undefined) return this.distributedRateLimit.consume(request, rules)
    return this.rateLimit.consume(request, rules)
  }

  /** Check token-per-minute limits after usage is known. */
  async checkTokenRateLimit(input: DriveRateLimitInput): Promise<RateLimitDecision> {
    const rules = input.rules.filter((rule) => rule.limitType === 'TPM')
    if (rules.length === 0) return { allowed: true }
    const request = {
      clientId: input.clientId,
      routeId: input.routeId,
      modelFamily: input.modelFamily,
      points: Math.max(1, input.totalTokens ?? 0)
    }
    if (this.distributedRateLimit !== undefined) return this.distributedRateLimit.consume(request, rules)
    return this.rateLimit.consume(request, rules)
  }

  async checkQuota(clientId: string, rules: ReadonlyArray<QuotaRule>, at: Date): Promise<QuotaDecision> {
    if (this.distributedQuota !== undefined) return this.distributedQuota.check(clientId, rules, at)
    return this.quota.check(clientId, rules, at)
  }

  async recordQuota(clientId: string, rules: ReadonlyArray<QuotaRule>, usage: QuotaUsage, at: Date): Promise<void> {
    if (this.distributedQuota !== undefined) {
      await this.distributedQuota.record(clientId, rules, usage, at)
      return
    }
    this.quota.record(clientId, rules, usage, at)
  }

  runQueued<T>(group: string, fn: (signal: AbortSignal | undefined) => Promise<T>, options: { signal?: AbortSignal; timeoutMs?: number }): Promise<T> {
    return this.queue.run(group, fn, options)
  }

  withBreaker<T>(targetKey: string, fn: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.breakers.execute(targetKey, fn, signal)
  }

  withRetry<T>(fn: (attempt: number) => Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.retry.execute(fn, signal)
  }

  withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>, timeoutMs: number, signal?: AbortSignal): Promise<T> {
    return executeWithTimeout(fn, { timeoutMs, ...(signal !== undefined ? { signal } : {}) })
  }

  static rulesOfConfig(snapshot: ConfigSnapshot, clientId: string): {
    rateLimitRules: GatewayRateLimitRule[]
    quotaRules: QuotaRule[]
  } {
    const client = snapshot.clients[clientId] as Record<string, unknown> | undefined
    const config = (client?.config ?? {}) as Record<string, unknown>
    const rateLimitRules = Array.isArray(config.rateLimitRules)
      ? (config.rateLimitRules as GatewayRateLimitRule[])
      : []
    const quotaRules = Array.isArray(config.quotaRules) ? (config.quotaRules as QuotaRule[]) : []
    return { rateLimitRules, quotaRules }
  }
}
