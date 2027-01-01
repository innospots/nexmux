import { afterEach, describe, expect, it, vi } from 'vitest'
import { InMemoryPolicyMetrics, RateLimitService, type GatewayRateLimitRule } from '../src/index.js'

afterEach(() => {
  vi.useRealTimers()
})

describe('RateLimitService', () => {
  it('allows up to the limit, rejects over limit and resets after the window', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2027-01-01T00:00:00Z'))
    const metrics = new InMemoryPolicyMetrics()
    const limiter = new RateLimitService(metrics)
    const rules: GatewayRateLimitRule[] = [
      { rateLimitRuleId: 'rule-rpm', name: 'default', status: 'ENABLED', limitType: 'RPM', limitValue: 2 }
    ]
    expect((await limiter.consume({ clientId: 'c1' }, rules)).allowed).toBe(true)
    const second = await limiter.consume({ clientId: 'c1' }, rules)
    expect(second.allowed).toBe(true)
    expect(second.remaining).toBe(0)
    const denied = await limiter.consume({ clientId: 'c1' }, rules)
    expect(denied).toMatchObject({
      allowed: false,
      code: 'NMX_RATE_LIMITED',
      ruleId: 'rule-rpm',
      limit: 2,
      remaining: 0
    })
    expect(denied.retryAfterMs).toBeGreaterThan(0)
    expect(metrics.get('nexmux_rate_limit_rejections_total', { rule: 'rule-rpm', type: 'RPM' })).toBe(1)

    vi.advanceTimersByTime(61_000)
    expect((await limiter.consume({ clientId: 'c1' }, rules)).allowed).toBe(true)
  })

  it('enforces the strictest of multiple rules and isolates clients/scopes', async () => {
    const limiter = new RateLimitService()
    const strictest: GatewayRateLimitRule[] = [
      { rateLimitRuleId: 'r-five', name: 'five', limitType: 'RPM', limitValue: 5 },
      { rateLimitRuleId: 'r-three', name: 'three', limitType: 'RPM', limitValue: 3 }
    ]
    expect((await limiter.consume({ clientId: 'c1' }, strictest)).allowed).toBe(true)
    expect((await limiter.consume({ clientId: 'c1' }, strictest)).allowed).toBe(true)
    expect((await limiter.consume({ clientId: 'c1' }, strictest)).allowed).toBe(true)
    const denied = await limiter.consume({ clientId: 'c1' }, strictest)
    expect(denied).toMatchObject({ allowed: false, code: 'NMX_RATE_LIMITED', ruleId: 'r-three' })
    expect((await limiter.consume({ clientId: 'c2' }, strictest)).allowed).toBe(true)

    const tpm: GatewayRateLimitRule[] = [{ rateLimitRuleId: 'r-tpm', name: 'tpm', limitType: 'TPM', limitValue: 100 }]
    expect((await limiter.consume({ clientId: 'c2', points: 60 }, tpm)).allowed).toBe(true)
    expect((await limiter.consume({ clientId: 'c2', points: 60 }, tpm)).allowed).toBe(false)

    const scoped: GatewayRateLimitRule[] = [
      { rateLimitRuleId: 'r-route', name: 'Route only', limitType: 'RPM', limitValue: 1, scope: 'ROUTE', routeIds: ['route-1'] }
    ]
    expect((await limiter.consume({ clientId: 'c3', routeId: 'route-2' }, scoped)).allowed).toBe(true)
    expect((await limiter.consume({ clientId: 'c3', routeId: 'route-2' }, scoped)).allowed).toBe(true)
    expect((await limiter.consume({ clientId: 'c3', routeId: 'route-1' }, scoped)).allowed).toBe(true)
    expect((await limiter.consume({ clientId: 'c3', routeId: 'route-1' }, scoped)).allowed).toBe(false)
  })

  it('uses burst capacity, skips disabled/concurrency rules and resets state', async () => {
    const limiter = new RateLimitService()
    const rules: GatewayRateLimitRule[] = [
      { rateLimitRuleId: 'burst', limitType: 'RPM', limitValue: 2, burst: 3 },
      { rateLimitRuleId: 'disabled', status: 'DISABLED', limitType: 'RPM', limitValue: 1 },
      { rateLimitRuleId: 'concurrency', limitType: 'CONCURRENCY', limitValue: 1 }
    ]
    expect((await limiter.consume({ clientId: 'c' }, rules)).allowed).toBe(true)
    expect((await limiter.consume({ clientId: 'c' }, rules)).allowed).toBe(true)
    expect((await limiter.consume({ clientId: 'c' }, rules)).allowed).toBe(true)
    expect((await limiter.consume({ clientId: 'c' }, rules)).allowed).toBe(false)
    limiter.reset()
    expect((await limiter.consume({ clientId: 'c' }, rules)).allowed).toBe(true)
  })
})
