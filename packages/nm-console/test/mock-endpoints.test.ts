import { describe, expect, it } from 'vitest'
import { ComlinoError } from '@comlino/base'
import component from '../src/server/component.js'
import { TestApiRegistry, createTestContext, invoke } from './helpers.js'

function setup(): { api: TestApiRegistry; dispose: () => void } {
  const api = new TestApiRegistry()
  const dispose = component(createTestContext(api))
  return { api, dispose }
}

async function expectError(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy((error: unknown) => error instanceof ComlinoError && error.status.code === code)
}

describe('mock provider endpoints', () => {
  it('lists, filters and paginates providers with chip metadata', async () => {
    const { api } = setup()
    const all = await invoke(api, { method: 'GET', path: '/api/d/providers' })
    const body = all.result as { items: Array<{ code: string }>; total: number; filters: { status: Array<{ value: string }> } }
    expect(body.items.length).toBeGreaterThanOrEqual(5)
    expect(body.filters.status.map((item) => item.value)).toEqual(['all', 'enabled', 'disabled', 'pending', 'none'])

    const pending = await invoke(api, { method: 'GET', path: '/api/d/providers', query: { status: 'pending' } })
    const pendingBody = pending.result as { items: Array<{ code: string }>; total: number }
    expect(pendingBody.items.map((item) => item.code)).toEqual(['dashscope'])

    const keyword = await invoke(api, { method: 'GET', path: '/api/d/providers', query: { keyword: 'anthropic' } })
    expect((keyword.result as { items: Array<{ code: string }> }).items.map((item) => item.code)).toEqual(['anthropic'])
  })

  it('supports provider detail, create conflict and status toggles', async () => {
    const { api } = setup()
    const detail = await invoke(api, { method: 'GET', path: '/api/d/providers/openai' })
    const record = detail.result as { code: string; models: Array<{ code: string }> }
    expect(record.code).toBe('openai')
    expect(record.models.map((model) => model.code)).toContain('openai~o4-mini')

    await expectError(invoke(api, { method: 'GET', path: '/api/d/providers/missing' }), 'RESOURCE.NOT_FOUND')
    await expectError(
      invoke(api, { method: 'POST', path: '/api/d/ops/provider-create', body: { providerCode: 'openai', displayName: 'Dup', baseUrl: 'https://x' } }),
      'RESOURCE.CONFLICT'
    )

    const created = await invoke(api, {
      method: 'POST',
      path: '/api/d/ops/provider-create',
      body: { providerCode: 'acme', displayName: 'Acme AI', baseUrl: 'https://api.acme.test/v1', providerType: 'CLOUD', defaultProtocol: 'openai-completions', apiKey: 'secret' }
    })
    const createdRecord = created.result as { code: string; status: string; keyStatus: string }
    expect(createdRecord).toMatchObject({ code: 'acme', status: 'enabled', keyStatus: 'configured' })

    const disabled = await invoke(api, { method: 'POST', path: '/api/d/ops/provider-disable', query: { code: 'acme' } })
    expect((disabled.result as { status: string }).status).toBe('disabled')
    const enabled = await invoke(api, { method: 'POST', path: '/api/d/ops/provider-enable', query: { code: 'acme' } })
    expect((enabled.result as { status: string }).status).toBe('enabled')
  })

  it('returns raw connection-test results and pull-model rows', async () => {
    const { api } = setup()
    const ok = await invoke(api, { method: 'POST', path: '/api/d/ops/provider-connection-test', query: { code: 'openai' } })
    expect(ok.result).toMatchObject({ ok: true })
    const fail = await invoke(api, { method: 'POST', path: '/api/d/ops/provider-connection-test', query: { code: 'dashscope' } })
    expect(fail.result).toMatchObject({ ok: false })

    const pull = await invoke(api, { method: 'GET', path: '/api/d/providers/openai/pull-models' })
    const rows = pull.result as Array<{ id: string; local: string }>
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => row.local === '已存在' || row.local === '新增')).toBe(true)
  })
})

describe('mock model and route endpoints', () => {
  it('filters models and handles create/update/delete branches', async () => {
    const { api } = setup()
    const list = await invoke(api, { method: 'GET', path: '/api/d/models', query: { type: 'LLM', providers: 'openai' } })
    const body = list.result as { items: Array<{ code: string; providerCode: string }>; total: number }
    expect(body.total).toBe(2)
    expect(body.items.every((item) => item.providerCode === 'openai')).toBe(true)

    const detail = await invoke(api, { method: 'GET', path: '/api/d/models/openai~o4-mini' })
    expect((detail.result as { name: string }).name).toBe('o4-mini')

    await expectError(
      invoke(api, { method: 'POST', path: '/api/d/ops/model-create', body: { modelCode: 'openai/o4-mini', displayName: 'dup', primaryProviderCode: 'openai' } }),
      'RESOURCE.CONFLICT'
    )
    const created = await invoke(api, {
      method: 'POST',
      path: '/api/d/models',
      body: { modelCode: 'acme/alpha-1', displayName: 'Alpha 1', primaryProviderCode: 'openai', primaryProviderModelId: 'alpha-1', modelType: 'LLM', contextLength: 64000, maxOutputTokens: 4096 }
    })
    const model = created.result as { id: string; code: string; status: string }
    expect(model.code).toBe('acme~alpha-1')
    expect(model.status).toBe('disabled')

    const saved = await invoke(api, { method: 'POST', path: '/api/d/ops/model-save', query: { code: model.code }, body: { displayName: 'Alpha One', contextLength: 128000 } })
    expect((saved.result as { name: string }).name).toBe('Alpha One')
    const disabled = await invoke(api, { method: 'POST', path: '/api/d/ops/model-disable', query: { code: model.code } })
    expect((disabled.result as { status: string }).status).toBe('disabled')
    const deleted = await invoke(api, { method: 'DELETE', path: `/api/d/models/${model.id}` })
    expect(deleted.result).toEqual({ ok: true })
    await expectError(invoke(api, { method: 'GET', path: `/api/d/models/${encodeURIComponent(model.code)}` }), 'RESOURCE.NOT_FOUND')
  })

  it('creates, publishes, disables and rolls back routes', async () => {
    const { api } = setup()
    const list = await invoke(api, { method: 'GET', path: '/api/d/routes', query: { status: 'enabled', type: 'pool', tags: 'finance' } })
    const listBody = list.result as { items: Array<{ code: string }>; filters: { status: unknown[]; type: unknown[]; tags: unknown[] } }
    expect(listBody.items.map((item) => item.code)).toEqual(['finance-pool'])
    expect(listBody.filters.type.length).toBe(4)

    await expectError(
      invoke(api, { method: 'POST', path: '/api/d/ops/route-save', query: { code: 'missing' }, body: {} }),
      'RESOURCE.NOT_FOUND'
    )
    await expectError(invoke(api, { method: 'POST', path: '/api/d/ops/route-disable', query: { code: 'code-review' } }), 'BUSINESS.RULE_VIOLATION')

    const created = await invoke(api, {
      method: 'POST',
      path: '/api/d/ops/route-create',
      body: {
        code: 'new-route',
        name: '新路由',
        alias: 'new-alias',
        strategy: 'WEIGHTED',
        candidates: [{ modelCode: 'openai~o4-mini', weight: 60 }, { modelCode: 'openai~gpt-4o', weight: 40 }]
      }
    })
    const route = created.result as { code: string; status: string; type: string; models: Array<{ modelCode: string }> }
    expect(route).toMatchObject({ code: 'new-route', status: 'draft', type: 'pool' })
    expect(route.models.length).toBe(2)

    const published = await invoke(api, { method: 'POST', path: '/api/d/ops/route-publish', query: { code: 'new-route' } })
    expect((published.result as { status: string }).status).toBe('enabled')
    const disabled = await invoke(api, { method: 'POST', path: '/api/d/ops/route-disable', query: { code: 'new-route' } })
    expect((disabled.result as { status: string }).status).toBe('disabled')

    const versions = await invoke(api, { method: 'GET', path: '/api/d/routes/new-route/versions' })
    expect((versions.result as { total: number }).total).toBeGreaterThanOrEqual(2)
    const rollback = await invoke(api, { method: 'POST', path: '/api/d/routes/new-route/rollback' })
    expect((rollback.result as { status: string }).status).toBe('enabled')
    const simulate = await invoke(api, { method: 'POST', path: '/api/d/routes/new-route/simulate' })
    expect((simulate.result as { status: number }).status).toBe(200)
  })
})

describe('mock access, ops, settings and debug endpoints', () => {
  it('creates clients with one-time AppKey and rotates it', async () => {
    const { api } = setup()
    const list = await invoke(api, { method: 'GET', path: '/api/d/clients', query: { status: 'enabled' } })
    const body = list.result as { items: Array<{ code: string; status: string }> }
    expect(body.items.every((item) => item.status === 'enabled')).toBe(true)
    expect(body.items.map((item) => item.code)).toEqual(['mobile-app', 'web-portal'])

    const expired = await invoke(api, { method: 'GET', path: '/api/d/clients', query: { status: 'expired' } })
    expect((expired.result as { items: Array<{ code: string }> }).items.map((item) => item.code)).toEqual(['agent-bot'])

    await expectError(
      invoke(api, { method: 'POST', path: '/api/d/clients', body: { clientCode: 'mobile-app', displayName: 'dup' } }),
      'RESOURCE.CONFLICT'
    )
    const created = await invoke(api, {
      method: 'POST',
      path: '/api/d/clients',
      body: { clientCode: 'demo-client', displayName: 'Demo Client', routeIds: ['rt-general-chat'], quotaSpec: '[{"name":"q1","quotaType":"lifetime","metric":"TOTAL_TOKEN","limit":5000,"mode":"soft"}]', rateLimitSpec: '[{"name":"r1","limitType":"RPM","limit":60}]' }
    })
    const createdBody = created.result as { client: { id: string; code: string; appKeyId: string; routeCount: number }; appKeyPlaintext: string }
    expect(createdBody.client.code).toBe('demo-client')
    expect(createdBody.client.routeCount).toBe(1)
    expect(createdBody.appKeyPlaintext).toContain('sk-nm-mock')

    const rotated = await invoke(api, { method: 'POST', path: `/api/d/clients/${createdBody.client.id}/rotate-app-key` })
    expect(rotated.result).toMatchObject({ clientId: createdBody.client.id, appKeyVersion: 2 })
    const grants = await invoke(api, { method: 'PUT', path: `/api/d/clients/${createdBody.client.id}/route-grants`, body: { routeIds: ['rt-general-chat', 'rt-finance-pool'] } })
    expect((grants.result as { routeCount: number }).routeCount).toBe(2)
    const disabled = await invoke(api, { method: 'POST', path: `/api/d/clients/${createdBody.client.id}/disable` })
    expect((disabled.result as { status: string }).status).toBe('disabled')
  })

  it('creates templates and lists created clients', async () => {
    const { api } = setup()
    await expectError(
      invoke(api, { method: 'POST', path: '/api/d/client-templates', body: { templateCode: 'team-default', displayName: 'dup' } }),
      'RESOURCE.CONFLICT'
    )
    const created = await invoke(api, {
      method: 'POST',
      path: '/api/d/client-templates',
      body: { templateCode: 'qa-template', displayName: 'QA 模板', validityType: 'days', validityDays: 30, routeIds: ['rt-general-chat'], quotaSpec: '[]', rateLimitSpec: '[]' }
    })
    const template = created.result as { id: string; code: string; validityLabel: string }
    expect(template).toMatchObject({ code: 'qa-template', validityLabel: '创建后 30 天' })
    const existing = await invoke(api, { method: 'GET', path: '/api/d/client-templates/team-default/created-clients' })
    expect((existing.result as Array<{ code: string }>).map((item) => item.code)).toEqual(['mobile-app'])
    const disabled = await invoke(api, { method: 'POST', path: `/api/d/client-templates/${template.id}/disable` })
    expect((disabled.result as { status: string }).status).toBe('disabled')
  })

  it('serves logs, costs, stats, audits and settings with filtering and 404s', async () => {
    const { api } = setup()
    const logs = await invoke(api, { method: 'GET', path: '/api/d/call-logs', query: { status: 'error' } })
    const logsBody = logs.result as { items: Array<{ id: string; status: string }>; filteredText: string }
    expect(logsBody.items.length).toBeGreaterThanOrEqual(2)
    expect(logsBody.items.every((item) => item.status === 'error')).toBe(true)
    expect(logsBody.filteredText).toContain('条')
    const detail = await invoke(api, { method: 'GET', path: '/api/d/call-logs/req-9f2a1c4d' })
    expect((detail.result as { trace: unknown[] }).trace.length).toBeGreaterThan(0)
    await expectError(invoke(api, { method: 'GET', path: '/api/d/call-logs/missing' }), 'RESOURCE.NOT_FOUND')

    const options = await invoke(api, { method: 'GET', path: '/api/d/request-log-model-options' })
    expect((options.result as { items: unknown[] }).items.length).toBeGreaterThan(0)

    const costs = await invoke(api, { method: 'GET', path: '/api/d/costs', query: { model: 'o4-mini' } })
    expect((costs.result as { items: unknown[]; total: number }).total).toBeGreaterThan(0)
    const cost = await invoke(api, { method: 'GET', path: '/api/d/costs/req-9f2a1c4d' })
    expect((cost.result as { totalCost: string }).totalCost).toBe('0.0106')

    for (const path of ['/api/d/stats-dashboard', '/api/d/stats-model-usage', '/api/d/stats-provider-usage', '/api/d/stats-client-usage', '/api/d/stats-provider-availability']) {
      const response = await invoke(api, { method: 'GET', path })
      expect(response.result).toBeTruthy()
    }

    const audits = await invoke(api, { method: 'GET', path: '/api/d/audit-logs', query: { operator: 'admin', resourceType: 'Route' } })
    const auditBody = audits.result as { items: Array<{ operator: string; resourceType: string }> }
    expect(auditBody.items.length).toBeGreaterThan(0)
    expect(auditBody.items.every((item) => item.operator === 'admin' && item.resourceType === 'Route')).toBe(true)
    const operators = await invoke(api, { method: 'GET', path: '/api/d/audit-operators' })
    expect((operators.result as { items: Array<{ value: string }> }).items.map((item) => item.value)).toEqual(expect.arrayContaining(['admin', 'ops']))

    const settings = await invoke(api, { method: 'PUT', path: '/api/d/service-settings', body: { logRetentionDays: 60, promptPolicy: 'full' } })
    expect(settings.result).toMatchObject({ logRetentionDays: 60, promptPolicy: 'full' })
    const read = await invoke(api, { method: 'GET', path: '/api/d/service-settings' })
    expect((read.result as { logRetentionDays: number }).logRetentionDays).toBe(60)
  })

  it('reads and saves Pactor appearance and navigation settings', async () => {
    const { api } = setup()
    const initial = await invoke(api, { method: 'GET', path: '/api/d/appearance-settings' })
    expect(initial.result).toMatchObject({ schemaVersion: 1, appearance: { colorMode: 'system', theme: null } })

    const saved = await invoke(api, {
      method: 'POST',
      path: '/api/d/appearance-settings',
      body: {
        schemaVersion: 1,
        appearance: { colorMode: 'dark', theme: 'bi-shan', density: 'default', font: { family: 'system', scale: 'default' } },
        navigation: { appearance: { background: 'glass' }, expanded: { presentation: { type: 'group' } } }
      }
    })
    expect(saved.result).toMatchObject({
      appearance: { colorMode: 'dark', theme: 'bi-shan' },
      navigation: { appearance: { background: 'glass' } }
    })
    const read = await invoke(api, { method: 'GET', path: '/api/d/appearance-settings' })
    expect(read.result).toMatchObject({ appearance: { theme: 'bi-shan' } })
  })

  it('lists route groups, publishes to gateway entrances and serves route monitoring', async () => {
    const { api } = setup()
    const list = await invoke(api, { method: 'GET', path: '/api/d/route-groups' })
    const listBody = list.result as {
      items: Array<{ code: string; published: boolean }>
      total: number
      templates: Array<{ id: string }>
      summary: { totalGroups: number; gatewayEntranceCount: number }
    }
    expect(listBody.total).toBeGreaterThanOrEqual(4)
    expect(listBody.templates.map((item) => item.id)).toContain('failover')
    expect(listBody.summary.gatewayEntranceCount).toBeGreaterThan(0)

    const detail = await invoke(api, { method: 'GET', path: '/api/d/route-groups/enterprise-general' })
    const group = detail.result as { name: string; routes: Array<{ routeCode: string }>; gatewayEntrances: Array<{ code: string }>; decisions: unknown[] }
    expect(group.name).toBe('企业通用对话')
    expect(group.routes.length).toBe(2)
    expect(group.gatewayEntrances.map((item) => item.code)).toContain('mobile-app')
    expect(group.decisions.length).toBeGreaterThan(0)

    const created = await invoke(api, {
      method: 'POST',
      path: '/api/d/route-groups',
      body: {
        name: '测试路由组',
        customerName: '测试客户',
        strategy: 'FAILOVER',
        primaryRouteCode: 'general-chat',
        fallbackRouteCode: 'finance-pool',
        entranceCode: 'agent-bot'
      }
    })
    const createdGroup = created.result as { code: string; published: boolean; strategyLabel: string; routeCodes: string[] }
    expect(createdGroup).toMatchObject({ published: false, strategyLabel: '故障切换', routeCodes: ['general-chat', 'finance-pool'] })

    const published = await invoke(api, { method: 'POST', path: `/api/d/route-groups/${createdGroup.code}/publish` })
    expect(published.result).toMatchObject({ published: true, status: 'enabled', statusLabel: '启用' })
    const clients = await invoke(api, { method: 'GET', path: '/api/d/clients', query: { code: 'agent-bot' } })
    const agent = (clients.result as { items: Array<{ authRoutes: Array<{ code: string }> }> }).items[0]!
    expect(agent.authRoutes.map((item) => item.code)).toEqual(expect.arrayContaining(['general-chat', 'finance-pool']))

    const monitor = await invoke(api, { method: 'GET', path: '/api/d/route-monitor' })
    const monitorBody = monitor.result as {
      summary: { activeGroups: number; publishedGroups: number }
      groups: Array<{ code: string }>
      routes: Array<{ code: string }>
      decisions: Array<{ routeGroupCode: string }>
    }
    expect(monitorBody.summary.activeGroups).toBeGreaterThan(0)
    expect(monitorBody.groups.map((item) => item.code)).toContain('enterprise-general')
    expect(monitorBody.routes.map((item) => item.code)).toContain('general-chat')
    expect(monitorBody.decisions.length).toBeGreaterThan(0)
  })

  it('simulates model/client debug calls and streams SSE events', async () => {
    const { api } = setup()
    const modelInvoke = await invoke(api, { method: 'POST', path: '/api/d/debug/model-invoke', body: { modelCode: 'openai~o4-mini', text: 'ping' } })
    expect(modelInvoke.result).toMatchObject({ status: 200 })
    expect((modelInvoke.result as { reply: string }).reply).toContain('Nexmux')

    const clientInvoke = await invoke(api, {
      method: 'POST',
      path: '/api/d/debug/client-invoke',
      body: { clientCode: 'mobile-app', routeCode: 'general-chat', text: 'hello' }
    })
    const clientResult = clientInvoke.result as { status: number; requestJson: string; responseJson: string; target: string }
    expect(clientResult.status).toBe(200)
    expect(clientResult.target).toContain('OpenAI')
    expect(JSON.parse(clientResult.requestJson)).toBeTruthy()

    const denied = await invoke(api, {
      method: 'POST',
      path: '/api/d/debug/client-invoke',
      body: { clientCode: 'data-job', routeCode: 'general-chat', text: 'hello' }
    })
    expect((denied.result as { status: number }).status).toBe(403)

    const streamRoute = api.match('POST', '/api/d/debug/model-invoke/stream')
    expect(streamRoute?.responseMode).toBe('sse')
    const stream = (await streamRoute!.handler({
      headers: {},
      body: { modelCode: 'openai~o4-mini', text: 'stream test' },
      query: {},
      params: {},
      requestId: 'test',
      signal: new AbortController().signal,
      context: {
        applicationId: 'nexmux-console',
        realm: 'admin',
        requestId: 'test',
        traceId: 'test',
        principal: { id: 'anonymous', kind: 'anonymous' },
        scope: { type: 'system' },
        locale: 'zh-CN',
        timezone: 'UTC'
      }
    })) as AsyncIterable<{ event?: string; data: unknown }>
    const events: Array<{ event?: string; data: unknown }> = []
    for await (const event of stream) events.push(event)
    expect(events.some((event) => event.event === 'debug-meta')).toBe(true)
    expect(events.at(-1)?.data).toBe('[DONE]')
    expect(events.some((event) => String(event.data).includes('choices'))).toBe(true)
  })

  it('cleans up store state when the Cordis component unloads', async () => {
    const { api, dispose } = setup()
    dispose()
    await expect(invoke(api, { method: 'POST', path: '/api/d/ops/model-create', body: { modelCode: 'x', displayName: 'x', primaryProviderCode: 'openai' } })).rejects.toThrow(
      'Mock store has been disposed'
    )
  })
})
