import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MetricAggregateService, RequestLogService } from '@nexmux/nm-core'
import { ConsoleRuntime } from '../src/server/runtime/console-runtime.js'
import { ShortTtlCache } from '../src/server/runtime/short-cache.js'
import { StatsQueryService } from '../src/server/stats/service/stats-query.service.js'
import { createHarness, type ConsoleHarness } from './harness.js'

let h: ConsoleHarness

beforeEach(async () => {
  h = await createHarness()
})

afterEach(async () => {
  await h.cleanup()
})

const now = () => new Date('2027-01-01T12:00:00.000Z')
const rangeQuery = { start: '2026-12-30', end: '2027-01-01' }

function logInput(overrides: Record<string, unknown>) {
  return {
    requestId: `req_${Math.random().toString(36).slice(2, 10)}`,
    source: 'GATEWAY',
    clientId: 'clt_1',
    appKeyId: 'cak_1',
    routeCode: 'general',
    providerId: 'prv_1',
    providerModelId: 'pmd_1',
    modelFamily: 'openai:gpt',
    status: 'SUCCESS',
    httpStatus: 200,
    latencyMs: 100,
    ttftMs: 20,
    attempts: 1,
    failover: false,
    inputTokens: 100,
    outputTokens: 50,
    totalTokens: 150,
    cost: '0.001',
    billed: '0.002',
    usageJson: { cacheReadTokens: 10 },
    costJson: { standardCost: '0.0005' },
    traceJson: { attempts: [{ latencyMs: 80, outcome: 'success' }] },
    subjectJson: {
      clientCode: 'gw-1',
      clientName: 'Gateway 1',
      providerCode: 'openai',
      providerName: 'OpenAI',
      displayName: 'GPT-6',
      routeName: 'General'
    },
    ...overrides
  }
}

async function seedLogs(): Promise<void> {
  const logs = new RequestLogService(h.db)
  // 2026-12-30 (complete day): one success, one error on another model/provider/client.
  await logs.record(
    logInput({
      requestId: 'agg-a-1',
      requestedAt: new Date('2026-12-30T08:00:00.000Z'),
      completedAt: new Date('2026-12-30T08:00:01.000Z')
    })
  )
  await logs.record(
    logInput({
      requestId: 'agg-a-2',
      requestedAt: new Date('2026-12-30T09:00:00.000Z'),
      completedAt: new Date('2026-12-30T09:00:01.000Z'),
      clientId: 'clt_2',
      appKeyId: 'cak_2',
      providerId: 'prv_2',
      providerModelId: 'pmd_2',
      modelFamily: 'anthropic:claude',
      status: 'ERROR',
      httpStatus: 502,
      errorCode: 'NMX_UPSTREAM_ERROR',
      errorType: 'upstream',
      latencyMs: 300,
      ttftMs: null,
      attempts: 2,
      failover: true,
      inputTokens: 40,
      outputTokens: 0,
      totalTokens: 40,
      cost: null,
      billed: null,
      costJson: null,
      usageJson: null,
      traceJson: { attempts: [{ latencyMs: 280, outcome: 'error' }] },
      subjectJson: {
        clientCode: 'gw-2',
        clientName: 'Gateway 2',
        providerCode: 'anthropic',
        providerName: 'Anthropic',
        displayName: 'Claude',
        routeName: 'General'
      }
    })
  )
  // 2026-12-31 (complete day): two successes.
  await logs.record(
    logInput({
      requestId: 'agg-b-1',
      requestedAt: new Date('2026-12-31T10:00:00.000Z'),
      completedAt: new Date('2026-12-31T10:00:01.000Z'),
      cost: '0.004',
      billed: '0.008',
      inputTokens: 200,
      outputTokens: 100,
      totalTokens: 300,
      latencyMs: 200,
      ttftMs: 40
    })
  )
  await logs.record(
    logInput({
      requestId: 'agg-b-2',
      requestedAt: new Date('2026-12-31T11:00:00.000Z'),
      completedAt: new Date('2026-12-31T11:00:01.000Z'),
      clientId: 'clt_1',
      providerId: 'prv_1',
      providerModelId: 'pmd_1',
      modelFamily: 'openai:gpt',
      cost: '0.002',
      billed: '0.004',
      inputTokens: 50,
      outputTokens: 25,
      totalTokens: 75,
      latencyMs: 400,
      ttftMs: null
    })
  )
  // 2027-01-01 (current partial day): one success and one error.
  await logs.record(
    logInput({
      requestId: 'agg-c-1',
      requestedAt: new Date('2027-01-01T06:00:00.000Z'),
      completedAt: new Date('2027-01-01T06:00:01.000Z'),
      cost: '0.0015',
      billed: '0.003',
      inputTokens: 80,
      outputTokens: 40,
      totalTokens: 120,
      latencyMs: 120,
      ttftMs: 30
    })
  )
  await logs.record(
    logInput({
      requestId: 'agg-c-2',
      requestedAt: new Date('2027-01-01T07:00:00.000Z'),
      completedAt: new Date('2027-01-01T07:00:01.000Z'),
      status: 'ERROR',
      httpStatus: 503,
      errorCode: 'NMX_NO_AVAILABLE_MEMBER',
      errorType: 'server_error',
      latencyMs: 50,
      ttftMs: null,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      cost: null,
      billed: null,
      costJson: null,
      usageJson: null
    })
  )
}

function servicesOf() {
  const runtime = new ConsoleRuntime({
    db: h.db,
    settings: h.settings as never,
    audit: { record: async () => undefined } as never
  })
  return runtime.forActor('system')
}

describe('StatsQueryService aggregate read path', () => {
  it('backfills missing complete-day windows on demand and reads rolled-up days from nm_metric_aggregate', async () => {
    await seedLogs()
    const services = servicesOf()
    const stats = new StatsQueryService(services, { now })
    const aggregateRows = new MetricAggregateService(h.db)

    expect(await aggregateRows.list({ bucket: 'DAY' })).toHaveLength(0)

    const listAll = vi.spyOn(services.requestLog, 'listAll')
    const dashboard = await stats.dashboard(rangeQuery)
    expect(dashboard.range).toMatchObject({ start: '2026-12-30', end: '2027-01-01', days: 3 })
    // Backfill of 2026-12-30, 2026-12-31 + current-day log read (previous range days are all empty).
    const dayRows = await aggregateRows.list({ bucket: 'DAY' })
    const coveredDates = [...new Set(dayRows.filter((row) => row.dimensionType === 'TOTAL').map((row) => row.bucketStart.slice(0, 10)))]
    expect(coveredDates).toEqual(['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31'])
    const modelRows = dayRows.filter((row) => row.dimensionType === 'MODEL')
    expect([...new Set(modelRows.map((row) => row.dimensionKey))].sort()).toEqual(['anthropic:claude', 'openai:gpt'])
    expect(dayRows.some((row) => row.dimensionType === 'MODEL_PROVIDER')).toBe(true)
    expect(listAll).toHaveBeenCalled()

    // A range fully covered by DAY aggregates must not scan nm_request_log JSON again.
    listAll.mockClear()
    const modelUsage = await stats.modelUsage({ start: '2026-12-30', end: '2026-12-31' })
    expect(listAll).not.toHaveBeenCalled()
    expect(modelUsage.total).toBe(2)
    expect(modelUsage.summary).toMatchObject({ requestsText: '4', cost: '$0.01' })

    // Partial current day still reads request logs (only for that day).
    await stats.modelUsage({ start: '2027-01-01', end: '2027-01-01' })
    expect(listAll).toHaveBeenCalledTimes(1)
    const call = listAll.mock.calls[0]?.[0] as { from?: Date; to?: Date } | undefined
    expect(call?.from?.toISOString()).toBe('2027-01-01T00:00:00.000Z')
    expect(call?.to?.toISOString()).toBe('2027-01-01T23:59:59.999Z')
  })

  it('produces the same dashboard/usage/availability metrics from aggregates and raw logs', async () => {
    await seedLogs()
    const services = servicesOf()
    const stats = new StatsQueryService(services, { now })
    const dashboard = await stats.dashboard(rangeQuery)
    const modelUsage = await stats.modelUsage(rangeQuery)
    const providerUsage = await stats.providerUsage(rangeQuery)
    const clientUsage = await stats.clientUsage(rangeQuery)
    const availability = await stats.availability(rangeQuery)

    expect(dashboard.stats).toMatchObject({
      requests: '6',
      activeGateways: 2,
      tokens: '685',
      failures: '2',
      successRate: '66.7'
    })
    expect(availability.providers.map((row) => row.provider).sort()).toEqual(['Anthropic', 'OpenAI'])
    expect(availability.errors.map((row) => row.id)).toEqual(['agg-c-2', 'agg-a-2'])

    const rawServices = {
      ...services,
      metricAggregate: {
        list: async () => {
          throw new Error('aggregates disabled for raw-log parity check')
        }
      }
    } as unknown as typeof services
    const rawStats = new StatsQueryService(rawServices, { now })
    expect(await rawStats.dashboard(rangeQuery)).toEqual(dashboard)
    expect(await rawStats.modelUsage(rangeQuery)).toEqual(modelUsage)
    expect(await rawStats.providerUsage(rangeQuery)).toEqual(providerUsage)
    expect(await rawStats.clientUsage(rangeQuery)).toEqual(clientUsage)
    expect(await rawStats.availability(rangeQuery)).toEqual(availability)
  })

  it('caches aggregated stats briefly in-process and refreshes after the TTL', async () => {
    await seedLogs()
    let clock = 1_000
    const cache = new ShortTtlCache({ now: () => clock })
    const runtime = new ConsoleRuntime({
      db: h.db,
      settings: h.settings as never,
      audit: { record: async () => undefined } as never,
      cache
    })
    const services = runtime.forActor('system')
    const stats = new StatsQueryService(services, { now, cacheTtlMs: 10_000 })
    const listSpy = vi.spyOn(services.metricAggregate, 'list')
    const query = { start: '2026-12-30', end: '2026-12-31' }
    await stats.modelUsage(query)
    const firstCalls = listSpy.mock.calls.length
    expect(firstCalls).toBeGreaterThan(0)
    await stats.modelUsage(query)
    expect(listSpy.mock.calls.length).toBe(firstCalls)
    expect(cache.stats().hits).toBeGreaterThanOrEqual(1)
    clock += 10_001
    await stats.modelUsage(query)
    expect(listSpy.mock.calls.length).toBeGreaterThan(firstCalls)
  })
})
