import { Decimal } from 'decimal.js'
import { InMemoryPolicyMetrics, type PolicyMetricsSink } from './types.js'
import {
  QuotaService,
  periodWindow,
  type QuotaDecision,
  type QuotaMetric,
  type QuotaRule,
  type QuotaUsage,
  type QuotaWarning
} from './quota.js'
import type { DistributedCounterStore } from './distributed-rate-limit.js'

export interface DistributedQuotaOptions {
  store: DistributedCounterStore
  metrics?: PolicyMetricsSink
  fallback?: QuotaService
  failureThreshold?: number
  recoveryMs?: number
  now?: () => Date
}

const PERIOD_WINDOW_MS: Record<string, number> = {
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 7 * 86_400_000,
  month: 30 * 86_400_000
}
const TOTAL_WINDOW_MS = 10 * 365 * 86_400_000

/** Multi-instance quota evaluator backed by nm_limit_counter with local fallback. */
export class DistributedQuotaService {
  private readonly store: DistributedCounterStore
  private readonly metrics: PolicyMetricsSink
  private readonly fallback: QuotaService
  private readonly failureThreshold: number
  private readonly recoveryMs: number
  private readonly now: () => Date
  private failures = 0
  private degradedUntil = 0

  constructor(options: DistributedQuotaOptions) {
    this.store = options.store
    this.metrics = options.metrics ?? new InMemoryPolicyMetrics()
    this.fallback = options.fallback ?? new QuotaService(this.metrics)
    this.failureThreshold = Math.max(1, options.failureThreshold ?? 1)
    this.recoveryMs = Math.max(0, options.recoveryMs ?? 30_000)
    this.now = options.now ?? (() => new Date())
  }

  get degraded(): boolean {
    return this.degradedUntil > this.now().getTime()
  }

  async check(clientId: string, rules: ReadonlyArray<QuotaRule>, at: Date = new Date()): Promise<QuotaDecision> {
    const active = rules.filter((rule) => rule.status !== 'DISABLED')
    if (active.length === 0) return { allowed: true, warnings: [] }
    if (this.degraded) return this.fallback.check(clientId, rules, at)
    const warnings: QuotaWarning[] = []
    try {
      for (const rule of active) {
        const { key, windowMs } = this.counterKey(clientId, rule, at)
        const result = await this.store.consume({
          key,
          delta: 0,
          windowMs,
          limit: rule.limitValue
        })
        const used = new Decimal(result.used)
        const limit = new Decimal(rule.limitValue)
        if (used.lt(limit)) continue
        if (rule.mode === 'HARD') {
          this.failures = 0
          this.metrics.increment('nexmux_quota_exceeded_total', {
            rule: rule.quotaRuleId,
            metric: rule.metric,
            backend: 'database'
          })
          return {
            allowed: false,
            code: 'NMX_QUOTA_EXCEEDED',
            ruleId: rule.quotaRuleId,
            ruleName: rule.name,
            mode: 'HARD',
            limitValue: rule.limitValue,
            used: used.toString(),
            warnings
          }
        }
        warnings.push({ ruleId: rule.quotaRuleId, ruleName: rule.name, mode: 'SOFT' })
      }
      this.failures = 0
      return { allowed: true, warnings }
    } catch {
      this.failures += 1
      this.metrics.increment('nexmux_quota_store_errors_total')
      if (this.failures >= this.failureThreshold) {
        this.degradedUntil = this.now().getTime() + this.recoveryMs
        this.metrics.increment('nexmux_quota_degraded_total')
      }
      this.metrics.increment('nexmux_quota_fallback_total', { reason: 'database_error' })
      return this.fallback.check(clientId, rules, at)
    }
  }

  async record(clientId: string, rules: ReadonlyArray<QuotaRule>, usage: QuotaUsage, at: Date = new Date()): Promise<void> {
    const active = rules.filter((rule) => rule.status !== 'DISABLED')
    if (active.length === 0) return
    if (this.degraded) {
      this.fallback.record(clientId, rules, usage, at)
      return
    }
    try {
      for (const rule of active) {
        const delta = this.amountFor(rule.metric, usage)
        if (delta.lte(0)) continue
        const { key, windowMs } = this.counterKey(clientId, rule, at)
        await this.store.consume({ key, delta: delta.toString(), windowMs })
      }
      this.failures = 0
    } catch {
      this.failures += 1
      this.metrics.increment('nexmux_quota_store_errors_total')
      if (this.failures >= this.failureThreshold) {
        this.degradedUntil = this.now().getTime() + this.recoveryMs
        this.metrics.increment('nexmux_quota_degraded_total')
      }
      this.fallback.record(clientId, rules, usage, at)
    }
  }

  private amountFor(metric: QuotaMetric | string, usage: QuotaUsage): Decimal {
    switch (metric) {
      case 'TOTAL_TOKEN':
        return new Decimal(usage.inputTokens ?? 0).plus(usage.outputTokens ?? 0)
      case 'INPUT_TOKEN':
        return new Decimal(usage.inputTokens ?? 0)
      case 'OUTPUT_TOKEN':
        return new Decimal(usage.outputTokens ?? 0)
      case 'REQUEST':
        return new Decimal(usage.requests ?? 1)
      default:
        return new Decimal(0)
    }
  }

  private counterKey(clientId: string, rule: QuotaRule, at: Date): { key: string; windowMs: number } {
    const total = rule.quotaType === 'TOTAL'
    const bucket = total ? 'total' : periodWindow(rule.cycle ?? 'day', at)
    const windowMs = total ? TOTAL_WINDOW_MS : (PERIOD_WINDOW_MS[rule.cycle ?? 'day'] ?? PERIOD_WINDOW_MS.day!)
    return {
      key: `quota:${rule.quotaRuleId}:${clientId}:${rule.metric}:${bucket}`,
      windowMs
    }
  }
}
