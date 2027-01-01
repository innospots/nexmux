import { Decimal } from 'decimal.js'
import { InMemoryPolicyMetrics, type PolicyMetricsSink } from './types.js'

export type QuotaMetric = 'TOTAL_TOKEN' | 'REQUEST' | 'INPUT_TOKEN' | 'OUTPUT_TOKEN'

export interface QuotaRule {
  quotaRuleId: string
  name?: string
  status?: 'ENABLED' | 'DISABLED'
  quotaType: 'TOTAL' | 'PERIOD'
  metric: QuotaMetric
  limitValue: number
  cycle?: string | null
  mode: 'SOFT' | 'HARD'
}

export interface QuotaUsage {
  inputTokens?: number
  outputTokens?: number
  requests?: number
}

export interface QuotaWarning {
  ruleId: string
  ruleName?: string
  mode: 'SOFT'
}

export interface QuotaDecision {
  allowed: boolean
  code?: 'NMX_QUOTA_EXCEEDED'
  ruleId?: string
  ruleName?: string
  mode?: 'SOFT' | 'HARD'
  limitValue?: number
  used?: string
  warnings: QuotaWarning[]
}

/** In-memory quota evaluator (TOTAL/PERIOD, HARD reject / SOFT warn). */
export class QuotaService {
  private readonly usage = new Map<string, Decimal>()
  private readonly metrics: PolicyMetricsSink

  constructor(metrics: PolicyMetricsSink = new InMemoryPolicyMetrics()) {
    this.metrics = metrics
  }

  check(clientId: string, rules: ReadonlyArray<QuotaRule>, at: Date = new Date()): QuotaDecision {
    const warnings: QuotaWarning[] = []
    for (const rule of rules) {
      if (!this.active(rule)) continue
      const key = this.counterKey(clientId, rule, at)
      const used = this.usage.get(key) ?? new Decimal(0)
      const limit = new Decimal(rule.limitValue)
      if (used.lt(limit)) continue
      if (rule.mode === 'HARD') {
        this.metrics.increment('nexmux_quota_exceeded_total', {
          rule: rule.quotaRuleId,
          metric: rule.metric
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
    return { allowed: true, warnings }
  }

  record(clientId: string, rules: ReadonlyArray<QuotaRule>, usage: QuotaUsage, at: Date = new Date()): void {
    for (const rule of rules) {
      if (!this.active(rule)) continue
      const delta = this.amountFor(rule.metric, usage)
      if (delta.lte(0)) continue
      const key = this.counterKey(clientId, rule, at)
      const current = this.usage.get(key) ?? new Decimal(0)
      this.usage.set(key, current.plus(delta))
    }
  }

  used(clientId: string, rule: QuotaRule, at: Date = new Date()): string {
    return (this.usage.get(this.counterKey(clientId, rule, at)) ?? new Decimal(0)).toString()
  }

  reset(): void {
    this.usage.clear()
  }

  private active(rule: QuotaRule): boolean {
    return rule.status !== 'DISABLED'
  }

  private amountFor(metric: QuotaMetric, usage: QuotaUsage): Decimal {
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

  private counterKey(clientId: string, rule: QuotaRule, at: Date): string {
    const window = rule.quotaType === 'TOTAL' ? 'total' : periodWindow(rule.cycle ?? 'day', at)
    return `${rule.quotaRuleId}:${clientId}:${rule.metric}:${window}`
  }
}

export function periodWindow(cycle: string, at: Date): string {
  const year = at.getUTCFullYear()
  const month = at.getUTCMonth() + 1
  const day = at.getUTCDate()
  if (cycle === 'month') return `${year}-${String(month).padStart(2, '0')}`
  if (cycle === 'week') {
    const start = new Date(Date.UTC(year, 0, 1))
    const days = Math.floor((at.getTime() - start.getTime()) / 86_400_000)
    const week = Math.floor((days + start.getUTCDay()) / 7) + 1
    return `${year}-W${String(week).padStart(2, '0')}`
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}
