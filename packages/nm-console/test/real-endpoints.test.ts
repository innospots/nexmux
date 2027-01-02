import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LatencyHistogram, RequestLogService } from '@nexmux/nm-core'
import { createHarness, type ConsoleHarness } from './harness.js'

let h: ConsoleHarness

beforeEach(async () => {
  h = await createHarness()
})

afterEach(async () => {
  await h.cleanup()
})

const tier = [{ upto: null, input: '2', output: '8', cacheRead: null, cacheWrite: null }]

async function seedProviderAndModel(): Promise<{ modelId: string }> {
  const created = await h.call({
    method: 'POST',
    path: '/api/d/ops/provider-create',
    body: {
      displayName: 'OpenAI',
      providerCode: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      defaultProtocol: 'openai-chat',
      apiKey: 'sk-super-secret-123456',
      models: ['gpt-4o-mini']
    }
  })
  const provider = created.result as {
    code: string
    maskedKey: string
    keyStatus: string
    available: boolean
    models?: Array<{ providerModelId: string; upstreamModelId: string }>
  }
  expect(provider).toMatchObject({
    code: 'openai',
    keyStatus: 'configured',
    available: true
  })
  expect(provider.maskedKey).not.toContain('sk-super-secret-123456')
  const detail = await h.call({ method: 'GET', path: '/api/d/providers/openai' })
  const detailRecord = detail.result as { models?: Array<{ providerModelId: string }> }
  const modelId = detailRecord.models?.[0]?.providerModelId ?? ''
  expect(modelId).toMatch(/^pmd_/)
  return { modelId }
}

describe('real provider and pricing endpoints', () => {
  it('creates providers, masks credentials, blocks referenced deletes and stores ciphertext only', async () => {
    const { modelId } = await seedProviderAndModel()
    const list = await h.call({ method: 'GET', path: '/api/d/providers' })
    const body = list.result as { items: Array<{ code: string; maskedKey: string; modelCount: number }>; total: number }
    expect(body.total).toBe(1)
    expect(body.items[0]).toMatchObject({ code: 'openai', modelCount: 1 })
    expect(JSON.stringify(body)).not.toContain('sk-super-secret-123456')

    const rows = (await h.db.raw.em.getConnection().execute('select * from nm_provider_credential')) as Array<Record<string, unknown>>
    expect(rows).toHaveLength(1)
    expect(JSON.stringify(rows)).not.toContain('sk-super-secret-123456')
    expect(String(rows[0]!.secret_cipher ?? rows[0]!.secretCipher)).not.toContain('sk-super-secret-123456')

    await expect(
      h.call({ method: 'POST', path: '/api/d/ops/provider-delete', query: { code: 'openai' } })
    ).rejects.toSatisfy((error: unknown) => {
      const code = (error as { status?: { code?: string } })?.status?.code ?? ''
      return typeof code === 'string' && code.includes('PROVIDER')
    })
    expect(modelId).toMatch(/^pmd_/)

    const modelList = await h.call({ method: 'GET', path: '/api/d/models' })
    const models = modelList.result as { items: Array<{ code: string; providerCode: string }> }
    expect(models.items.some((item) => item.providerCode === 'openai')).toBe(true)

    const options = await h.call({ method: 'GET', path: '/api/d/provider-options' })
    expect((options.result as { items: unknown[] }).items.length).toBe(1)
  })

  it('manages price books, model catalog entries and version activation', async () => {
    const { modelId } = await seedProviderAndModel()
    const created = await h.call({
      method: 'POST',
      path: '/api/d/price-books',
      body: { code: 'cost-openai', name: 'OpenAI 成本', purpose: 'COST', currency: 'USD', tiers: tier }
    })
    expect(created.result).toMatchObject({ code: 'cost-openai', version: 1, status: 'DRAFT' })
    const sell = await h.call({
      method: 'POST',
      path: '/api/d/price-books',
      body: { code: 'sell-openai', name: 'OpenAI 售价', purpose: 'SELL', currency: 'USD', tiers: [{ upto: null, input: '3', output: '12', cacheRead: null, cacheWrite: null }] }
    })
    expect(sell.result).toMatchObject({ code: 'sell-openai', purpose: 'SELL' })

    const version = await h.call({
      method: 'POST',
      path: '/api/d/price-books/cost-openai/versions',
      body: {
        tiers: [{ upto: null, input: '1.5', output: '6', cacheRead: null, cacheWrite: null }],
        timeRules: [{ days: ['MON'], start: '22:00', end: '06:00', multiplier: '0.8' }]
      }
    })
    const versionVo = version.result as { version: number; status: string }
    expect(versionVo.version).toBe(2)
    expect(versionVo.status).toBe('DRAFT')

    const activated = await h.call({ method: 'POST', path: `/api/d/price-books/cost-openai/versions/${versionVo.version}/activate` })
    expect((activated.result as { version: number; status: string })).toMatchObject({ version: 2, status: 'ACTIVE' })

    const detail = await h.call({ method: 'GET', path: '/api/d/price-books/cost-openai' })
    const detailBody = detail.result as { active: { version: number }; versions: unknown[] }
    expect(detailBody.active.version).toBe(2)
    expect(detailBody.versions.length).toBe(2)

    const catalog = await h.call({ method: 'GET', path: '/api/d/model-catalog' })
    const catalogBody = catalog.result as { items: Array<{ providerModelId: string }> }
    expect(JSON.stringify(catalogBody)).toContain(modelId)

    const archived = await h.call({ method: 'POST', path: '/api/d/price-books/cost-openai/versions/1/archive' })
    expect((archived.result as { status: string }).status).toBe('ARCHIVED')

    const modelSaved = await h.call({
      method: 'POST',
      path: '/api/d/ops/model-save',
      query: { code: 'openai~gpt-4o-mini' },
      body: { costPriceBookCode: 'cost-openai', costRate: '1.25' }
    })
    expect(modelSaved.result).toMatchObject({
      costPriceBookCode: 'cost-openai',
      costRate: '1.25',
      currency: 'USD',
      priceVersion: '2'
    })
    const modelRecord = modelSaved.result as {
      pricingSummary: string
      tiers: Array<{ input: number; output: number }>
      timeMultipliers: Array<{ days: string; start: string; end: string; rate: number }>
      priceVersions: Array<{ version: string; current: boolean; summary: string }>
      suppliers: Array<{ providerModelId: string; costPriceBookCode: string | null; costRateValue: number }>
    }
    expect(modelRecord.pricingSummary).toContain('cost-openai')
    expect(modelRecord.pricingSummary).toContain('1.5/6')
    expect(modelRecord.tiers).toEqual([{ upto: null, input: 1.5, output: 6, cacheRead: null, cacheWrite: null }])
    expect(modelRecord.timeMultipliers).toMatchObject([{ days: '周一', start: '22:00', end: '06:00', rate: 0.8 }])
    expect(modelRecord.priceVersions.map((item) => item.version)).toEqual(['2', '1'])
    expect(modelRecord.priceVersions[0]).toMatchObject({ current: true })
    expect(modelRecord.suppliers[0]).toMatchObject({ costPriceBookCode: 'cost-openai', costRateValue: 1.25 })
  })

  it('adds, updates and removes provider model bindings on a model family', async () => {
    await seedProviderAndModel()
    await h.call({
      method: 'POST',
      path: '/api/d/ops/provider-create',
      body: {
        displayName: 'Anthropic',
        providerCode: 'anthropic',
        baseUrl: 'https://api.anthropic.com/v1',
        defaultProtocol: 'anthropic-messages',
        apiKey: 'sk-ant-secret-123456'
      }
    })
    await h.call({
      method: 'POST',
      path: '/api/d/price-books',
      body: { code: 'cost-alt', purpose: 'COST', currency: 'USD', tiers: tier }
    })
    const added = await h.call({
      method: 'POST',
      path: '/api/d/models/openai~gpt-4o-mini/suppliers',
      body: {
        providerCode: 'anthropic',
        upstreamModelId: 'claude-sonnet',
        displayName: 'Claude Sonnet',
        contextWindow: 200000,
        maxOutput: 8192,
        enabled: true,
        costPriceBookCode: 'cost-alt',
        costRate: '0.9'
      }
    })
    const addedRecord = added.result as {
      suppliers: Array<{ providerModelId: string; providerCode: string; upstreamModelId: string; costPriceBookCode: string | null; costRateValue: number; contextWindow: number | null }>
    }
    expect(addedRecord.suppliers).toHaveLength(2)
    const supplier = addedRecord.suppliers.find((item) => item.providerCode === 'anthropic')!
    expect(supplier).toMatchObject({
      upstreamModelId: 'claude-sonnet',
      costPriceBookCode: 'cost-alt',
      costRateValue: 0.9,
      contextWindow: 200000
    })

    const updated = await h.call({
      method: 'PUT',
      path: `/api/d/models/openai~gpt-4o-mini/suppliers/${supplier.providerModelId}`,
      body: { displayName: 'Claude Sonnet 4', contextWindow: 256000, costRate: '1.1', enabled: false }
    })
    const updatedSupplier = (updated.result as { suppliers: Array<Record<string, unknown>> }).suppliers.find(
      (item) => item.providerModelId === supplier.providerModelId
    )!
    expect(updatedSupplier).toMatchObject({ displayName: 'Claude Sonnet 4', contextWindow: 256000, costRateValue: 1.1, status: 'disabled' })

    const removed = await h.call({
      method: 'DELETE',
      path: `/api/d/models/openai~gpt-4o-mini/suppliers/${supplier.providerModelId}`
    })
    expect(removed.result).toEqual({ ok: true })
    const after = await h.call({ method: 'GET', path: '/api/d/models/openai~gpt-4o-mini' })
    expect((after.result as { suppliers: unknown[] }).suppliers).toHaveLength(1)
  })
})

describe('real route endpoints', () => {
  it('creates, publishes, versions, simulates and rolls back routes with snapshot invalidation', async () => {
    const { modelId } = await seedProviderAndModel()
    await h.call({
      method: 'POST',
      path: '/api/d/price-books',
      body: { code: 'sell-openai', purpose: 'SELL', currency: 'USD', tiers: tier }
    })
    const before = await h.call({ method: 'GET', path: '/api/internal/config/snapshot' })
    const etagBefore = (before.result as { headers: Record<string, string> }).headers.ETag

    const created = await h.call({
      method: 'POST',
      path: '/api/d/routes',
      body: {
        routeCode: 'general',
        displayName: '通用对话',
        alias: 'general',
        candidates: [{ providerModelId: modelId, modelCode: 'openai~gpt-4o-mini', weight: 100, priority: 'P0' }],
        sellPriceBookCode: 'sell-openai'
      }
    })
    const route = created.result as { code: string; status: string }
    expect(route).toMatchObject({ code: 'general', status: 'draft' })

    const afterCreate = await h.call({ method: 'GET', path: '/api/internal/config/snapshot' })
    const etagAfterCreate = (afterCreate.result as { headers: Record<string, string> }).headers.ETag
    expect(etagAfterCreate).not.toBe(etagBefore)

    const published = await h.call({
      method: 'POST',
      path: '/api/d/routes/general/publish',
      body: { summary: 'first release' }
    })
    expect((published.result as { status: string; version?: number }).status).toBe('enabled')

    const versions = await h.call({ method: 'GET', path: '/api/d/routes/general/versions' })
    const versionList = versions.result as { items: Array<{ version: number }>; total: number }
    expect(versionList.total).toBe(1)
    expect(versionList.items[0]?.version).toBe('v1')

    const simulated = await h.call({ method: 'POST', path: '/api/d/routes/general/simulate' })
    const simulation = simulated.result as { status: number; modelCode: string; candidates: unknown[] }
    expect(simulation.status).toBe(200)
    expect(simulation.modelCode).toBe('openai~gpt-4o-mini')
    expect(simulation.candidates.length).toBe(1)

    const updated = await h.call({
      method: 'PUT',
      path: '/api/d/routes/general',
      body: {
        displayName: '通用对话 v2',
        candidates: [{ providerModelId: modelId, modelCode: 'openai~gpt-4o-mini', weight: 100, priority: 'P0' }],
        sellPriceBookCode: 'sell-openai'
      }
    })
    expect((updated.result as { name: string }).name).toBe('通用对话 v2')
    await h.call({ method: 'POST', path: '/api/d/routes/general/publish', body: { summary: 'second release' } })
    const versions2 = await h.call({ method: 'GET', path: '/api/d/routes/general/versions' })
    expect((versions2.result as { total: number }).total).toBe(2)

    const rolledBack = await h.call({
      method: 'POST',
      path: '/api/d/routes/general/rollback',
      body: { version: 1, summary: 'rollback to v1' }
    })
    expect((rolledBack.result as { name: string }).name).toBe('通用对话')

    const templates = await h.call({ method: 'GET', path: '/api/d/route-templates' })
    expect(Array.isArray((templates.result as { items: unknown[] }).items)).toBe(true)
  })
})

describe('real access endpoints', () => {
  it('issues one-time AppKeys, rotates them, stores only hashes and enforces route grants', async () => {
    const { modelId } = await seedProviderAndModel()
    await h.call({ method: 'POST', path: '/api/d/routes', body: { routeCode: 'general', displayName: '通用', alias: 'general', candidates: [{ providerModelId: modelId, modelCode: 'openai~gpt-4o-mini', weight: 100, priority: 'P0' }] } })
    await h.call({ method: 'POST', path: '/api/d/routes/general/publish', body: {} })

    const created = await h.call({
      method: 'POST',
      path: '/api/d/clients',
      body: { clientCode: 'gw-main', displayName: '主网关', routeIds: ['general'], quotaSpec: { dailyTokens: 100000 }, rateLimitSpec: { rpm: 60 } }
    })
    const createBody = created.result as { client: { code: string; status: string; authRoutes: Array<{ code: string }> }; appKeyPlaintext: string }
    expect(createBody.client.code).toBe('gw-main')
    expect(createBody.client.authRoutes.map((route) => route.code)).toContain('general')
    const firstSecret = createBody.appKeyPlaintext
    expect(firstSecret.length).toBeGreaterThan(16)
    const clientDetail = await h.call({
      method: 'GET',
      path: '/api/d/clients/gw-main',
      headers: { host: '127.0.0.1:8082' }
    })
    expect((clientDetail.result as { entryUrl: string }).entryUrl).toBe('http://127.0.0.1:8082/gw/gw-main/v1')
    await h.settings.set({ key: 'nexmux.service.publicBaseUrl', value: 'https://api.example.com/' })
    const configuredDetail = await h.call({ method: 'GET', path: '/api/d/clients/gw-main' })
    expect((configuredDetail.result as { entryUrl: string }).entryUrl).toBe('https://api.example.com/gw/gw-main/v1')
    await h.settings.set({ key: 'nexmux.service.publicBaseUrl', value: '' })
    await h.call({
      method: 'POST',
      path: '/api/d/price-books',
      body: { code: 'sell-credit-gw', purpose: 'SELL', pricingUnit: 'CREDIT', tiers: [{ upto: null, input: '1000', output: '200', cacheRead: null, cacheWrite: null }] }
    })
    const policySaved = await h.call({
      method: 'PUT',
      path: '/api/d/clients/gw-main',
      body: { billingPolicy: { sellPriceBookCode: 'sell-credit-gw', billingMultiplier: '0.8' } }
    })
    expect(policySaved.result).toMatchObject({
      billingPolicy: { sellPriceBookCode: 'sell-credit-gw', billingMultiplier: '0.8' }
    })
    await expect(
      h.call({
        method: 'PUT',
        path: '/api/d/clients/gw-main',
        body: { billingPolicy: { sellPriceBookCode: 'sell-credit-gw', billingMultiplier: '0' } }
      })
    ).rejects.toBeTruthy()
    await expect(
      h.call({
        method: 'PUT',
        path: '/api/d/clients/gw-main',
        body: { billingPolicy: { sellPriceBookCode: 'missing-book', billingMultiplier: '1' } }
      })
    ).rejects.toBeTruthy()

    const list = await h.call({ method: 'GET', path: '/api/d/clients' })
    expect(JSON.stringify(list.result)).not.toContain(firstSecret)

    const rows = (await h.db.raw.em.getConnection().execute('select * from nm_client_app_key')) as Array<Record<string, unknown>>
    expect(rows).toHaveLength(1)
    expect(JSON.stringify(rows)).not.toContain(firstSecret)
    const firstHash = String(rows[0]!.secret_hash ?? rows[0]!.secretHash)

    const createdKey = await h.call({
      method: 'POST',
      path: '/api/d/clients/gw-main/app-keys',
      body: { name: 'second key' }
    })
    const secondKey = createdKey.result as { appKeyPlaintext: string; appKey: { id: string } }
    expect(secondKey.appKeyPlaintext).not.toBe(firstSecret)
    const secondRows = (await h.db.raw.em.getConnection().execute('select app_key_id, secret_hash from nm_client_app_key')) as Array<Record<string, unknown>>
    const secondHash = String(secondRows.find((row) => row.app_key_id === secondKey.appKey.id)?.secret_hash ?? '')
    expect(secondHash).not.toBe('')
    expect(secondHash).not.toBe(firstHash)

    const rotated = await h.call({
      method: 'POST',
      path: `/api/d/clients/gw-main/app-keys/${secondKey.appKey.id}/rotate`,
      body: {}
    })
    const rotatedBody = rotated.result as { appKeyPlaintext: string }
    expect(rotatedBody.appKeyPlaintext).not.toBe(secondKey.appKeyPlaintext)

    const afterRows = (await h.db.raw.em.getConnection().execute('select secret_hash from nm_client_app_key')) as Array<Record<string, unknown>>
    const hashes = afterRows.map((row) => String(row.secret_hash))
    expect(hashes).toContain(firstHash)
    expect(hashes).not.toContain(secondHash)

    const revoked = await h.call({
      method: 'POST',
      path: `/api/d/clients/gw-main/app-keys/${secondKey.appKey.id}/revoke`
    })
    expect(revoked.result).toMatchObject({ keyId: secondKey.appKey.id, appKey: { status: 'disabled' } })

    const grants = await h.call({
      method: 'PUT',
      path: '/api/d/clients/gw-main/route-grants',
      body: { routeIds: [] }
    })
    expect((grants.result as { authRoutes: unknown[] }).authRoutes).toHaveLength(0)
  })

  it('creates templates and onboards clients from template snapshots', async () => {
    const { modelId } = await seedProviderAndModel()
    await h.call({ method: 'POST', path: '/api/d/routes', body: { routeCode: 'general', displayName: '通用', alias: 'general', candidates: [{ providerModelId: modelId, modelCode: 'openai~gpt-4o-mini', weight: 100, priority: 'P0' }] } })
    await h.call({ method: 'POST', path: '/api/d/routes/general/publish', body: {} })

    const template = await h.call({
      method: 'POST',
      path: '/api/d/client-templates',
      body: {
        templateCode: 'tpl-basic',
        displayName: '基础模板',
        validityType: 'days',
        validityDays: 30,
        routeIds: ['general'],
        quotaSpec: { dailyTokens: 5000 },
        rateLimitSpec: { rpm: 30 }
      }
    })
    expect(template.result).toMatchObject({ code: 'tpl-basic', name: '基础模板' })
    const templateDetail = await h.call({ method: 'GET', path: '/api/d/client-templates/tpl-basic' })
    expect(templateDetail.result).toMatchObject({
      routeCount: 1,
      authRoutes: [expect.objectContaining({ code: 'general', alias: 'general', name: '通用' })]
    })

    const fromTemplate = await h.call({
      method: 'POST',
      path: '/api/d/clients',
      body: { clientCode: 'gw-tpl', displayName: '模板网关', sourceTemplateCode: 'tpl-basic' }
    })
    const body = fromTemplate.result as { client: { authRoutes: Array<{ code: string }>; sourceTemplateCode?: string }; appKeyPlaintext: string }
    expect(body.client.authRoutes.map((route) => route.code)).toContain('general')
    expect(body.appKeyPlaintext.length).toBeGreaterThan(16)

    const createdClients = await h.call({ method: 'GET', path: '/api/d/client-templates/tpl-basic/created-clients' })
    expect((createdClients.result as { items?: unknown[]; total?: number }).items?.length ?? (createdClients.result as unknown[]).length).toBeGreaterThanOrEqual(1)

    const disabled = await h.call({ method: 'POST', path: '/api/d/client-templates/tpl-basic/disable' })
    expect((disabled.result as { status: string }).status).toBe('disabled')
  })
})

describe('settings, snapshot and observability', () => {
  it('reads/updates framework settings and serves conditional config snapshots atomically', async () => {
    const initial = await h.call({ method: 'GET', path: '/api/d/service-settings' })
    expect(initial.result).toMatchObject({ timezone: 'Asia/Shanghai', debugInvokeEnabled: true, liveMonitorMode: 'MEMORY_FIRST' })

    const updated = await h.call({
      method: 'PUT',
      path: '/api/d/service-settings',
      body: { timezone: 'UTC', debugInvokeEnabled: false }
    })
    expect(updated.result).toMatchObject({ timezone: 'UTC', debugInvokeEnabled: false })
    expect(h.settings.setCalls.map((call) => call.key)).toEqual(
      expect.arrayContaining(['nexmux.service.timezone', 'nexmux.service.debugInvokeEnabled'])
    )

    const appearance = await h.call({
      method: 'POST',
      path: '/api/d/appearance-settings',
      body: { theme: 'dark' }
    })
    expect(appearance.result).toEqual({ theme: 'dark' })

    const first = await h.call({ method: 'GET', path: '/api/internal/config/snapshot' })
    const firstResponse = first.result as { statusCode: number; headers: Record<string, string>; body: { snapshotHash: string; serviceSettings: Record<string, unknown> } }
    expect(firstResponse.statusCode).toBe(200)
    expect(firstResponse.headers.ETag).toBe(`"${firstResponse.body.snapshotHash}"`)
    expect(firstResponse.body.serviceSettings.timezone).toBe('UTC')

    const cached = await h.call({
      method: 'GET',
      path: '/api/internal/config/snapshot',
      headers: { 'if-none-match': firstResponse.headers.ETag ?? '' }
    })
    expect((cached.result as { statusCode: number }).statusCode).toBe(304)

    await h.call({ method: 'PUT', path: '/api/d/service-settings', body: { timezone: 'Europe/Berlin' } })
    const changed = await h.call({ method: 'GET', path: '/api/internal/config/snapshot' })
    const changedResponse = changed.result as { statusCode: number; headers: Record<string, string>; body: { snapshotHash: string; serviceSettings: Record<string, unknown> } }
    expect(changedResponse.body.snapshotHash).not.toBe(firstResponse.body.snapshotHash)
    expect(changedResponse.body.serviceSettings.timezone).toBe('Europe/Berlin')

    expect(h.api.find('nexmux.console.internal.read-config-snapshot')?.access).toEqual({
      type: 'internal',
      resource: 'nexmux.console.internal:read'
    })
  })

  it('aggregates request logs into call logs, costs, stats and route monitor with MEMORY_FIRST/DB modes', async () => {
    const { modelId } = await seedProviderAndModel()
    await h.call({ method: 'POST', path: '/api/d/routes', body: { routeCode: 'general', displayName: '通用', alias: 'general', candidates: [{ providerModelId: modelId, modelCode: 'openai~gpt-4o-mini', weight: 100, priority: 'P0' }] } })
    await h.call({ method: 'POST', path: '/api/d/routes/general/publish', body: {} })

    const logs = new RequestLogService(h.db)
    const now = new Date()
    const base = {
      source: 'GATEWAY',
      clientId: 'clt_demo',
      routeId: 'rte_demo',
      routeCode: 'general',
      providerModelId: modelId,
      modelFamily: 'openai~gpt-4o-mini',
      providerId: 'prv_openai',
      protocolIn: 'openai-chat',
      protocolOut: 'openai-chat',
      operation: 'chat.completions',
      stream: false,
      currency: 'USD',
      priced: true,
      requestedAt: now,
      completedAt: now,
      subjectJson: {
        clientCode: 'gw-main',
        clientName: '主网关',
        routeName: '通用',
        providerCode: 'openai',
        providerName: 'OpenAI',
        displayName: 'GPT-4o mini'
      }
    }
    await logs.record({
      ...base,
      requestId: 'req_success',
      status: 'SUCCESS',
      httpStatus: 200,
      latencyMs: 120,
      ttftMs: 40,
      attempts: 1,
      failover: false,
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      cost: '0.0006',
      billed: '0.0009',
      costJson: { priceDomain: 'MODEL_GATEWAY' }
    })
    await logs.record({
      ...base,
      requestId: 'req_failover',
      status: 'SUCCESS',
      httpStatus: 200,
      latencyMs: 300,
      ttftMs: 80,
      attempts: 2,
      failover: true,
      inputTokens: 200,
      outputTokens: 100,
      totalTokens: 300,
      cost: '0.0012',
      billed: '0.0018',
      costJson: { priceDomain: 'MODEL_GATEWAY' },
      traceJson: { decision: { ruleSummary: '主成员失败 → 备用接管', strategy: 'FIXED', ruleName: '固定', steps: ['try primary', 'fallback'] } },
      metaJson: { errorMessage: 'primary failed' }
    })
    await logs.record({
      ...base,
      requestId: 'req_error',
      status: 'ERROR',
      httpStatus: 502,
      latencyMs: 900,
      attempts: 2,
      failover: false,
      inputTokens: 10,
      outputTokens: 0,
      totalTokens: 10,
      errorCode: 'NMX_UPSTREAM_ERROR',
      errorType: 'upstream',
      metaJson: { errorMessage: 'bad gateway' }
    })

    const callLogs = await h.call({ method: 'GET', path: '/api/d/call-logs' })
    const callBody = callLogs.result as { items: unknown[]; total: number }
    expect(callBody.total).toBe(3)
    expect(callBody.items).toHaveLength(3)

    const detail = await h.call({ method: 'GET', path: '/api/d/call-logs/req_failover' })
    expect(detail.result).toMatchObject({ id: 'req_failover' })

    const costList = await h.call({ method: 'GET', path: '/api/d/costs' })
    expect((costList.result as { total: number }).total).toBe(2)

    const dashboard = await h.call({ method: 'GET', path: '/api/d/stats-dashboard' })
    expect(JSON.stringify(dashboard.result)).toContain('3')

    const modelUsage = await h.call({ method: 'GET', path: '/api/d/stats-model-usage' })
    expect(modelUsage.result).toBeTruthy()

    const overview = await h.call({ method: 'GET', path: '/api/d/route-monitor' })
    const overviewBody = overview.result as {
      summary: { requestsText: string; failoverCount: number; p95LatencyText: string; successRateText: string }
      routes: Array<{ code: string }>
    }
    expect(overviewBody.summary.requestsText).toBe('3')
    expect(overviewBody.summary.failoverCount).toBe(1)
    expect(overviewBody.summary.p95LatencyText).not.toBe('—')
    expect(overviewBody.routes.some((route) => route.code === 'general')).toBe(true)

    const expectedHistogram = new LatencyHistogram()
    for (const latency of [120, 300, 900]) expectedHistogram.record(latency)
    const expectedStats = expectedHistogram.summary()
    interface LiveBody {
      source: string
      fallback: boolean
      summary: { requests60s: number; p50LatencyText: string; p95LatencyText: string; p99LatencyText: string; successRateText: string }
      histogram: { windowSeconds: number; samples: number; p50Ms: number; p95Ms: number; p99Ms: number; minutes: Array<{ samples: number }> }
      routes: Array<{ code: string; requests60s: number; p50LatencyText: string; p95LatencyText: string; p99LatencyText: string }>
    }
    const liveFallback = await h.call({ method: 'GET', path: '/api/d/route-monitor-live' })
    const fallbackBody = liveFallback.result as LiveBody
    expect(fallbackBody.source).toBe('DATABASE')
    expect(fallbackBody.fallback).toBe(true)
    expect(fallbackBody.routes.find((route) => route.code === 'general')?.requests60s).toBe(3)
    expect(fallbackBody.summary).toMatchObject({
      p50LatencyText: `${expectedStats.p50Ms}ms`,
      p95LatencyText: `${expectedStats.p95Ms}ms`,
      p99LatencyText: `${expectedStats.p99Ms}ms`
    })
    expect(fallbackBody.histogram).toMatchObject({
      windowSeconds: 60,
      samples: 3,
      p50Ms: expectedStats.p50Ms,
      p95Ms: expectedStats.p95Ms,
      p99Ms: expectedStats.p99Ms
    })
    expect(fallbackBody.histogram.minutes).toHaveLength(2)
    expect(fallbackBody.routes.find((route) => route.code === 'general')).toMatchObject({
      p50LatencyText: `${expectedStats.p50Ms}ms`,
      p95LatencyText: `${expectedStats.p95Ms}ms`,
      p99LatencyText: `${expectedStats.p99Ms}ms`
    })
    // Live DB fallback and historical route monitor share the same percentile/request rounding.
    expect(fallbackBody.summary.p95LatencyText).toBe(overviewBody.summary.p95LatencyText)
    expect(fallbackBody.summary.successRateText).toBe(overviewBody.summary.successRateText)
    expect(String(fallbackBody.summary.requests60s)).toBe(overviewBody.summary.requestsText)

    await h.settings.set({ key: 'nexmux.service.liveMonitorMode', value: 'DATABASE_ONLY' })
    const dbOnly = await h.call({ method: 'GET', path: '/api/d/route-monitor-live' })
    const dbOnlyBody = dbOnly.result as LiveBody
    expect(dbOnlyBody).toMatchObject({ source: 'DATABASE', fallback: false })
    expect(dbOnlyBody.summary).toMatchObject({ p50LatencyText: `${expectedStats.p50Ms}ms`, p95LatencyText: `${expectedStats.p95Ms}ms`, p99LatencyText: `${expectedStats.p99Ms}ms` })
    expect(dbOnlyBody.histogram.samples).toBe(3)

    await h.settings.set({ key: 'nexmux.service.liveMonitorMode', value: 'MEMORY_FIRST' })
    h.hooks.live = {
      snapshot: () => ({
        summary: { rpm: 42, requests60s: 42, successRateText: '100.0%', errorRateText: '0.00%', avgLatencyText: '10ms', p95LatencyText: '12ms', failoverCount: 0, activeRoutes: 1, totalRoutes: 1, health: 'healthy', healthLabel: '健康' },
        buckets: [],
        routes: [],
        events: []
      })
    }
    const memory = await h.call({ method: 'GET', path: '/api/d/route-monitor-live' })
    const memoryBody = memory.result as { source: string; fallback: boolean; summary: { rpm: number } }
    expect(memoryBody).toMatchObject({ source: 'MEMORY', fallback: false })
    expect(memoryBody.summary.rpm).toBe(42)
  })

  it('routes debug invocations through the optional runtime debug channel with sanitized errors', async () => {
    await seedProviderAndModel()
    await h.settings.set({ key: 'nexmux.service.debugInvokeEnabled', value: false })
    const disabled = await h.call({ method: 'POST', path: '/api/d/debug/model-invoke', body: { modelCode: 'openai~gpt-4o-mini', text: 'hi' } })
    expect(disabled.result).toMatchObject({ status: 403 })

    await h.settings.set({ key: 'nexmux.service.debugInvokeEnabled', value: true })
    const unavailable = await h.call({ method: 'POST', path: '/api/d/debug/model-invoke', body: { modelCode: 'openai~gpt-4o-mini', text: 'hi' } })
    expect(unavailable.result).toMatchObject({ status: 503 })

    let captured: Record<string, unknown> | undefined
    h.hooks.debug = {
      invoke: async (request) => {
        captured = request as Record<string, unknown>
        return { reply: 'pong', tokensIn: 3, tokensOut: 1, ttftMs: 5, latencyMs: 9, status: 200 }
      }
    }
    const ok = await h.call({ method: 'POST', path: '/api/d/debug/model-invoke', body: { modelCode: 'openai~gpt-4o-mini', text: 'ping' } })
    expect(ok.result).toMatchObject({ reply: 'pong', status: 200, tokensIn: 3, tokensOut: 1 })
    expect(captured).toMatchObject({ kind: 'model', providerCode: 'openai', upstreamModelId: 'gpt-4o-mini', text: 'ping' })
    expect(JSON.stringify(ok.result)).not.toContain('sk-super-secret-123456')

    const tested = await h.call({
      method: 'POST',
      path: '/api/d/ops/model-invoke-test',
      query: { code: 'openai~gpt-4o-mini' },
      body: { prompt: 'real test prompt' }
    })
    expect(tested.result).toMatchObject({
      ok: true,
      message: 'pong',
      status: 200,
      tokensIn: 3,
      tokensOut: 1
    })
    expect(captured).toMatchObject({ kind: 'model', text: 'real test prompt' })

    h.hooks.debug = {
      invoke: async () => ({ reply: 'unused', tokensIn: 0, tokensOut: 0, ttftMs: 0, latencyMs: 0, status: 200 }),
      stream: async function* (request: unknown) {
        captured = request as Record<string, unknown>
        yield { delta: 'he' }
        yield { delta: 'llo' }
        yield {
          meta: {
            reply: 'hello',
            tokensIn: 6,
            tokensOut: 2,
            ttftMs: 12,
            latencyMs: 25,
            status: 200,
            requestJson: '{"stream":true}',
            responseJson: '{"choices":[]}',
            target: 'GPT-4o mini · OpenAI',
            routeGroup: 'default'
          }
        }
      }
    }
    const streamed = await h.call({
      method: 'POST',
      path: '/api/d/debug/model-invoke/stream',
      body: { modelCode: 'openai~gpt-4o-mini', text: 'stream please' }
    })
    const chunks: Array<{ event?: string; data: unknown }> = []
    for await (const chunk of streamed.result as AsyncIterable<{ event?: string; data: unknown }>) chunks.push(chunk)
    expect(captured).toMatchObject({ kind: 'model', text: 'stream please', stream: true })
    const deltas = chunks
      .filter((chunk) => chunk.event === undefined && chunk.data !== '[DONE]')
      .map((chunk) => (JSON.parse(String(chunk.data)) as { choices: Array<{ delta: { content: string } }> }).choices[0]!.delta.content)
    expect(deltas).toEqual(['he', 'llo'])
    const metaChunk = chunks.find((chunk) => chunk.event === 'debug-meta')
    expect(metaChunk).toBeTruthy()
    expect(JSON.parse(String(metaChunk!.data))).toMatchObject({
      status: 200,
      tokensIn: 6,
      tokensOut: 2,
      ttftMs: 12,
      latencyMs: 25,
      requestJson: '{"stream":true}'
    })
    expect(chunks.at(-1)?.data).toBe('[DONE]')
    h.hooks.debug = {
      invoke: async (request: unknown) => {
        captured = request as Record<string, unknown>
        return { reply: 'pong', tokensIn: 3, tokensOut: 1, ttftMs: 5, latencyMs: 9, status: 200 }
      }
    }

    const colonCode = await h.call({ method: 'POST', path: '/api/d/debug/model-invoke', body: { modelCode: 'openai:gpt-4o-mini', text: 'ping' } })
    expect(colonCode.result).toMatchObject({ reply: 'pong', status: 200 })

    const failed = await h.call({ method: 'POST', path: '/api/d/debug/model-invoke', body: { modelCode: 'openai~missing', text: 'ping' } })
    expect(failed.result).toMatchObject({ status: 404 })

    h.hooks.debug = { invoke: async () => { throw new Error('upstream refused with key sk-super-secret-123456') } }
    const error = await h.call({ method: 'POST', path: '/api/d/debug/model-invoke', body: { modelCode: 'openai~gpt-4o-mini', text: 'ping' } })
    expect(error.result).toMatchObject({ status: 502 })
    expect((error.result as { reply: string }).reply).not.toContain('sk-super-secret-123456')

    const stream = await h.call({ method: 'POST', path: '/api/d/debug/model-invoke/stream', body: { modelCode: 'missing' } })
    expect(stream.result).toBeTruthy()
  })
})

describe('plugins, provider templates, tools and monitoring endpoints', () => {
  function installFakeRegistry() {
    const calls: Array<{ method: string; args: unknown[] }> = []
    const plugin = {
      id: 'demo-plugin',
      name: 'Demo Plugin',
      version: '1.0.0',
      description: 'demo',
      kind: 'provider',
      capabilities: ['provider-templates', 'tools'],
      digest: 'sha256:demo',
      status: 'LOADED',
      error: null,
      authMethods: ['apiKey'],
      tools: 1,
      providerTemplates: 1,
      config: {},
      secretKeys: [],
      auth: null,
      lastError: null,
      installedAt: null,
      configuredAt: null,
      authorizedAt: null
    }
    const registry = {
      list() {
        calls.push({ method: 'list', args: [] })
        return [plugin]
      },
      setupSchemas() {
        return [{ id: 'demo-plugin', configSchema: { type: 'object' } }]
      },
      providerTemplates() {
        return [
          {
            code: 'demo-provider',
            name: 'Demo Provider',
            icon: 'demo',
            category: 'vendor' as const,
            description: 'Demo provider template',
            baseUrl: 'https://demo.local/v1',
            protocol: 'openai-chat',
            providerType: 'COMMERCIAL',
            capabilities: ['text'],
            models: ['demo-model'],
            adapterId: 'demo-adapter'
          }
        ]
      },
      providerAdapterDiagnostics(providers: Array<{ code: string; protocol: string; adapterId?: string | null }>) {
        calls.push({ method: 'providerAdapterDiagnostics', args: [providers] })
        const missing = providers.filter((provider) => provider.adapterId === 'demo-adapter')
        return {
          checked: providers.length,
          unavailable: missing.length,
          missingProviders: missing.map((provider) => provider.code),
          missingProtocols: [...new Set(missing.map((provider) => provider.protocol))],
          items: providers.map((provider) => ({
            ...provider,
            available: provider.adapterId !== 'demo-adapter',
            source: provider.adapterId === 'demo-adapter' ? 'missing' : 'builtin'
          })),
          adapters: []
        }
      },
      tools() {
        return [
          {
            name: 'echo',
            qualifiedName: 'demo-plugin:echo',
            description: 'Echo text',
            inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
            pluginId: 'demo-plugin',
            pluginName: 'Demo Plugin',
            pluginVersion: '1.0.0'
          }
        ]
      },
      promptSkills() {
        return [
          {
            name: 'greet',
            qualifiedName: 'demo-plugin:greet',
            title: 'Greet',
            description: 'Greeting prompt',
            inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } },
            models: ['*'],
            tools: [],
            pluginId: 'demo-plugin',
            pluginName: 'Demo Plugin',
            pluginVersion: '1.0.0',
            kind: 'promptSkill'
          }
        ]
      },
      async renderPromptSkill(name: string, variables: Record<string, unknown>) {
        calls.push({ method: 'renderPromptSkill', args: [name, variables] })
        if (name === 'missing') {
          throw Object.assign(new Error('Prompt skill not found: missing'), { code: 'PLUGIN_PROMPT_SKILL_NOT_FOUND' })
        }
        if (typeof variables.name !== 'string' || variables.name === '') {
          throw Object.assign(new Error('Invalid prompt skill variables'), {
            code: 'PLUGIN_VALIDATION',
            fields: [{ field: '$.name', message: 'is required' }]
          })
        }
        return { name: 'greet', qualifiedName: `demo-plugin:${name}`, pluginId: 'demo-plugin', text: `Hello ${variables.name}`, variables }
      },
      async invokeTool(name: string, args: Record<string, unknown>) {
        calls.push({ method: 'invokeTool', args: [name, args] })
        if (name === 'missing') {
          throw Object.assign(new Error('Tool not found: missing'), { code: 'PLUGIN_TOOL_NOT_FOUND' })
        }
        if (name === 'invalid') {
          throw Object.assign(new Error('Invalid tool input'), {
            code: 'PLUGIN_VALIDATION',
            fields: [{ field: '$.text', message: 'is required' }]
          })
        }
        return { text: `echo:${String(args.text ?? '')}` }
      },
      async setup(pluginId: string, input: Record<string, unknown>) {
        calls.push({ method: 'setup', args: [pluginId, input] })
        return { ...plugin, status: 'CONFIGURED', config: (input.config as Record<string, unknown>) ?? {}, secretKeys: ['apiKey'] }
      },
      async authorize(pluginId: string, input: Record<string, unknown>) {
        calls.push({ method: 'authorize', args: [pluginId, input] })
        return { ...plugin, status: 'AUTHORIZED', auth: { method: input.method ?? 'apiKey', authorized: true } }
      },
      async setStatus(pluginId: string, status: 'ENABLED' | 'DISABLED', actorId?: string) {
        calls.push({ method: 'setStatus', args: [pluginId, status, actorId] })
        return { ...plugin, status }
      },
      async diagnostics(pluginId?: string) {
        calls.push({ method: 'diagnostics', args: [pluginId] })
        return { plugins: [{ id: pluginId ?? 'demo-plugin', status: 'LOADED', lock: { verified: true } }] }
      },
      lockDiagnostics() {
        calls.push({ method: 'lockDiagnostics', args: [] })
        return { verified: true, entries: [{ id: 'demo-plugin', status: 'MATCH' }], drift: [] }
      },
      async installPlugin(source: Record<string, unknown>) {
        calls.push({ method: 'installPlugin', args: [source] })
        const nested = source.source !== null && typeof source.source === 'object' ? (source.source as Record<string, unknown>) : source
        if (nested.type === 'denied') {
          throw Object.assign(new Error('local plugin path is outside the configured install roots'), {
            code: 'PLUGIN_INSTALL_PATH_DENIED'
          })
        }
        return { pluginId: 'installed-plugin', version: '1.0.0', action: 'installed', restartRequired: true }
      },
      async upgradePlugin(pluginId: string, source: Record<string, unknown>) {
        calls.push({ method: 'upgradePlugin', args: [pluginId, source] })
        return { pluginId, version: '2.0.0', action: 'upgraded', previousVersion: '1.0.0', restartRequired: true }
      },
      async uninstallPlugin(pluginId: string) {
        calls.push({ method: 'uninstallPlugin', args: [pluginId] })
        return { pluginId, removed: true, restartRequired: true }
      },
      async reloadPlugins() {
        calls.push({ method: 'reloadPlugins', args: [] })
        return [{ id: 'demo-plugin' }]
      },
      async startOAuth(pluginId: string, input: Record<string, unknown>) {
        calls.push({ method: 'startOAuth', args: [pluginId, input] })
        return {
          kind: 'redirect',
          method: 'oauth2',
          state: 'state-1',
          url: 'https://auth.local/authorize?state=state-1',
          expiresAt: '2027-01-01T00:10:00.000Z'
        }
      },
      async completeOAuth(pluginId: string, input: Record<string, unknown>) {
        calls.push({ method: 'completeOAuth', args: [pluginId, input] })
        if (input.code === 'expired') {
          throw Object.assign(new Error('OAuth authorization state has expired'), { code: 'PLUGIN_AUTH_EXPIRED' })
        }
        return { id: pluginId, status: 'AUTHORIZED', auth: { method: 'oauth2', authorized: true } }
      },
      async pollDeviceCode(pluginId: string, input: Record<string, unknown>) {
        calls.push({ method: 'pollDeviceCode', args: [pluginId, input] })
        return { status: 'authorized', plugin: { id: pluginId, status: 'AUTHORIZED' } }
      },
      async refreshAuth(pluginId: string, input: Record<string, unknown>) {
        calls.push({ method: 'refreshAuth', args: [pluginId, input] })
        return { id: pluginId, status: 'AUTHORIZED', auth: { method: 'oauth2', authorized: true } }
      },
      async revokeAuth(pluginId: string, input: Record<string, unknown>) {
        calls.push({ method: 'revokeAuth', args: [pluginId, input] })
        return { id: pluginId, status: 'NEEDS_AUTH', auth: null }
      },
      async rotateApiKey(pluginId: string, input: Record<string, unknown>) {
        calls.push({ method: 'rotateApiKey', args: [pluginId, input] })
        return { id: pluginId, status: 'AUTHORIZED', auth: { method: 'apiKey', authorized: true } }
      }
    }
    return { registry, calls }
  }

  it('serves plugin provider templates and creates providers from template defaults', async () => {
    const empty = await h.call({ method: 'GET', path: '/api/d/provider-templates' })
    expect(empty.result).toMatchObject({ total: 0, items: [] })
    await expect(
      h.call({ method: 'POST', path: '/api/d/ops/provider-create', body: { templateCode: 'missing-template' } })
    ).rejects.toBeTruthy()

    const { registry } = installFakeRegistry()
    h.hooks.plugins = registry as never
    const list = await h.call({ method: 'GET', path: '/api/d/provider-templates' })
    const listBody = list.result as {
      items: Array<{ code: string; protocol: string; installed: boolean; modelsText: string }>
      counts: { all: number; installed: number }
      filters: { category: Array<{ value: string }> }
    }
    expect(listBody.counts).toMatchObject({ all: 1, installed: 0 })
    expect(listBody.items[0]).toMatchObject({
      code: 'demo-provider',
      protocol: 'openai-chat',
      installed: false,
      modelsText: 'demo-model'
    })
    expect(listBody.filters.category.map((item) => item.value)).toEqual(['all', 'vendor', 'cloud', 'relay', 'local'])
    const detail = await h.call({ method: 'GET', path: '/api/d/provider-templates/demo-provider' })
    expect(detail.result).toMatchObject({ code: 'demo-provider', providerType: 'COMMERCIAL', installed: false, adapterId: 'demo-adapter' })

    const created = await h.call({
      method: 'POST',
      path: '/api/d/ops/provider-create',
      body: { templateCode: 'demo-provider', apiKey: 'sk-demo-secret' }
    })
    expect(created.result).toMatchObject({
      code: 'demo-provider',
      name: 'Demo Provider',
      baseUrl: 'https://demo.local/v1',
      protocol: 'openai-chat',
      icon: 'demo',
      modelCount: 1,
      keyStatus: 'configured',
      advanced: { adapterId: 'demo-adapter' }
    })
    const after = await h.call({ method: 'GET', path: '/api/d/provider-templates/demo-provider' })
    expect(after.result).toMatchObject({ installed: true, installedProviderCode: 'demo-provider', installedAvailable: true })

    const diagnostics = await h.call({ method: 'GET', path: '/api/d/provider-diagnostics' })
    expect(diagnostics.result).toMatchObject({
      registryAvailable: true,
      checked: 1,
      unavailable: 1,
      missingProviders: ['demo-provider'],
      missingProtocols: ['openai-chat'],
      items: [{ code: 'demo-provider', adapterId: 'demo-adapter', available: false, source: 'missing' }]
    })
  })

  it('reports provider diagnostics without a plugin registry', async () => {
    const diagnostics = await h.call({ method: 'GET', path: '/api/d/provider-diagnostics' })
    expect(diagnostics.result).toMatchObject({
      registryAvailable: false,
      checked: 0,
      unavailable: 0,
      missingProviders: [],
      items: []
    })
  })

  it('lists and invokes plugin tools with registry error mapping', async () => {
    const empty = await h.call({ method: 'GET', path: '/api/d/tools' })
    expect(empty.result).toMatchObject({ items: [], total: 0 })

    const { registry, calls } = installFakeRegistry()
    h.hooks.plugins = registry as never
    const list = await h.call({ method: 'GET', path: '/api/d/tools' })
    expect(list.result).toMatchObject({
      total: 2,
      items: [
        { name: 'echo', qualifiedName: 'demo-plugin:echo', kind: 'tool' },
        { name: 'greet', qualifiedName: 'demo-plugin:greet', kind: 'promptSkill' }
      ]
    })
    const rendered = await h.call({
      method: 'POST',
      path: '/api/d/prompt-skills/greet/render',
      body: { variables: { name: 'Nex' } }
    })
    expect(rendered.result).toMatchObject({ text: 'Hello Nex', variables: { name: 'Nex' } })
    expect(calls).toContainEqual({ method: 'renderPromptSkill', args: ['greet', { name: 'Nex' }] })
    await expect(h.call({ method: 'POST', path: '/api/d/prompt-skills/greet/render', body: {} })).rejects.toBeTruthy()
    await expect(h.call({ method: 'POST', path: '/api/d/prompt-skills/missing/render', body: {} })).rejects.toBeTruthy()

    const invoked = await h.call({
      method: 'POST',
      path: '/api/d/tools/echo/invoke',
      body: { text: 'hello' }
    })
    expect(invoked.result).toEqual({ ok: true, tool: 'echo', result: { text: 'echo:hello' } })
    expect(calls).toEqual(expect.arrayContaining([{ method: 'invokeTool', args: ['echo', { text: 'hello' }] }]))

    await expect(
      h.call({ method: 'POST', path: '/api/d/tools/missing/invoke', body: {} })
    ).rejects.toSatisfy((error: unknown) => {
      const status = (error as { status?: { code?: string } })?.status
      return typeof status?.code === 'string' && status.code.includes('NOT_FOUND')
    })
    await expect(
      h.call({ method: 'POST', path: '/api/d/tools/invalid/invoke', body: {} })
    ).rejects.toBeTruthy()
  })

  it('installs, upgrades, uninstalls and reloads plugins with lock diagnostics', async () => {
    const empty = await h.call({ method: 'GET', path: '/api/d/plugins/lock' })
    expect(empty.result).toMatchObject({ registryAvailable: false, verified: false, entries: [], drift: [] })
    const { registry, calls } = installFakeRegistry()
    h.hooks.plugins = registry as never

    const installed = await h.call({
      method: 'POST',
      path: '/api/d/plugins/install',
      body: { source: { type: 'local', path: '/plugins/foo' } }
    })
    expect(installed.result).toMatchObject({ pluginId: 'installed-plugin', action: 'installed' })
    expect(calls).toContainEqual({ method: 'installPlugin', args: [{ source: { type: 'local', path: '/plugins/foo' } }] })

    const upgraded = await h.call({
      method: 'POST',
      path: '/api/d/plugins/demo-plugin/upgrade',
      body: { source: { type: 'npm', package: 'demo-plugin', version: '2.0.0' } }
    })
    expect(upgraded.result).toMatchObject({ pluginId: 'demo-plugin', action: 'upgraded', version: '2.0.0' })
    expect(calls).toContainEqual({
      method: 'upgradePlugin',
      args: ['demo-plugin', { source: { type: 'npm', package: 'demo-plugin', version: '2.0.0' } }]
    })

    const uninstalled = await h.call({ method: 'POST', path: '/api/d/plugins/demo-plugin/uninstall' })
    expect(uninstalled.result).toMatchObject({ pluginId: 'demo-plugin', removed: true })
    expect(calls).toContainEqual({ method: 'uninstallPlugin', args: ['demo-plugin'] })

    const reloaded = await h.call({ method: 'POST', path: '/api/d/plugins/reload' })
    expect(reloaded.result).toEqual([{ id: 'demo-plugin' }])
    expect(calls).toContainEqual({ method: 'reloadPlugins', args: [] })

    const lock = await h.call({ method: 'GET', path: '/api/d/plugins/lock' })
    expect(lock.result).toMatchObject({
      registryAvailable: true,
      verified: true,
      entries: [{ id: 'demo-plugin', status: 'MATCH' }],
      drift: []
    })
    await expect(
      h.call({ method: 'POST', path: '/api/d/plugins/install', body: { source: { type: 'denied' } } })
    ).rejects.toBeTruthy()
  })

  it('starts OAuth flows, polls device codes and rotates/revokes plugin credentials through the registry', async () => {
    const { registry, calls } = installFakeRegistry()
    h.hooks.plugins = registry as never
    const started = await h.call({
      method: 'POST',
      path: '/api/d/plugins/demo-plugin/oauth/start',
      body: { method: 'oauth2', redirectUri: 'https://app.local/cb', scopes: ['read', 'write'], clientSecret: 'cs-1' }
    })
    expect(started.result).toMatchObject({ kind: 'redirect', state: 'state-1' })
    expect(calls).toContainEqual({
      method: 'startOAuth',
      args: ['demo-plugin', { method: 'oauth2', redirectUri: 'https://app.local/cb', scopes: ['read', 'write'], clientSecret: 'cs-1', actorId: 'test-admin' }]
    })
    const completed = await h.call({
      method: 'POST',
      path: '/api/d/plugins/demo-plugin/oauth/callback',
      body: { code: 'code-1', state: 'state-1' }
    })
    expect(completed.result).toMatchObject({ id: 'demo-plugin', status: 'AUTHORIZED' })
    expect(calls).toContainEqual({
      method: 'completeOAuth',
      args: ['demo-plugin', { code: 'code-1', state: 'state-1', actorId: 'test-admin' }]
    })
    await expect(
      h.call({ method: 'POST', path: '/api/d/plugins/demo-plugin/oauth/callback', body: { code: 'expired', state: 's' } })
    ).rejects.toBeTruthy()
    const polled = await h.call({ method: 'POST', path: '/api/d/plugins/demo-plugin/oauth/poll', body: {} })
    expect(polled.result).toMatchObject({ status: 'authorized' })
    const refreshed = await h.call({ method: 'POST', path: '/api/d/plugins/demo-plugin/refresh', body: {} })
    expect(refreshed.result).toMatchObject({ status: 'AUTHORIZED' })
    const revoked = await h.call({ method: 'POST', path: '/api/d/plugins/demo-plugin/revoke', body: {} })
    expect(revoked.result).toMatchObject({ status: 'NEEDS_AUTH', auth: null })
    const rotated = await h.call({
      method: 'POST',
      path: '/api/d/plugins/demo-plugin/api-key/rotate',
      body: { apiKey: 'sk-rotated-secret' }
    })
    expect(rotated.result).toMatchObject({ status: 'AUTHORIZED' })
    expect(calls).toContainEqual({
      method: 'rotateApiKey',
      args: ['demo-plugin', { apiKey: 'sk-rotated-secret', actorId: 'test-admin' }]
    })
  })

  it('manages plugin setup, authorization, status and diagnostics through the registry', async () => {
    const empty = await h.call({ method: 'GET', path: '/api/d/plugins' })
    expect(empty.result).toMatchObject({ items: [], total: 0, setupSchemas: [] })
    await expect(
      h.call({ method: 'POST', path: '/api/d/plugins/demo-plugin/setup', body: { region: 'cn' } })
    ).rejects.toBeTruthy()

    const { registry, calls } = installFakeRegistry()
    h.hooks.plugins = registry as never
    const listed = await h.call({ method: 'GET', path: '/api/d/plugins' })
    expect(listed.result).toMatchObject({
      total: 1,
      items: [{ id: 'demo-plugin', version: '1.0.0' }],
      setupSchemas: [{ id: 'demo-plugin' }]
    })
    const setup = await h.call({
      method: 'POST',
      path: '/api/d/plugins/demo-plugin/setup',
      body: { config: { region: 'cn' }, secrets: { apiKey: 'sk-plugin-secret' } }
    })
    expect(setup.result).toMatchObject({ id: 'demo-plugin', status: 'CONFIGURED', secretKeys: ['apiKey'] })
    expect(JSON.stringify(setup.result)).not.toContain('sk-plugin-secret')
    expect(calls).toContainEqual({
      method: 'setup',
      args: ['demo-plugin', { config: { region: 'cn' }, secrets: { apiKey: 'sk-plugin-secret' }, actorId: 'test-admin' }]
    })
    const auth = await h.call({
      method: 'POST',
      path: '/api/d/plugins/demo-plugin/authorize',
      body: { method: 'apiKey', apiKey: 'sk-auth-secret' }
    })
    expect(auth.result).toMatchObject({ status: 'AUTHORIZED', auth: { method: 'apiKey', authorized: true } })
    const disabled = await h.call({ method: 'POST', path: '/api/d/plugins/demo-plugin/disable' })
    expect(disabled.result).toMatchObject({ status: 'DISABLED' })
    const enabled = await h.call({ method: 'POST', path: '/api/d/plugins/demo-plugin/enable' })
    expect(enabled.result).toMatchObject({ status: 'ENABLED' })
    const diagnostics = await h.call({ method: 'GET', path: '/api/d/plugins/demo-plugin/diagnostics' })
    expect(diagnostics.result).toMatchObject({ plugins: [{ id: 'demo-plugin' }] })
  })

  it('manages alert rules/events and exposes cost reconciliation', async () => {
    const logs = new RequestLogService(h.db)
    const now = new Date()
    await logs.record({
      requestId: 'alert-ok',
      routeCode: 'general',
      status: 'SUCCESS',
      httpStatus: 200,
      totalTokens: 10,
      requestedAt: now,
      completedAt: now
    })
    await logs.record({
      requestId: 'alert-err',
      routeCode: 'general',
      status: 'ERROR',
      httpStatus: 500,
      totalTokens: 5,
      requestedAt: now,
      completedAt: now
    })
    const empty = await h.call({ method: 'GET', path: '/api/d/alert-rules' })
    expect(empty.result).toMatchObject({ items: [], total: 0 })

    const created = await h.call({
      method: 'POST',
      path: '/api/d/alert-rules',
      body: {
        name: 'Error rate high',
        metric: 'ERROR_RATE',
        operator: 'gt',
        threshold: 40,
        windowSeconds: 300,
        severity: 'CRITICAL',
        dimension: { routeCode: 'general' },
        notifyChannels: [{ type: 'log' }]
      }
    })
    const rule = created.result as { alertRuleId: string; name: string; threshold: string }
    expect(rule).toMatchObject({ name: 'Error rate high', threshold: '40' })
    const rules = await h.call({ method: 'GET', path: '/api/d/alert-rules' })
    expect(rules.result).toMatchObject({ total: 1, items: [{ alertRuleId: rule.alertRuleId }] })

    const evaluated = await h.call({ method: 'POST', path: '/api/d/alert-evaluate' })
    expect(evaluated.result).toMatchObject({ evaluated: 1 })
    expect((evaluated.result as { firing: unknown[] }).firing).toHaveLength(1)
    expect((evaluated.result as { firing: Array<{ notifyState?: unknown }> }).firing[0]?.notifyState).toMatchObject({
      firing: { status: 'SENT', channels: [{ type: 'log', status: 'SENT' }] }
    })
    const events = await h.call({ method: 'GET', path: '/api/d/alert-events', query: { status: 'FIRING' } })
    expect(events.result).toMatchObject({
      total: 1,
      items: [{ status: 'FIRING', alertRuleId: rule.alertRuleId, notifyState: { firing: { status: 'SENT' } } }]
    })

    const updated = await h.call({
      method: 'PUT',
      path: `/api/d/alert-rules/${rule.alertRuleId}`,
      body: { enabled: false, threshold: 50 }
    })
    expect(updated.result).toMatchObject({ enabled: false, threshold: '50' })
    const deleted = await h.call({ method: 'DELETE', path: `/api/d/alert-rules/${rule.alertRuleId}` })
    expect(deleted.result).toEqual({ ok: true })

    await expect(
      h.call({ method: 'POST', path: '/api/d/alert-rules', body: { name: 'bad', metric: 'REQUESTS', operator: 'nope', threshold: 1, windowSeconds: 10 } })
    ).rejects.toBeTruthy()

    const reconciliation = await h.call({ method: 'GET', path: '/api/d/cost-reconciliation' })
    expect(reconciliation.result).toMatchObject({ checked: 0, unpriced: 2, mismatches: 0 })
  })
})
