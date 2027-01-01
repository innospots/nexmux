import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ClientService,
  LimitCounterService,
  QuotaCounterReconcileService,
  RequestLogService,
  StreamUsageAuditService,
  quotaCounterKey
} from '../src/index.js'
import { createTestCore, type TestCore } from './helpers.js'

let core: TestCore

beforeEach(async () => {
  core = await createTestCore()
})

afterEach(async () => {
  await core.cleanup()
})

const now = new Date('2027-01-01T12:00:00.000Z')
const earlier = new Date('2027-01-01T10:00:00.000Z')

async function seedClientWithQuotaRules() {
  const clients = new ClientService(core.db, 'admin')
  return clients.create({
    code: 'c-quota',
    name: 'Quota Client',
    config: {
      quotaRules: [
        {
          quotaRuleId: 'qr_total',
          name: 'total tokens',
          status: 'ENABLED',
          quotaType: 'TOTAL',
          metric: 'TOTAL_TOKEN',
          limitValue: 1000,
          mode: 'HARD'
        },
        {
          quotaRuleId: 'qr_day',
          name: 'daily requests',
          status: 'ENABLED',
          quotaType: 'PERIOD',
          metric: 'REQUEST',
          limitValue: 2,
          cycle: 'day',
          mode: 'HARD'
        },
        {
          quotaRuleId: 'qr_disabled',
          name: 'disabled rule',
          status: 'DISABLED',
          quotaType: 'TOTAL',
          metric: 'REQUEST',
          limitValue: 1,
          mode: 'HARD'
        }
      ]
    }
  })
}

describe('QuotaCounterReconcileService', () => {
  it('creates/repairs nm_limit_counter rows from request logs idempotently and supports dry-run', async () => {
    const client = await seedClientWithQuotaRules()
    const logs = new RequestLogService(core.db)
    await logs.record({
      requestId: 'r1',
      clientId: client.clientId,
      status: 'SUCCESS',
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      requestedAt: earlier,
      completedAt: earlier
    })
    await logs.record({
      requestId: 'r2',
      clientId: client.clientId,
      status: 'SUCCESS',
      inputTokens: 40,
      outputTokens: 10,
      totalTokens: 50,
      requestedAt: earlier,
      completedAt: earlier
    })
    const counters = new LimitCounterService(core.db)
    const totalKey = quotaCounterKey({
      ruleId: 'qr_total',
      clientId: client.clientId,
      metric: 'TOTAL_TOKEN',
      quotaType: 'TOTAL',
      at: now
    }).key
    const dayKey = quotaCounterKey({
      ruleId: 'qr_day',
      clientId: client.clientId,
      metric: 'REQUEST',
      quotaType: 'PERIOD',
      cycle: 'day',
      at: now
    }).key
    await counters.consume({ key: totalKey, delta: 5, windowMs: 60_000, now })

    const reconcile = new QuotaCounterReconcileService(core.db)
    const dry = await reconcile.run({ now, dryRun: true })
    expect(dry).toMatchObject({ dryRun: true, checked: 2 })
    expect(dry.repaired).toBe(2)
    expect(dry.items.map((item) => item.action)).toEqual(['would_repair', 'would_repair'])
    expect(await counters.used(totalKey)).toBe('5')
    expect(await counters.used(dayKey)).toBe('0')

    const first = await reconcile.run({ now })
    expect(first).toMatchObject({ checked: 2, repaired: 2, created: 1, updated: 1 })
    expect(await counters.used(totalKey)).toBe('200')
    expect(await counters.used(dayKey)).toBe('2')

    const second = await reconcile.run({ now })
    expect(second).toMatchObject({ checked: 2, repaired: 0, created: 0, updated: 0, unchanged: 2 })
    expect(second.items).toEqual([])

    const nextDay = new Date('2027-01-02T00:10:00.000Z')
    await logs.record({
      requestId: 'r3',
      clientId: client.clientId,
      status: 'SUCCESS',
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      requestedAt: nextDay,
      completedAt: nextDay
    })
    const nextDayKey = quotaCounterKey({
      ruleId: 'qr_day',
      clientId: client.clientId,
      metric: 'REQUEST',
      quotaType: 'PERIOD',
      cycle: 'day',
      at: nextDay
    }).key
    const next = await reconcile.run({ now: nextDay })
    expect(await counters.used(totalKey)).toBe('215')
    expect(await counters.used(nextDayKey)).toBe('1')
    expect(next.created).toBe(1)
    expect(next.updated).toBe(1)
  })
})

describe('StreamUsageAuditService', () => {
  it('counts streaming requests with missing or estimated usage and exposes samples', async () => {
    const logs = new RequestLogService(core.db)
    await logs.record({
      requestId: 'stream-missing',
      clientId: 'clt_1',
      status: 'SUCCESS',
      stream: true,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      priced: false,
      requestedAt: earlier,
      completedAt: earlier
    })
    await logs.record({
      requestId: 'stream-estimated',
      clientId: 'clt_1',
      status: 'SUCCESS',
      stream: true,
      inputTokens: 6,
      outputTokens: 4,
      totalTokens: 10,
      priced: true,
      usageJson: { usageSource: 'ESTIMATED' },
      requestedAt: new Date(earlier.getTime() + 1000),
      completedAt: earlier
    })
    await logs.record({
      requestId: 'stream-ok',
      clientId: 'clt_1',
      status: 'SUCCESS',
      stream: true,
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      priced: true,
      requestedAt: new Date(earlier.getTime() + 2000),
      completedAt: earlier
    })
    await logs.record({
      requestId: 'non-stream-missing',
      clientId: 'clt_1',
      status: 'SUCCESS',
      stream: false,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      requestedAt: new Date(earlier.getTime() + 3000),
      completedAt: earlier
    })
    const audit = new StreamUsageAuditService(core.db)
    const result = await audit.run({ now })
    expect(result).toMatchObject({
      totalStreamRequests: 3,
      missingUsage: 1,
      estimatedUsage: 1,
      unpricedStreamRequests: 1
    })
    expect(result.samples).toEqual(['stream-missing'])
    expect(result.at).toBe(now.toISOString())
  })
})
