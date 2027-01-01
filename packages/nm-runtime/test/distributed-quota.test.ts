import { describe, expect, it } from 'vitest'
import {
  DistributedQuotaService,
  InMemoryPolicyMetrics,
  type DistributedCounterStore,
  type QuotaRule
} from '../src/index.js'

class FakeStore implements DistributedCounterStore {
  readonly values = new Map<string, { used: number; expiresAt: number }>()
  failing = false

  async consume(input: { key: string; delta: number | string; windowMs: number; limit?: number }) {
    if (this.failing) throw new Error('database down')
    const now = Date.now()
    const existing = this.values.get(input.key)
    const current = existing === undefined || existing.expiresAt <= now ? { used: 0, expiresAt: now + input.windowMs } : existing
    current.used += Number(input.delta)
    this.values.set(input.key, current)
    const limit = input.limit ?? Number.MAX_SAFE_INTEGER
    return {
      used: String(current.used),
      allowed: current.used <= limit,
      expiresAt: new Date(current.expiresAt).toISOString()
    }
  }
}

const totalRule = (overrides: Partial<QuotaRule> = {}): QuotaRule => ({
  quotaRuleId: 'qr_total',
  name: 'tokens',
  status: 'ENABLED',
  quotaType: 'TOTAL',
  metric: 'TOTAL_TOKEN',
  limitValue: 5,
  mode: 'HARD',
  ...overrides
})

describe('DistributedQuotaService', () => {
  it('evaluates HARD/SOFT quotas through the shared counter and keys periods by window', async () => {
    const store = new FakeStore()
    const metrics = new InMemoryPolicyMetrics()
    const quota = new DistributedQuotaService({ store, metrics })
    const at = new Date('2027-01-01T10:00:00.000Z')
    const rule = totalRule()

    expect((await quota.check('clt_1', [rule], at)).allowed).toBe(true)
    await quota.record('clt_1', [rule], { inputTokens: 3, outputTokens: 0, requests: 1 }, at)
    expect((await quota.check('clt_1', [rule], at)).allowed).toBe(true)
    await quota.record('clt_1', [rule], { inputTokens: 2, outputTokens: 0, requests: 1 }, at)
    const rejected = await quota.check('clt_1', [rule], at)
    expect(rejected).toMatchObject({ allowed: false, code: 'NMX_QUOTA_EXCEEDED', ruleId: 'qr_total', mode: 'HARD' })
    expect(metrics.get('nexmux_quota_exceeded_total', { rule: 'qr_total', metric: 'TOTAL_TOKEN', backend: 'database' })).toBe(1)

    const soft = await quota.check('clt_1', [totalRule({ mode: 'SOFT' })], at)
    expect(soft.allowed).toBe(true)
    expect(soft.warnings).toHaveLength(1)
    expect(soft.warnings[0]).toMatchObject({ ruleId: 'qr_total', mode: 'SOFT' })

    const period = totalRule({ quotaRuleId: 'qr_period', quotaType: 'PERIOD', cycle: 'day', metric: 'REQUEST', limitValue: 1 })
    await quota.record('clt_1', [period], { requests: 1 }, at)
    expect((await quota.check('clt_1', [period], at)).allowed).toBe(false)
    expect((await quota.check('clt_1', [period], new Date('2027-01-02T00:00:01.000Z'))).allowed).toBe(true)
    expect(store.values.size).toBe(3)
  })

  it('degrades to the in-memory quota service on store failure and recovers', async () => {
    const store = new FakeStore()
    store.failing = true
    const metrics = new InMemoryPolicyMetrics()
    const quota = new DistributedQuotaService({ store, metrics, recoveryMs: 5_000 })
    const rule = totalRule({ quotaRuleId: 'qr_fallback' })
    expect((await quota.check('clt_1', [rule], new Date())).allowed).toBe(true)
    expect(quota.degraded).toBe(true)
    await quota.record('clt_1', [rule], { inputTokens: 5, outputTokens: 0, requests: 1 }, new Date())
    const denied = await quota.check('clt_1', [rule], new Date())
    expect(denied).toMatchObject({ allowed: false, code: 'NMX_QUOTA_EXCEEDED' })
    expect(metrics.get('nexmux_quota_store_errors_total')).toBeGreaterThanOrEqual(1)
    expect(metrics.get('nexmux_quota_degraded_total')).toBeGreaterThanOrEqual(1)
    expect(metrics.get('nexmux_quota_fallback_total', { reason: 'database_error' })).toBeGreaterThanOrEqual(1)
  })
})
