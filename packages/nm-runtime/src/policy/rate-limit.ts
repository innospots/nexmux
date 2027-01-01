import { RateLimiterMemory } from 'rate-limiter-flexible'
import { InMemoryPolicyMetrics, type PolicyMetricsSink } from './types.js'

export type RateLimitType = 'RPM' | 'TPM' | 'CONCURRENCY'

export interface GatewayRateLimitRule {
  rateLimitRuleId: string
  name?: string
  status?: 'ENABLED' | 'DISABLED'
  limitType: RateLimitType
  limitValue: number
  burst?: number | null
  scope?: string
  routeIds?: string[]
}

export interface RateLimitInput {
  clientId: string
  routeId?: string | null
  modelFamily?: string | null
  points?: number
}

export interface RateLimitDecision {
  allowed: boolean
  code?: 'NMX_RATE_LIMITED'
  ruleId?: string
  ruleName?: string
  limit?: number
  remaining?: number
  retryAfterMs?: number
}

const WINDOW_SECONDS = 60

/** Single-instance in-memory rate limiter backed by rate-limiter-flexible. */
export class RateLimitService {
  private readonly limiters = new Map<string, RateLimiterMemory>()
  private readonly metrics: PolicyMetricsSink

  constructor(metrics: PolicyMetricsSink = new InMemoryPolicyMetrics()) {
    this.metrics = metrics
  }

  async consume(input: RateLimitInput, rules: ReadonlyArray<GatewayRateLimitRule>): Promise<RateLimitDecision> {
    const points = Math.max(1, input.points ?? 1)
    let tightest: RateLimitDecision | undefined
    for (const rule of rules) {
      if (rule.status === 'DISABLED' || rule.limitType === 'CONCURRENCY') continue
      if (!this.appliesToRoute(rule, input.routeId)) continue
      const limiter = this.limiterFor(rule)
      const key = this.dimensionKey(input, rule)
      try {
        const result = await limiter.consume(key, points)
        tightest = this.chooseTighter(tightest, {
          allowed: true,
          ruleId: rule.rateLimitRuleId,
          ruleName: rule.name,
          limit: rule.limitValue,
          remaining: Math.max(0, result.remainingPoints)
        })
      } catch (rejected) {
        const result = toRateLimiterRes(rejected)
        const retryAfterMs = Math.max(1000, Math.ceil(result?.msBeforeNext ?? WINDOW_SECONDS * 1000))
        this.metrics.increment('nexmux_rate_limit_rejections_total', {
          rule: rule.rateLimitRuleId,
          type: rule.limitType
        })
        return {
          allowed: false,
          code: 'NMX_RATE_LIMITED',
          ruleId: rule.rateLimitRuleId,
          ruleName: rule.name,
          limit: rule.limitValue,
          remaining: 0,
          retryAfterMs
        }
      }
    }
    return tightest ?? { allowed: true }
  }

  reset(): void {
    this.limiters.clear()
  }

  private limiterFor(rule: GatewayRateLimitRule): RateLimiterMemory {
    const existing = this.limiters.get(rule.rateLimitRuleId)
    if (existing) return existing
    const capacity = Math.max(rule.limitValue, rule.burst ?? rule.limitValue)
    const limiter = new RateLimiterMemory({
      keyPrefix: `rl:${rule.rateLimitRuleId}`,
      points: capacity,
      duration: WINDOW_SECONDS
    })
    this.limiters.set(rule.rateLimitRuleId, limiter)
    return limiter
  }

  private dimensionKey(input: RateLimitInput, rule: GatewayRateLimitRule): string {
    const scope = (rule.scope ?? 'CLIENT').toUpperCase()
    if (scope === 'ROUTE') return `${input.clientId}:route:${input.routeId ?? 'unknown'}`
    if (scope === 'MODEL') return `${input.clientId}:model:${input.modelFamily ?? 'unknown'}`
    return `${input.clientId}:client`
  }

  private appliesToRoute(rule: GatewayRateLimitRule, routeId: string | null | undefined): boolean {
    if (!rule.routeIds || rule.routeIds.length === 0) return true
    if (!routeId) return false
    return rule.routeIds.includes(routeId)
  }

  private chooseTighter(current: RateLimitDecision | undefined, next: RateLimitDecision): RateLimitDecision {
    if (!current) return next
    if (next.remaining === undefined) return current
    if (current.remaining === undefined || next.remaining < current.remaining) return next
    return current
  }
}

function toRateLimiterRes(value: unknown): { msBeforeNext?: number; remainingPoints?: number } | undefined {
  if (value && typeof value === 'object' && 'msBeforeNext' in value) {
    return value as { msBeforeNext?: number; remainingPoints?: number }
  }
  return undefined
}
