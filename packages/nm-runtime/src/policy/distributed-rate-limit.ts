import { InMemoryPolicyMetrics, type PolicyMetricsSink } from './types.js'
import {
  RateLimitService,
  type GatewayRateLimitRule,
  type RateLimitDecision,
  type RateLimitInput
} from './rate-limit.js'

export interface DistributedCounterStore {
  consume(input: {
    key: string
    delta: number | string
    windowMs: number
    limit?: number
  }): Promise<{ used: string; allowed: boolean; expiresAt: string; reset?: boolean }>
}

export interface DistributedRateLimiterOptions {
  store: DistributedCounterStore
  windowMs?: number
  metrics?: PolicyMetricsSink
  fallback?: RateLimitService
  /** Number of consecutive store failures before degrading to the in-memory limiter. */
  failureThreshold?: number
  /** How long to stay degraded before probing the shared store again. */
  recoveryMs?: number
  now?: () => Date
}

function toNumber(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

/** Multi-instance rate limiter backed by nm_limit_counter with automatic local fallback. */
export class DistributedRateLimiter {
  private readonly store: DistributedCounterStore
  private readonly windowMs: number
  private readonly metrics: PolicyMetricsSink
  private readonly fallback: RateLimitService
  private readonly failureThreshold: number
  private readonly recoveryMs: number
  private readonly now: () => Date
  private failures = 0
  private degradedUntil = 0

  constructor(options: DistributedRateLimiterOptions) {
    this.store = options.store
    this.windowMs = toNumber(options.windowMs, 60_000)
    this.metrics = options.metrics ?? new InMemoryPolicyMetrics()
    this.fallback = options.fallback ?? new RateLimitService(this.metrics)
    this.failureThreshold = Math.max(1, options.failureThreshold ?? 1)
    this.recoveryMs = Math.max(0, options.recoveryMs ?? 30_000)
    this.now = options.now ?? (() => new Date())
  }

  get degraded(): boolean {
    return this.degradedUntil > this.now().getTime()
  }

  /** Force the next call to use the local fallback (primarily for tests/ops). */
  markDegraded(durationMs = this.recoveryMs): void {
    this.degradedUntil = this.now().getTime() + durationMs
    this.failures = this.failureThreshold
  }

  resetDegradation(): void {
    this.degradedUntil = 0
    this.failures = 0
  }

  async consume(input: RateLimitInput, rules: ReadonlyArray<GatewayRateLimitRule>): Promise<RateLimitDecision> {
    const applicable = rules.filter((rule) => {
      if (rule.status === 'DISABLED' || rule.limitType === 'CONCURRENCY') return false
      if (!rule.routeIds || rule.routeIds.length === 0) return true
      return input.routeId !== undefined && input.routeId !== null && rule.routeIds.includes(input.routeId)
    })
    if (applicable.length === 0) return { allowed: true }
    if (this.degraded) {
      return this.runFallback(input, applicable, 'circuit_open')
    }
    const points = Math.max(1, input.points ?? 1)
    try {
      let tightest: RateLimitDecision | undefined
      for (const rule of applicable) {
        const limit = Math.max(rule.limitValue, rule.burst ?? rule.limitValue)
        const key = `rl:${rule.rateLimitRuleId}:${this.dimensionKey(input, rule)}`
        const result = await this.store.consume({
          key,
          delta: points,
          windowMs: this.windowMs,
          limit
        })
        const used = Number(result.used)
        const remaining = Math.max(0, limit - (Number.isFinite(used) ? used : 0))
        const retryAfterMs = Math.max(1000, new Date(result.expiresAt).getTime() - this.now().getTime())
        if (!result.allowed) {
          this.failures = 0
          this.metrics.increment('nexmux_rate_limit_rejections_total', {
            rule: rule.rateLimitRuleId,
            type: rule.limitType,
            backend: 'database'
          })
          return {
            allowed: false,
            code: 'NMX_RATE_LIMITED',
            ruleId: rule.rateLimitRuleId,
            ruleName: rule.name,
            limit,
            remaining: 0,
            retryAfterMs
          }
        }
        const candidate: RateLimitDecision = {
          allowed: true,
          ruleId: rule.rateLimitRuleId,
          ruleName: rule.name,
          limit,
          remaining
        }
        if (tightest === undefined || (candidate.remaining ?? Infinity) < (tightest.remaining ?? Infinity)) {
          tightest = candidate
        }
      }
      this.failures = 0
      return tightest ?? { allowed: true }
    } catch {
      this.failures += 1
      this.metrics.increment('nexmux_rate_limit_store_errors_total')
      if (this.failures >= this.failureThreshold) {
        this.degradedUntil = this.now().getTime() + this.recoveryMs
        this.metrics.increment('nexmux_rate_limit_degraded_total')
      }
      return this.runFallback(input, applicable, 'database_error')
    }
  }

  private async runFallback(
    input: RateLimitInput,
    rules: ReadonlyArray<GatewayRateLimitRule>,
    reason: string
  ): Promise<RateLimitDecision> {
    this.metrics.increment('nexmux_rate_limit_fallback_total', { reason })
    return this.fallback.consume(input, rules)
  }

  private dimensionKey(input: RateLimitInput, rule: GatewayRateLimitRule): string {
    const scope = (rule.scope ?? 'CLIENT').toUpperCase()
    if (scope === 'ROUTE') return `${input.clientId}:route:${input.routeId ?? 'unknown'}`
    if (scope === 'MODEL') return `${input.clientId}:model:${input.modelFamily ?? 'unknown'}`
    return `${input.clientId}:client`
  }
}
