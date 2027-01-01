import { describe, expect, it } from 'vitest'
import {
  DistributedRateLimiter,
  InMemoryPolicyMetrics,
  type DistributedCounterStore
} from '../src/index.js'

class SharedStore implements DistributedCounterStore {
  readonly values = new Map<string, { used: number; expiresAt: number }>()

  async consume(input: { key: string; delta: number | string; windowMs: number; limit?: number }) {
    const now = Date.now()
    const existing = this.values.get(input.key)
    const current =
      existing === undefined || existing.expiresAt <= now
        ? { used: 0, expiresAt: now + input.windowMs }
        : existing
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

describe('DistributedRateLimiter multi-rule and TPM semantics', () => {
  it('shares TPM consumption across instances and rejects with Retry-After metadata', async () => {
    const store = new SharedStore()
    const metrics = new InMemoryPolicyMetrics()
    const first = new DistributedRateLimiter({ store, metrics, windowMs: 60_000 })
    const second = new DistributedRateLimiter({ store, metrics, windowMs: 60_000 })
    const rules = [
      { rateLimitRuleId: 'rl_tpm', name: 'tpm', status: 'ENABLED' as const, limitType: 'TPM' as const, limitValue: 100 }
    ]
    const a = await first.consume({ clientId: 'c1', points: 60 }, rules)
    expect(a).toMatchObject({ allowed: true, ruleId: 'rl_tpm', remaining: 40 })
    const b = await second.consume({ clientId: 'c1', points: 60 }, rules)
    expect(b).toMatchObject({ allowed: false, code: 'NMX_RATE_LIMITED', ruleId: 'rl_tpm', remaining: 0 })
    expect(b.retryAfterMs).toBeGreaterThanOrEqual(1000)
    expect(b.retryAfterMs).toBeLessThanOrEqual(60_000)
    expect(metrics.get('nexmux_rate_limit_rejections_total', { rule: 'rl_tpm', type: 'TPM', backend: 'database' })).toBe(1)
    expect(store.values.size).toBe(1)
  })

  it('returns the tightest rule on allow and the first exhausted rule on reject', async () => {
    const store = new SharedStore()
    const limiter = new DistributedRateLimiter({ store, windowMs: 60_000 })
    const rules = [
      { rateLimitRuleId: 'rl_wide', name: 'wide', status: 'ENABLED' as const, limitType: 'RPM' as const, limitValue: 10 },
      { rateLimitRuleId: 'rl_tight', name: 'tight', status: 'ENABLED' as const, limitType: 'RPM' as const, limitValue: 2 }
    ]
    const first = await limiter.consume({ clientId: 'c1', points: 1 }, rules)
    expect(first).toMatchObject({ allowed: true, ruleId: 'rl_tight', remaining: 1 })
    const second = await limiter.consume({ clientId: 'c1', points: 1 }, rules)
    expect(second).toMatchObject({ allowed: true, ruleId: 'rl_tight', remaining: 0 })
    const third = await limiter.consume({ clientId: 'c1', points: 1 }, rules)
    expect(third).toMatchObject({ allowed: false, code: 'NMX_RATE_LIMITED', ruleId: 'rl_tight', limit: 2 })
    expect(third.retryAfterMs).toBeGreaterThanOrEqual(1000)
    expect((await limiter.consume({ clientId: 'c2', points: 1 }, rules)).allowed).toBe(true)
  })
})
