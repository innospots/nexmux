import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  AlertService,
  CostReconciliationService,
  CredentialCipher,
  DetailLogCleanupService,
  DetailLogStore,
  LimitCounterService,
  PluginInstanceService,
  RequestLogService,
  RollupService
} from '../src/index.js'
import { createTestCore, type TestCore } from './helpers.js'

let core: TestCore

beforeEach(async () => {
  core = await createTestCore()
})

afterEach(async () => {
  await core.cleanup()
})

const now = new Date('2027-01-01T12:00:30.000Z')
const cipher = new CredentialCipher(Buffer.alloc(32, 5))

function logInput(overrides: Record<string, unknown> = {}) {
  return {
    requestId: `req_${Math.random().toString(36).slice(2, 10)}`,
    source: 'GATEWAY',
    clientId: 'clt_1',
    routeCode: 'general',
    providerId: 'prv_1',
    providerModelId: 'pmd_1',
    modelFamily: 'openai:gpt',
    status: 'SUCCESS',
    httpStatus: 200,
    latencyMs: 100,
    ttftMs: 30,
    attempts: 1,
    failover: false,
    inputTokens: 100,
    outputTokens: 50,
    totalTokens: 150,
    requestedAt: now,
    completedAt: now,
    ...overrides
  }
}

describe('detail logs and maintenance', () => {
  it('writes/reads detail logs, cleans expired files and request logs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexmux-detail-'))
    try {
      const store = new DetailLogStore(dir)
      const ref = await store.write({ requestId: 'req/1', prompt: { text: 'hi' }, response: 'ok', at: now })
      expect(ref.path).toContain('2027-01-01')
      const read = await store.read(ref as unknown as Record<string, unknown>)
      expect(read).toMatchObject({ requestId: 'req/1', response: 'ok' })
      expect(await store.read({ type: 'local', path: '../escape.json' })).toBeNull()

      const old = new Date('2026-11-20T00:00:00.000Z')
      await store.write({ requestId: 'old', prompt: null, response: 'old', at: old })
      const logs = new RequestLogService(core.db)
      await logs.record(logInput({ requestId: 'old-log', requestedAt: old, completedAt: old }))
      await logs.record(logInput({ requestId: 'new-log', requestedAt: now, completedAt: now }))

      const counters = new (await import('../src/index.js')).LimitCounterService(core.db)
      await counters.consume({ key: 'expired-counter', delta: 1, windowMs: 1000, now: old })
      const plugins = new PluginInstanceService(core.db, cipher)
      await plugins.ensureInstalled({ pluginId: 'oauth-plugin', pluginVersion: '1.0.0' })
      await plugins.authorize('oauth-plugin', {
        auth: { method: 'oauth2', pendingAuth: { state: 's1', expiresAt: old.toISOString() } }
      })

      const cleanup = new DetailLogCleanupService(core.db, store)
      const result = await cleanup.run({ detailRetentionDays: 7, logRetentionDays: 30, now })
      expect(result.detailsRemoved).toBeGreaterThanOrEqual(1)
      expect(result.requestLogsRemoved).toBe(1)
      expect(result.limitCountersRemoved).toBe(1)
      expect(result.pendingAuthCleared).toBe(1)
      expect((await plugins.get('oauth-plugin'))?.auth).toMatchObject({ method: 'oauth2' })
      expect((await plugins.get('oauth-plugin'))?.auth).not.toHaveProperty('pendingAuth')
      expect(await store.read({ type: 'local', path: ref.path })).not.toBeNull()
      expect(await logs.count()).toBe(1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('upserts an existing request log by requestId without updating the immutable requestId field', async () => {
    const logs = new RequestLogService(core.db)
    await logs.record(logInput({ requestId: 'upsert-1', status: 'PENDING', totalTokens: 10 }))
    const updated = await logs.record(
      logInput({ requestId: 'upsert-1', status: 'SUCCESS', httpStatus: 200, totalTokens: 165, cost: '0.0015' })
    )
    expect(updated).toMatchObject({ requestId: 'upsert-1', status: 'SUCCESS', totalTokens: 165 })
    expect(await logs.count()).toBe(1)
    expect(await logs.getByIdOrRequestId('upsert-1')).toMatchObject({ status: 'SUCCESS', totalTokens: 165 })
  })

  it('rolls request logs into idempotent metric aggregates per dimension', async () => {
    const logs = new RequestLogService(core.db)
    await logs.record(logInput({ requestId: 'r1', cost: '0.001', billed: '0.002', latencyMs: 100, ttftMs: 20 }))
    await logs.record(logInput({ requestId: 'r2', status: 'ERROR', httpStatus: 502, cost: null, failover: true, inputTokens: 10, outputTokens: 0, totalTokens: 10, latencyMs: 300 }))
    await logs.record(logInput({ requestId: 'r3', clientId: 'clt_2', routeCode: 'other', providerId: 'prv_2', modelFamily: 'anthropic:claude', latencyMs: 200, inputTokens: 50, outputTokens: 25, totalTokens: 75 }))

    const rollup = new RollupService(core.db)
    const first = await rollup.rollupWindow({ bucket: 'MINUTE', bucketStart: now })
    expect(first.requests).toBe(3)
    const total = (await rollup.rollupWindow({ bucket: 'MINUTE', bucketStart: now })).aggregates
    expect(total).toBeGreaterThan(0)

    const { MetricAggregateService } = await import('../src/index.js')
    const aggregates = await new MetricAggregateService(core.db).list({ bucket: 'MINUTE', dimensionType: 'TOTAL' })
    expect(aggregates).toHaveLength(1)
    expect(aggregates[0]!.metrics).toMatchObject({
      schemaVersion: 2,
      requests: 3,
      success: 2,
      errors: 1,
      failovers: 1,
      totalTokens: 235,
      cost: '0.001',
      billed: '0.002',
      latencyCount: 3,
      ttftCount: 3,
      attempts: 3,
      appKeys: []
    })
    const routes = await new MetricAggregateService(core.db).list({ bucket: 'MINUTE', dimensionType: 'ROUTE' })
    expect(routes.map((row) => row.dimensionKey).sort()).toEqual(['general', 'other'])
    const clients = await new MetricAggregateService(core.db).list({ bucket: 'MINUTE', dimensionType: 'CLIENT' })
    expect(clients.map((row) => row.dimensionKey).sort()).toEqual(['clt_1', 'clt_2'])
    const models = await new MetricAggregateService(core.db).list({ bucket: 'MINUTE', dimensionType: 'MODEL_PROVIDER' })
    expect(models.map((row) => row.dimensionKey).sort()).toEqual(['anthropic:claude@prv_2', 'openai:gpt@prv_1'])
    expect(models.find((row) => row.dimensionKey === 'openai:gpt@prv_1')?.metrics).toMatchObject({
      labels: { modelKey: 'openai:gpt', providerKey: 'prv_1' },
      latencySum: 400,
      latencyCount: 2
    })
    const recent = await rollup.rollupRecent({ bucket: 'MINUTE', at: new Date(now.getTime() + 60_000), lookbackBuckets: 1 })
    expect(recent[0]!.bucketStart).toBe(new Date(now.getTime() - (now.getTime() % 60_000)).toISOString())

    // Empty windows persist a TOTAL marker so coverage checks do not recompute them forever.
    const empty = await rollup.rollupWindow({ bucket: 'MINUTE', bucketStart: new Date('2027-01-01T13:00:00Z') })
    expect(empty).toMatchObject({ requests: 0, aggregates: 1 })
    const dayFrom = new Date('2027-01-01T00:00:00Z')
    const dayTo = new Date('2027-01-02T00:00:00Z')
    expect((await rollup.missingBuckets({ bucket: 'DAY', from: dayFrom, to: dayTo })).map((date) => date.toISOString())).toEqual([
      '2027-01-01T00:00:00.000Z',
      '2027-01-02T00:00:00.000Z'
    ])
    const backfilled = await rollup.backfillMissing({ bucket: 'DAY', from: dayFrom, to: dayTo })
    expect(backfilled.map((item) => item.bucketStart)).toEqual(['2027-01-01T00:00:00.000Z', '2027-01-02T00:00:00.000Z'])
    expect(backfilled[0]!.requests).toBe(3)
    expect(backfilled[1]!.requests).toBe(0)
    expect(await rollup.backfillMissing({ bucket: 'DAY', from: dayFrom, to: dayTo })).toHaveLength(0)
    const dayTotals = await new MetricAggregateService(core.db).list({ bucket: 'DAY', dimensionType: 'TOTAL' })
    expect(dayTotals).toHaveLength(2)
    expect(dayTotals[0]!.metrics).toMatchObject({ requests: 3, latencySum: 600, latencyCount: 3, attempts: 3 })
  })

  it('reconciles stored costs against their frozen pricing snapshots', async () => {
    const logs = new RequestLogService(core.db)
    const costBook = { tiers: [{ upto: null, input: '2', output: '8', cacheRead: null, cacheWrite: null }], timeRules: [], currency: 'USD' }
    const sellBook = { tiers: [{ upto: null, input: '4', output: '16', cacheRead: null, cacheWrite: null }], timeRules: [], currency: 'USD' }
    const costDetail = { costRate: '1', pricingSnapshot: { costBook, sellBook } }
    await logs.record(
      logInput({
        requestId: 'priced-ok',
        priced: true,
        cost: '0.00060000',
        billed: '0.00120000',
        currency: 'USD',
        costJson: costDetail,
        usageJson: { inputTokens: 100, outputTokens: 50, totalTokens: 150 }
      })
    )
    await logs.record(
      logInput({
        requestId: 'priced-bad',
        priced: true,
        cost: '9.9',
        billed: '0.00120000',
        currency: 'USD',
        costJson: costDetail,
        usageJson: { inputTokens: 100, outputTokens: 50, totalTokens: 150 }
      })
    )
    await logs.record(logInput({ requestId: 'unpriced', priced: false }))
    const result = await new CostReconciliationService(core.db).run()
    expect(result).toMatchObject({ checked: 2, unpriced: 1, mismatches: 1 })
    expect(result.items[0]).toMatchObject({
      requestId: 'priced-bad',
      expectedCost: '0.00060000',
      actualCost: '9.90000000',
      expectedBilled: '0.00120000'
    })
    expect(result.totalBilled).toBe('0.00240000')
  })
})

describe('plugin instances', () => {
  const cipher = new CredentialCipher(Buffer.alloc(32, 5))

  it('tracks installed/configured/authorized state, encrypts secrets and masks views', async () => {
    const service = new PluginInstanceService(core.db, cipher)
    const installed = await service.ensureInstalled({ pluginId: 'default-providers', pluginVersion: '0.1.0', artifactDigest: 'sha256:abc' })
    expect(installed).toMatchObject({ pluginId: 'default-providers', status: 'INSTALLED', secretKeys: [] })

    const configured = await service.setup('default-providers', {
      config: { region: 'global' },
      secrets: { apiKey: 'sk-plugin-secret-1234' },
      actorId: 'admin'
    })
    expect(configured).toMatchObject({ status: 'CONFIGURED', config: { region: 'global' }, secretKeys: ['apiKey'] })
    expect(JSON.stringify(configured)).not.toContain('sk-plugin-secret-1234')
    const rows = (await core.db.raw.em.getConnection().execute('select * from nm_plugin_instance')) as Array<Record<string, unknown>>
    expect(JSON.stringify(rows)).not.toContain('sk-plugin-secret-1234')
    expect(await service.resolveSecrets('default-providers')).toEqual({ apiKey: 'sk-plugin-secret-1234' })

    const authorized = await service.authorize('default-providers', {
      auth: { method: 'apiKey', authorizedAt: now.toISOString() },
      secrets: { accessToken: 'token-secret-5678' },
      actorId: 'admin'
    })
    expect(authorized).toMatchObject({ status: 'AUTHORIZED', auth: { method: 'apiKey' } })
    expect(authorized.secretKeys.sort()).toEqual(['accessToken', 'apiKey'])
    expect(await service.resolveSecrets('default-providers')).toEqual({
      apiKey: 'sk-plugin-secret-1234',
      accessToken: 'token-secret-5678'
    })

    const errored = await service.recordError('default-providers', 'manifest mismatch')
    expect(errored).toMatchObject({ status: 'ERROR', lastError: 'manifest mismatch' })
    const disabled = await service.setStatus('default-providers', 'DISABLED', { actorId: 'ops-user' })
    expect(disabled).toMatchObject({ status: 'DISABLED' })
    const statusRows = (await core.db.raw.em.getConnection().execute('select status, updated_by from nm_plugin_instance')) as Array<Record<string, unknown>>
    expect(statusRows).toEqual([expect.objectContaining({ status: 'DISABLED', updated_by: 'ops-user' })])
    expect(await service.list()).toHaveLength(1)
    expect(await service.deleteByPlugin('default-providers')).toBe(1)
    expect(await service.get('default-providers')).toBeNull()
  })
})

describe('alerting', () => {
  it('evaluates threshold rules, creates firing events and resolves them', async () => {
    const logs = new RequestLogService(core.db)
    await logs.record(logInput({ requestId: 'a-ok', requestedAt: now, completedAt: now }))
    await logs.record(logInput({ requestId: 'a-err', status: 'ERROR', httpStatus: 500, requestedAt: now, completedAt: now }))
    const alerts = new AlertService(core.db, 'admin')
    const rule = await alerts.createRule({
      name: 'High error rate',
      metric: 'ERROR_RATE',
      operator: 'gt',
      threshold: 40,
      windowSeconds: 300,
      severity: 'CRITICAL',
      dimension: { routeCode: 'general' }
    })
    expect(rule).toMatchObject({ name: 'High error rate', enabled: true })
    const firing = await alerts.evaluate(now)
    expect(firing.evaluated).toBe(1)
    expect(firing.firing).toHaveLength(1)
    expect(Number(firing.firing[0]!.value)).toBeCloseTo(50, 5)
    expect(firing.firing[0]).toMatchObject({ status: 'FIRING', alertRuleId: rule.alertRuleId, threshold: '40' })

    // Re-evaluating while still firing updates the same open event.
    const again = await alerts.evaluate(now)
    expect(again.firing).toHaveLength(1)
    expect(again.firing[0]!.alertEventId).toBe(firing.firing[0]!.alertEventId)

    const resolved = await alerts.evaluate(new Date(now.getTime() + 301_000))
    expect(resolved.resolved).toHaveLength(1)
    expect(resolved.resolved[0]).toMatchObject({ status: 'RESOLVED', alertEventId: firing.firing[0]!.alertEventId })
    expect((await alerts.listEvents({ status: 'RESOLVED' })).total).toBe(1)

    const updated = await alerts.updateRule(rule.alertRuleId, { enabled: false })
    expect(updated.enabled).toBe(false)
    expect((await alerts.evaluate(now)).evaluated).toBe(0)
    expect(await alerts.deleteRule(rule.alertRuleId)).toBe(true)
  })
})

describe('limit counters', () => {
  it('atomically accumulates usage, enforces limits, resets windows and cleans up', async () => {
    const counters = new LimitCounterService(core.db)
    const first = await counters.consume({ key: 'rl:client1', delta: 1, windowMs: 60_000, limit: 3, now })
    expect(first).toMatchObject({ allowed: true, used: '1', reset: true })
    await counters.consume({ key: 'rl:client1', delta: 1, windowMs: 60_000, limit: 3, now })
    const third = await counters.consume({ key: 'rl:client1', delta: 1, windowMs: 60_000, limit: 3, now })
    expect(third).toMatchObject({ allowed: true, used: '3', reset: false })
    const fourth = await counters.consume({ key: 'rl:client1', delta: 1, windowMs: 60_000, limit: 3, now })
    expect(fourth).toMatchObject({ allowed: false, used: '4' })

    const reset = await counters.consume({ key: 'rl:client1', delta: 2, windowMs: 60_000, limit: 3, now: new Date(now.getTime() + 61_000) })
    expect(reset).toMatchObject({ allowed: true, used: '2', reset: true })

    const concurrent = await Promise.all(
      Array.from({ length: 10 }, () => counters.consume({ key: 'rl:client2', delta: 1, windowMs: 60_000, limit: 100, now }))
    )
    expect(concurrent.every((result) => result.allowed)).toBe(true)
    expect(await counters.used('rl:client2')).toBe('10')
    const cleaned = await counters.cleanupExpired(new Date(now.getTime() + 600_000))
    expect(cleaned).toBeGreaterThanOrEqual(1)
    expect(await counters.used('rl:client1')).toBe('0')
  })
})
