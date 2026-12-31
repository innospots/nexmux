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

    const rows = (all.result as { items: Array<{ code: string; available: boolean; availableModelCount: number; modelCount: number }> }).items
    const openai = rows.find((item) => item.code === 'openai')
    expect(openai).toMatchObject({ available: true, availableModelCount: 2 })
    const dashscope = rows.find((item) => item.code === 'dashscope')
    expect(dashscope).toMatchObject({ available: false, availableModelCount: 0 })
  })

  it('lists curated provider templates and connects one with prefilled basics', async () => {
    const { api } = setup()
    const catalog = await invoke(api, { method: 'GET', path: '/api/d/provider-templates', query: { category: 'relay' } })
    const catalogBody = catalog.result as {
      items: Array<{ code: string; installed: boolean; icon: string; models: string[]; category: string }>
      counts: { all: number; installed: number; available: number }
      filters: { category: Array<{ value: string }> }
    }
    expect(catalogBody.items.length).toBeGreaterThan(0)
    expect(catalogBody.items.every((item) => item.category === 'relay' && item.installed === false && item.icon !== '')).toBe(true)
    expect(catalogBody.filters.category.map((item) => item.value)).toEqual(['all', 'vendor', 'cloud', 'relay', 'local'])
    expect(catalogBody.counts.installed).toBe(6)

    const detail = await invoke(api, { method: 'GET', path: '/api/d/provider-templates/openai' })
    expect(detail.result).toMatchObject({ code: 'openai', installed: true, icon: 'zap', protocol: 'openai-responses' })
    await expectError(invoke(api, { method: 'GET', path: '/api/d/provider-templates/missing' }), 'RESOURCE.NOT_FOUND')

    const created = await invoke(api, {
      method: 'POST',
      path: '/api/d/ops/provider-create',
      body: { templateCode: 'google-gemini', apiKey: 'gemini-secret' }
    })
    const provider = created.result as { code: string; icon: string; protocol: string; available: boolean; availableModelCount: number; status: string; keyStatus: string }
    expect(provider).toMatchObject({
      code: 'google-gemini',
      icon: 'globe',
      protocol: 'google-generative-ai',
      available: true,
      availableModelCount: 2,
      status: 'enabled',
      keyStatus: 'configured'
    })
    const after = await invoke(api, { method: 'GET', path: '/api/d/provider-templates/google-gemini' })
    expect(after.result).toMatchObject({ installed: true, installedProviderCode: 'google-gemini', installedAvailable: true })
    const duplicated = await invoke(api, {
      method: 'POST',
      path: '/api/d/ops/provider-create',
      body: { templateCode: 'google-gemini', apiKey: 'again' }
    })
    expect(duplicated.result).toMatchObject({
      code: 'google-gemini-2',
      displayName: 'Google Gemini 2',
      available: true,
      availableModelCount: 2
    })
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

    const custom = await invoke(api, {
      method: 'POST',
      path: '/api/d/ops/provider-create',
      body: {
        displayName: 'Relay X',
        baseUrl: 'https://relay.example.com/v1',
        defaultProtocol: 'anthropic-messages',
        icon: 'network',
        apiKey: 'relay-secret',
        models: 'claude-sonnet-4, claude-haiku-4',
        priceMultiplier: '1.2',
        retryCount: 2
      }
    })
    expect(custom.result).toMatchObject({
      code: 'relay-x',
      icon: 'network',
      protocol: 'anthropic-messages',
      available: true,
      availableModelCount: 2,
      advanced: { priceMultiplier: '1.2', retryCount: 2 }
    })

    const saved = await invoke(api, {
      method: 'POST',
      path: '/api/d/ops/provider-save',
      query: { code: 'openai' },
      body: {
        displayName: 'OpenAI',
        contextWindow: '256k',
        priceMultiplier: '1.5',
        keyItems: [
          { id: 'k1', name: '主密钥', masked: 'sk-••••••••a1', enabled: true },
          { id: 'k2', name: '备用密钥', masked: 'sk-••••••••b2', enabled: false }
        ],
        headers: 'X-Tenant-Id: demo',
        timeMultipliers: [
          { id: 'slot-1', days: ['mon', 'wed'], start: '22:00', end: '06:00', rate: '0.8', scope: 'all', modelIds: [] },
          { id: 'slot-2', days: [], start: '09:00', end: '12:00', rate: '1.5', scope: 'models', modelIds: ['gpt-4o'] }
        ]
      }
    })
    expect(saved.result).toMatchObject({
      code: 'openai',
      maskedKey: '•••••••• (1/2 个密钥生效)',
      advanced: { contextWindow: '256k', priceMultiplier: '1.5', headers: 'X-Tenant-Id: demo' }
    })
    expect((saved.result as { advanced: { keyItems: Array<{ enabled: boolean }>; timeMultipliers: unknown[] } }).advanced.keyItems.length).toBe(2)
    expect((saved.result as { advanced: { timeMultipliers: unknown[] } }).advanced.timeMultipliers.length).toBe(2)
    expect((saved.result as { timeMultipliersText: string }).timeMultipliersText).toContain('周一、周三 22:00-06:00 ×0.8 · 整体')
    expect((saved.result as { timeMultipliersText: string }).timeMultipliersText).toContain('每天 09:00-12:00 ×1.5 · 指定模型（gpt-4o）')
  })

  it('supports quick onboarding: detect protocol, validate key/model, discover models and fetch icon', async () => {
    const { api } = setup()
    const detected = await invoke(api, { method: 'POST', path: '/api/d/ops/provider-detect-protocol', body: { baseUrl: 'https://api.anthropic.com/v1' } })
    expect(detected.result).toMatchObject({ protocol: 'anthropic-messages', label: 'Anthropic 兼容' })

    const ok = await invoke(api, {
      method: 'POST',
      path: '/api/d/ops/provider-quick-test',
      body: { baseUrl: 'https://api.openai.com/v1', protocol: 'openai-responses', apiKey: 'sk-valid-key' }
    })
    expect(ok.result).toMatchObject({ ok: true, protocolOk: true, keyOk: true, modelOk: true })

    const badKey = await invoke(api, {
      method: 'POST',
      path: '/api/d/ops/provider-quick-test',
      body: { baseUrl: 'https://api.openai.com/v1', protocol: 'openai-responses', apiKey: 'invalid-key' }
    })
    expect(badKey.result).toMatchObject({ ok: false, protocolOk: true, keyOk: false })

    const badModel = await invoke(api, {
      method: 'POST',
      path: '/api/d/ops/provider-quick-test',
      body: { baseUrl: 'https://api.openai.com/v1', protocol: 'openai-responses', apiKey: 'sk-valid-key', model: 'invalid-model' }
    })
    expect(badModel.result).toMatchObject({ ok: false, keyOk: true, modelOk: false })

    const discovered = await invoke(api, {
      method: 'POST',
      path: '/api/d/ops/provider-discover-models',
      body: { baseUrl: 'https://api.openai.com/v1', protocol: 'openai-completions', apiKey: 'sk-valid-key' }
    })
    expect((discovered.result as { items: Array<{ id: string }> }).items.map((item) => item.id)).toContain('gpt-4o')

    const icon = await invoke(api, { method: 'POST', path: '/api/d/ops/provider-fetch-icon', body: { baseUrl: 'https://api.anthropic.com/v1' } })
    expect(icon.result).toMatchObject({ icon: 'sparkles', host: 'api.anthropic.com' })
  })

  it('exposes grouped model catalog view with manual add, model test and cache clear', async () => {
    const { api } = setup()
    const view = await invoke(api, { method: 'GET', path: '/api/d/providers/openai/models-view' })
    const body = view.result as {
      groups: Array<{ label: string; models: Array<{ id: string; selected: boolean; contextLabel: string }> }>
      filters: Array<{ value: string }>
      total: number
      selectedCount: number
      cached: boolean
    }
    expect(body.filters.map((item) => item.value)).toEqual(['all', 'selected'])
    expect(body.groups.length).toBeGreaterThan(1)
    expect(body.total).toBeGreaterThanOrEqual(2)
    expect(body.selectedCount).toBeGreaterThan(0)
    expect(body.cached).toBe(false)

    const selectedOnly = await invoke(api, { method: 'GET', path: '/api/d/providers/openai/models-view', query: { filter: 'selected' } })
    const selectedBody = selectedOnly.result as { groups: Array<{ models: Array<{ selected: boolean }> }>; filteredTotal: number }
    expect(selectedBody.groups.flatMap((group) => group.models).every((model) => model.selected)).toBe(true)

    const checkOk = await invoke(api, { method: 'POST', path: '/api/d/providers/openai/models-check', body: { modelId: 'gpt-4o' } })
    expect(checkOk.result).toMatchObject({ id: 'gpt-4o', ok: true })
    const checkFail = await invoke(api, { method: 'POST', path: '/api/d/providers/openai/models-check', body: { modelId: 'invalid-model' } })
    expect(checkFail.result).toMatchObject({ id: 'invalid-model', ok: false })

    const added = await invoke(api, { method: 'POST', path: '/api/d/providers/openai/models-add', body: { modelId: 'gpt-5-preview' } })
    expect(added.result).toMatchObject({ id: 'gpt-5-preview', name: 'gpt-5-preview', selected: true })

    const savedSettings = await invoke(api, {
      method: 'POST',
      path: '/api/d/providers/openai/models-settings',
      body: {
        modelId: 'gpt-4o',
        settings: {
          displayName: 'GPT-4o 主力',
          aliasOf: 'gpt-4o',
          contextWindow: '256000',
          maxOutput: '32768',
          reasoningEffort: 'high',
          priceInput: '2.5',
          priceOutput: '10',
          priceCacheRead: '1.25',
          priceCacheWrite: '0',
          priceLongContext: '5',
          supportsImage: true,
          protocol: 'openai-responses',
          thinkingLevels: ['medium', 'high'],
          headers: [{ key: 'X-Tenant', value: 'demo' }],
          systemPrompt: '你是模型路由助手'
        }
      }
    })
    expect(savedSettings.result).toMatchObject({
      id: 'gpt-4o',
      name: 'GPT-4o 主力',
      configured: true,
      settings: {
        displayName: 'GPT-4o 主力',
        reasoningEffort: 'high',
        supportsImage: true,
        protocol: 'openai-responses',
        thinkingLevels: ['medium', 'high']
      }
    })
    const viewAfterSave = await invoke(api, { method: 'GET', path: '/api/d/providers/openai/models-view' })
    const gpt4o = (viewAfterSave.result as { groups: Array<{ models: Array<{ id: string; configured: boolean; name: string }> }> }).groups
      .flatMap((group) => group.models)
      .find((model) => model.id === 'gpt-4o')
    expect(gpt4o).toMatchObject({ configured: true, name: 'GPT-4o 主力' })

    const tested = await invoke(api, { method: 'POST', path: '/api/d/providers/openai/models-test', body: {} })
    expect(tested.result).toMatchObject({ failed: 0 })
    expect((tested.result as { passed: number; results: unknown[] }).results.length).toBeGreaterThan(0)

    await invoke(api, { method: 'GET', path: '/api/d/providers/openai/pull-models' })
    await invoke(api, { method: 'POST', path: '/api/d/providers/openai/model-cache/clear', body: {} })
    const afterClear = await invoke(api, { method: 'GET', path: '/api/d/providers/openai/models-view' })
    expect((afterClear.result as { cached: boolean }).cached).toBe(false)
  })

  it('returns raw connection-test results and cached pull-model catalog with dynamic selection', async () => {
    const { api } = setup()
    const ok = await invoke(api, { method: 'POST', path: '/api/d/ops/provider-connection-test', query: { code: 'openai' } })
    expect(ok.result).toMatchObject({ ok: true })
    const fail = await invoke(api, { method: 'POST', path: '/api/d/ops/provider-connection-test', query: { code: 'dashscope' } })
    expect(fail.result).toMatchObject({ ok: false })

    const pull = await invoke(api, { method: 'GET', path: '/api/d/providers/openai/pull-models' })
    const first = pull.result as {
      items: Array<{ id: string; local: string; enabled?: boolean }>
      total: number
      cached: boolean
      ttlSeconds: number
    }
    expect(first.items.length).toBeGreaterThan(0)
    expect(first.items.every((row) => row.local === '已存在' || row.local === '新增')).toBe(true)
    expect(first.cached).toBe(false)
    expect(first.ttlSeconds).toBe(300)

    const cached = await invoke(api, { method: 'GET', path: '/api/d/providers/openai/pull-models' })
    expect((cached.result as { cached: boolean }).cached).toBe(true)
    const refreshed = await invoke(api, { method: 'GET', path: '/api/d/providers/openai/pull-models', query: { refresh: 'true' } })
    expect((refreshed.result as { cached: boolean }).cached).toBe(false)

    // Empty selection => pull and enable all catalog models.
    const all = await invoke(api, { method: 'POST', path: '/api/d/providers/openai/pull-models/apply', body: { selectedModelIds: [] } })
    expect(all.result).toMatchObject({ providerCode: 'openai', mode: 'all', selectedModelIds: [], cached: true })
    expect((all.result as { enabled: number }).enabled).toBe(first.total)

    // Non-empty selection => provider only uses the chosen dynamic models.
    const selected = await invoke(api, {
      method: 'POST',
      path: '/api/d/providers/openai/pull-models/apply',
      body: { selectedModelIds: ['gpt-4.1', 'o3-mini'] }
    })
    expect(selected.result).toMatchObject({
      providerCode: 'openai',
      mode: 'selected',
      appliedModelIds: ['gpt-4.1', 'o3-mini'],
      selectedModelIds: ['gpt-4.1', 'o3-mini']
    })
    const detail = await invoke(api, { method: 'GET', path: '/api/d/providers/openai' })
    const record = detail.result as { availableModelCount: number; modelCount: number; advanced: { selectedModelIds: string[] } }
    expect(record.availableModelCount).toBe(2)
    expect(record.modelCount).toBe(first.total)
    expect(record.advanced.selectedModelIds).toEqual(['gpt-4.1', 'o3-mini'])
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

  it('creates and updates a route model-group config with members, rules and strategy', async () => {
    const { api } = setup()
    const created = await invoke(api, {
      method: 'POST',
      path: '/api/d/ops/route-create',
      body: {
        code: 'deepseek-group',
        alias: 'deepseek-group',
        name: 'DeepSeek 模型组',
        remark: '工作密钥使用',
        candidates: [
          { modelCode: 'openai~gpt-4o', status: 'enabled' },
          { modelCode: 'deepseek~deepseek-r1', status: 'enabled' }
        ],
        groupConfig: {
          remark: '工作密钥使用',
          exposeMembers: true,
          patterns: ['openrouter/*:free'],
          members: [
            { modelCode: 'openai~gpt-4o', modelName: 'gpt-4o', providerSummary: 'OpenAI', enabled: true },
            { modelCode: 'deepseek~deepseek-r1', modelName: 'DeepSeek R1', providerSummary: 'DeepSeek', enabled: false }
          ],
          rules: [
            {
              id: 'rule-1',
              conditions: [{ id: 'c1', type: 'intent', typeLabel: '意图是', value: '规划、设计' }],
              targetModelCode: 'deepseek~deepseek-r1',
              targetModelCodes: ['deepseek~deepseek-r1', 'openai~gpt-4o']
            }
          ],
          strategy: 'use_then_switch',
          strategyLabel: '用完再换',
          sessionStickiness: '整个会话',
          rateLimitBehavior: '排到最后',
          intentModelCodes: ['openai~gpt-4o', 'deepseek~deepseek-r1']
        }
      }
    })
    const route = created.result as {
      code: string
      alias: string
      groupConfig: {
        exposeMembers: boolean
        strategyLabel: string
        members: Array<{ enabled: boolean }>
        rules: Array<{ targetModelCode: string }>
        sessionStickiness: string
        intentModelCodes: string[]
      }
    }
    expect(route).toMatchObject({ code: 'deepseek-group', alias: 'deepseek-group' })
    expect(route.groupConfig).toMatchObject({
      exposeMembers: true,
      strategyLabel: '用完再换',
      sessionStickiness: '整个会话',
      rateLimitBehavior: '排到最后',
      intentModelCodes: ['openai~gpt-4o', 'deepseek~deepseek-r1']
    })
    expect(route.groupConfig.members.map((member) => member.enabled)).toEqual([true, false])
    expect(route.groupConfig.rules[0]?.targetModelCode).toBe('deepseek~deepseek-r1')
    expect((route.groupConfig.rules[0] as unknown as { targetModelCodes: string[] }).targetModelCodes).toEqual([
      'deepseek~deepseek-r1',
      'openai~gpt-4o'
    ])

    const saved = await invoke(api, {
      method: 'POST',
      path: '/api/d/ops/route-save',
      query: { code: 'deepseek-group' },
      body: {
        name: 'DeepSeek 模型组（改）',
        groupConfig: {
          ...route.groupConfig,
          exposeMembers: false,
          rules: [],
          strategy: 'speed_first',
          strategyLabel: '速度优先'
        }
      }
    })
    expect(saved.result).toMatchObject({
      name: 'DeepSeek 模型组（改）',
      groupConfig: { exposeMembers: false, strategyLabel: '速度优先', rules: [] }
    })
  })

  it('lists route templates and smart-creates routes from natural language', async () => {
    const { api } = setup()
    const templates = await invoke(api, { method: 'GET', path: '/api/d/route-templates' })
    const templateBody = templates.result as {
      items: Array<{
        id: string
        name: string
        strategyLabel: string
        memberModelCodes: string[]
        rules?: unknown[]
      }>
    }
    expect(templateBody.items.length).toBeGreaterThanOrEqual(5)
    const coding = templateBody.items.find((item) => item.id === 'coding-assistant')
    expect(coding).toMatchObject({ name: '代码助手', strategyLabel: '额度优先' })
    expect(coding?.memberModelCodes).toContain('anthropic~claude-sonnet-4')
    expect(coding?.rules?.length).toBe(1)

    const smart = await invoke(api, {
      method: 'POST',
      path: '/api/d/ops/route-smart-create',
      body: { prompt: '创建一个代码助手路由，优先用 Claude 处理编程问题，失败时切换到 DeepSeek R1' }
    })
    const result = smart.result as {
      route: {
        code: string
        name: string
        status: string
        groupConfig: {
          strategyLabel: string
          members: Array<{ modelCode: string }>
          rules: Array<{ conditions: Array<{ type: string }>; targetModelCode: string }>
        }
      }
      summary: string
      generator: { modelCode: string; modelName: string; providerName: string; auto: boolean }
      interpretation: { memberCount: number; ruleCount: number }
    }
    expect(result.generator).toEqual({
      modelCode: 'openai~o4-mini',
      modelName: 'o4-mini',
      providerName: 'OpenAI',
      auto: true
    })
    expect(result.route.name).toBe('代码助手路由')
    expect(result.route.status).toBe('draft')
    expect(result.route.code).toContain('coding-route')
    expect(result.route.groupConfig.strategyLabel).toBe('按顺序')
    expect(result.route.groupConfig.members.map((member) => member.modelCode)).toEqual(
      expect.arrayContaining(['anthropic~claude-sonnet-4', 'deepseek~deepseek-r1'])
    )
    expect(result.route.groupConfig.rules.length).toBeGreaterThan(0)
    expect(result.route.groupConfig.rules[0]?.conditions[0]?.type).toBe('intent')
    expect(result.summary).toContain('已由 OpenAI · o4-mini 生成草稿')
    expect(result.interpretation.memberCount).toBe(result.route.groupConfig.members.length)

    const multimodal = await invoke(api, {
      method: 'POST',
      path: '/api/d/ops/route-smart-create',
      body: {
        prompt: '把 gpt-4o 和 Claude Sonnet 4 组成轮流分流路由，带图片时优先 gpt-4o',
        modelCode: 'anthropic~claude-sonnet-4'
      }
    })
    const multimodalResult = multimodal.result as {
      route: {
        groupConfig: {
          strategyLabel: string
          imageMode: string
          members: Array<{ modelCode: string }>
          rules: Array<{ conditions: Array<{ type: string }>; targetModelCode: string }>
        }
      }
      generator: { modelCode: string; modelName: string; providerName: string; auto: boolean }
      summary: string
    }
    expect(multimodalResult.generator).toEqual({
      modelCode: 'anthropic~claude-sonnet-4',
      modelName: 'Claude Sonnet 4',
      providerName: 'Anthropic',
      auto: false
    })
    expect(multimodalResult.summary).toContain('Anthropic · Claude Sonnet 4')
    expect(multimodalResult.route.groupConfig.strategyLabel).toBe('轮流')
    expect(multimodalResult.route.groupConfig.imageMode).toBe('附一张小图')
    expect(multimodalResult.route.groupConfig.members.map((member) => member.modelCode)).toEqual([
      'openai~gpt-4o',
      'anthropic~claude-sonnet-4'
    ])
    expect(multimodalResult.route.groupConfig.rules[0]).toMatchObject({
      targetModelCode: 'openai~gpt-4o'
    })
    expect(multimodalResult.route.groupConfig.rules[0]?.conditions[0]?.type).toBe('has_image')

    await expectError(
      invoke(api, { method: 'POST', path: '/api/d/ops/route-smart-create', body: { prompt: '   ' } }),
      'BUSINESS.RULE_VIOLATION'
    )
    await expectError(
      invoke(api, {
        method: 'POST',
        path: '/api/d/ops/route-smart-create',
        body: { prompt: '创建一个测试路由', modelCode: 'dashscope~qwen3.5-flash' }
      }),
      'BUSINESS.RULE_VIOLATION'
    )
  })

  it('creates, publishes, disables and rolls back routes', async () => {
    const { api } = setup()
    const list = await invoke(api, { method: 'GET', path: '/api/d/routes', query: { status: 'enabled', type: 'pool', tags: 'finance' } })
    const listBody = list.result as { items: Array<{ code: string }>; filters: { status: unknown[]; type: unknown[]; tags: unknown[] } }
    expect(listBody.items.map((item) => item.code)).toEqual(['finance-pool'])
    expect(listBody.filters.type.length).toBe(4)
    const byKeyword = await invoke(api, { method: 'GET', path: '/api/d/routes', query: { keyword: '金融' } })
    expect((byKeyword.result as { items: Array<{ code: string }> }).items.map((item) => item.code)).toEqual(['finance-pool'])
    const byModel = await invoke(api, { method: 'GET', path: '/api/d/routes', query: { keyword: 'o4-mini' } })
    expect((byModel.result as { items: Array<{ code: string }>; total: number }).total).toBeGreaterThan(0)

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
    const detail = await invoke(api, { method: 'GET', path: '/api/d/clients/mobile-app' })
    const detailBody = detail.result as {
      appKeys: Array<{ id: string; name: string; version: number; isDefault?: boolean }>
      externalProtocol: string
      externalProtocols: string[]
      externalProtocolsText: string
      externalPath: string
      allowModelList: boolean
    }
    expect(detailBody.externalProtocol).toBe('OpenAI / Chat Completions')
    expect(detailBody.externalProtocols).toEqual(['openai-chat'])
    expect(detailBody.externalProtocolsText).toBe('OpenAI / Chat Completions')
    expect(detailBody.allowModelList).toBe(true)
    expect(detailBody.externalPath).toBe('/gw/mobile-app/v1/chat/completions')
    expect(detailBody.appKeys.map((item) => item.id)).toEqual(['gw-ak-VHJTyOxe', 'gw-ak-VHJTyBackup'])

    const agentDetail = await invoke(api, { method: 'GET', path: '/api/d/clients/agent-bot' })
    const agentBody = agentDetail.result as {
      externalProtocols: string[]
      externalProtocolsText: string
      allowModelList: boolean
    }
    expect(agentBody.externalProtocols).toEqual(['openai-chat', 'openai-responses'])
    expect(agentBody.externalProtocolsText).toBe('OpenAI / Chat Completions、OpenAI / Responses')
    expect(agentBody.allowModelList).toBe(false)

    const createdKey = await invoke(api, {
      method: 'POST',
      path: '/api/d/clients/cl-mobile-app/app-keys',
      body: { name: '测试密钥' }
    })
    const createdKeyBody = createdKey.result as {
      appKey: { id: string; name: string; version: number; isDefault?: boolean }
      appKeyPlaintext: string
      client: { appKeys: Array<{ id: string }> }
    }
    expect(createdKeyBody.appKey).toMatchObject({ name: '测试密钥', version: 1, isDefault: false })
    expect(createdKeyBody.appKeyPlaintext).toContain('sk-nm-mock-')
    expect(createdKeyBody.client.appKeys.length).toBe(3)

    const rotatedOne = await invoke(api, {
      method: 'POST',
      path: `/api/d/clients/cl-mobile-app/app-keys/${createdKeyBody.appKey.id}/rotate`,
      body: {}
    })
    expect(rotatedOne.result).toMatchObject({
      clientId: 'cl-mobile-app',
      keyId: createdKeyBody.appKey.id,
      appKeyVersion: 2
    })
    expect((rotatedOne.result as { appKeyPlaintext: string }).appKeyPlaintext).toContain('rotated')
    const afterRotate = await invoke(api, { method: 'GET', path: '/api/d/clients/mobile-app' })
    const afterKeys = (afterRotate.result as { appKeys: Array<{ id: string; version: number }> }).appKeys
    expect(afterKeys.find((item) => item.id === createdKeyBody.appKey.id)?.version).toBe(2)
    expect(afterKeys.find((item) => item.id === 'gw-ak-VHJTyOxe')?.version).toBe(2)

    const list = await invoke(api, { method: 'GET', path: '/api/d/clients', query: { status: 'enabled' } })
    const body = list.result as { items: Array<{ code: string; status: string }> }
    expect(body.items.every((item) => item.status === 'enabled')).toBe(true)
    expect(body.items.map((item) => item.code)).toEqual(['mobile-app', 'web-portal'])

    const expired = await invoke(api, { method: 'GET', path: '/api/d/clients', query: { status: 'expired' } })
    expect((expired.result as { items: Array<{ code: string }> }).items.map((item) => item.code)).toEqual(['agent-bot'])

    const byName = await invoke(api, { method: 'GET', path: '/api/d/clients', query: { keyword: '门户' } })
    expect((byName.result as { items: Array<{ code: string }> }).items.map((item) => item.code)).toEqual(['web-portal'])
    const byCode = await invoke(api, { method: 'GET', path: '/api/d/clients', query: { keyword: 'agent' } })
    expect((byCode.result as { items: Array<{ code: string }> }).items.map((item) => item.code)).toEqual(['agent-bot'])

    await expectError(
      invoke(api, { method: 'POST', path: '/api/d/clients', body: { clientCode: 'mobile-app', displayName: 'dup' } }),
      'RESOURCE.CONFLICT'
    )
    const created = await invoke(api, {
      method: 'POST',
      path: '/api/d/clients',
      body: {
        clientCode: 'demo-client',
        displayName: 'Demo Client',
        externalProtocols: ['openai-chat', 'openai-responses'],
        allowModelList: false,
        routeIds: ['rt-general-chat'],
        quotaSpec: '[{"name":"q1","quotaType":"lifetime","metric":"TOTAL_TOKEN","limit":5000,"mode":"soft"}]',
        rateLimitSpec: '[{"name":"r1","limitType":"RPM","limit":60}]'
      }
    })
    const createdBody = created.result as {
      client: {
        id: string
        code: string
        appKeyId: string
        routeCount: number
        externalProtocols: string[]
        allowModelList: boolean
      }
      appKeyPlaintext: string
    }
    expect(createdBody.client.code).toBe('demo-client')
    expect(createdBody.client.routeCount).toBe(1)
    expect(createdBody.client.externalProtocols).toEqual(['openai-chat', 'openai-responses'])
    expect(createdBody.client.allowModelList).toBe(false)
    expect(createdBody.appKeyPlaintext).toContain('sk-nm-mock')

    const updated = await invoke(api, {
      method: 'PUT',
      path: `/api/d/clients/${createdBody.client.id}`,
      body: { externalProtocols: ['anthropic-messages'], allowModelList: true }
    })
    expect(updated.result).toMatchObject({
      externalProtocols: ['anthropic-messages'],
      externalProtocolsText: 'Anthropic / Messages',
      allowModelList: true
    })

    const toggledSpec = await invoke(api, {
      method: 'PUT',
      path: `/api/d/clients/${createdBody.client.id}`,
      body: {
        quotaSpec: JSON.stringify([
          { name: 'q1', quotaType: 'lifetime', metric: 'TOTAL_TOKEN', limit: 5000, mode: 'soft', status: 'disabled' }
        ]),
        rateLimitSpec: JSON.stringify([
          { name: 'r1', limitType: 'RPM', limit: 60, status: 'disabled' }
        ])
      }
    })
    const toggled = toggledSpec.result as {
      quotas: Array<{ name: string; status: string }>
      rateLimits: Array<{ name: string; status: string }>
    }
    expect(toggled.quotas.find((item) => item.name === 'q1')?.status).toBe('disabled')
    expect(toggled.rateLimits.find((item) => item.name === 'r1')?.status).toBe('disabled')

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
    const fromClient = await invoke(api, {
      method: 'POST',
      path: '/api/d/client-templates',
      body: { templateCode: 'from-mobile', displayName: '移动模板', sourceClientCode: 'mobile-app' }
    })
    const fromClientBody = fromClient.result as {
      code: string
      externalProtocols: string[]
      allowModelList: boolean
      authRoutes: unknown[]
      quotas: unknown[]
      rateLimits: unknown[]
      sourceClientCode: string
    }
    expect(fromClientBody).toMatchObject({
      code: 'from-mobile',
      externalProtocols: ['openai-chat'],
      allowModelList: true,
      sourceClientCode: 'mobile-app'
    })
    expect(fromClientBody.authRoutes.length).toBe(2)
    expect(fromClientBody.quotas.length).toBe(2)
    expect(fromClientBody.rateLimits.length).toBe(1)
    const removed = await invoke(api, { method: 'DELETE', path: `/api/d/client-templates/${fromClientBody.code}` })
    expect(removed.result).toMatchObject({ code: 'from-mobile' })
    await expectError(invoke(api, { method: 'GET', path: '/api/d/client-templates/from-mobile' }), 'RESOURCE.NOT_FOUND')
    const existing = await invoke(api, { method: 'GET', path: '/api/d/client-templates/team-default/created-clients' })
    expect((existing.result as Array<{ code: string }>).map((item) => item.code)).toEqual(['mobile-app'])
    const disabled = await invoke(api, { method: 'POST', path: `/api/d/client-templates/${template.id}/disable` })
    expect((disabled.result as { status: string }).status).toBe('disabled')
  })

  it('serves logs, costs, stats, audits and settings with filtering and 404s', async () => {
    const { api } = setup()
    const logs = await invoke(api, { method: 'GET', path: '/api/d/call-logs', query: { status: 'error' } })
    const logsBody = logs.result as {
      items: Array<{ id: string; status: string; requestedAt?: string }>
      filteredText: string
      retentionDays: number
    }
    expect(logsBody.items.length).toBeGreaterThanOrEqual(2)
    expect(logsBody.items.every((item) => item.status === 'error')).toBe(true)
    expect(logsBody.filteredText).toContain('条')
    expect(logsBody.retentionDays).toBe(30)
    const ranged = await invoke(api, { method: 'GET', path: '/api/d/call-logs', query: { start: '2026-12-27', end: '2026-12-27' } })
    const rangedBody = ranged.result as { items: Array<{ requestedAt?: string }>; total: number }
    expect(rangedBody.items.length).toBeGreaterThan(0)
    expect(rangedBody.items.every((item) => (item.requestedAt ?? '').startsWith('2026-12-27'))).toBe(true)
    const detail = await invoke(api, { method: 'GET', path: '/api/d/call-logs/req-9f2a1c4d' })
    const detailBody = detail.result as {
      trace: unknown[]
      retentionDays: number
      retentionUntil: string
      promptMessages: Array<{ role: string; content: string }>
      responseContent: string
    }
    expect(detailBody.trace.length).toBeGreaterThan(0)
    expect(detailBody.retentionDays).toBe(30)
    expect(detailBody.retentionUntil).toBe('2027-01-27')
    expect(detailBody.promptMessages).toEqual([{ role: 'user', content: '你好，请介绍一下 Nexmux' }])
    expect(detailBody.responseContent).toContain('Nexmux 是统一模型网关与控制台')
    await expectError(invoke(api, { method: 'GET', path: '/api/d/call-logs/missing' }), 'RESOURCE.NOT_FOUND')

    const options = await invoke(api, { method: 'GET', path: '/api/d/request-log-model-options' })
    const optionsBody = options.result as {
      items: unknown[]
      providers: unknown[]
      protocols: unknown[]
      routeGroups: unknown[]
      gateways: unknown[]
      routes: unknown[]
    }
    expect(optionsBody.items.length).toBeGreaterThan(0)
    expect(optionsBody.items[0]).toMatchObject({ value: 'all' })
    expect(optionsBody.providers.length).toBeGreaterThan(1)
    expect(optionsBody.protocols.length).toBeGreaterThan(1)
    expect(optionsBody.routeGroups.length).toBeGreaterThan(1)
    expect(optionsBody.gateways.length).toBeGreaterThan(1)
    expect(optionsBody.routes.length).toBeGreaterThan(1)

    const byGateway = await invoke(api, {
      method: 'GET',
      path: '/api/d/call-logs',
      query: { gateway: 'mobile-app', route: 'general-chat' }
    })
    const byGatewayBody = byGateway.result as {
      items: Array<{ application: string; routeCode: string }>
      total: number
    }
    expect(byGatewayBody.total).toBeGreaterThan(0)
    expect(
      byGatewayBody.items.every((item) => item.application === 'mobile-app' && item.routeCode === 'general-chat')
    ).toBe(true)
    expect('marginText' in detailBody).toBe(false)

    const costs = await invoke(api, { method: 'GET', path: '/api/d/costs', query: { model: 'o4-mini' } })
    expect((costs.result as { items: unknown[]; total: number }).total).toBeGreaterThan(0)
    const cost = await invoke(api, { method: 'GET', path: '/api/d/costs/req-9f2a1c4d' })
    expect((cost.result as { totalCost: string }).totalCost).toBe('0.0106')

    for (const path of ['/api/d/stats-dashboard', '/api/d/stats-model-usage', '/api/d/stats-provider-usage', '/api/d/stats-client-usage', '/api/d/stats-provider-availability']) {
      const response = await invoke(api, { method: 'GET', path })
      expect(response.result).toBeTruthy()
    }
    const dashboardWeek = await invoke(api, {
      method: 'GET',
      path: '/api/d/stats-dashboard',
      query: { start: '2026-12-24', end: '2026-12-30' }
    })
    const dashboardWeekBody = dashboardWeek.result as {
      range: { start: string; end: string; days: number }
      stats: {
        requests: string
        tokens: string
        successRate: string
        failures: string
        cost: string
        avgLatency: number
        avgDailyRequests: string
        deltas: { requests: { text: string; tone: string } }
      }
      trend: Array<{ t: string; 请求量: number; Token: number; 费用: number; '延迟 (ms)': number }>
      trendSummary: { requests: { total: string; peakDate: string }; tokens: { total: string } }
      models: Array<{ name: string; requestsText: string; percent: number; tokensText: string; costText: string; successRate: string; avgLatency: string }>
      providers: Array<{ name: string; requestsText: string; percent: number; successRate: string; avgLatency: string; costText: string }>
      gateways: Array<{ name: string; requestsText: string; percent: number; tokensText: string; costText: string }>
    }
    expect(dashboardWeekBody.range).toEqual({ start: '2026-12-24', end: '2026-12-30', days: 7 })
    expect(dashboardWeekBody.stats).toMatchObject({
      requests: '1,284',
      tokens: '4.3M',
      successRate: '98.6',
      failures: '18',
      cost: '$6.15',
      avgLatency: 410,
      avgDailyRequests: '183'
    })
    expect(dashboardWeekBody.stats.deltas.requests).toMatchObject({ tone: 'positive' })
    expect(dashboardWeekBody.stats.deltas.requests.text).toContain('+8.2%')
    expect(dashboardWeekBody.trend.map((row) => row.t)).toEqual([
      '12-24',
      '12-25',
      '12-26',
      '12-27',
      '12-28',
      '12-29',
      '12-30'
    ])
    expect(dashboardWeekBody.trend.reduce((sum, row) => sum + row.请求量, 0)).toBe(1284)
    expect(dashboardWeekBody.trendSummary.requests.total).toBe('1,284')
    expect(dashboardWeekBody.trendSummary.tokens.total).toBe('4.3M')
    expect(dashboardWeekBody.models[0]).toMatchObject({
      name: 'o4-mini',
      requestsText: '539',
      percent: 42,
      costText: '$2.56',
      successRate: '98.7%',
      avgLatency: '402ms'
    })
    expect(dashboardWeekBody.providers.map((row) => row.name)).toEqual(['OpenAI', 'Anthropic', 'DeepSeek'])
    expect(dashboardWeekBody.providers[0]).toMatchObject({ requestsText: '873', percent: 68, successRate: '98.6%' })
    expect(dashboardWeekBody.gateways.map((row) => row.name)).toEqual(['移动 App 网关', 'Web 门户网关', 'Agent 机器人网关'])
    expect(dashboardWeekBody.gateways[0]).toMatchObject({ requestsText: '616', percent: 48 })
    const dashboardDay = await invoke(api, {
      method: 'GET',
      path: '/api/d/stats-dashboard',
      query: { start: '2026-12-30', end: '2026-12-30' }
    })
    const dashboardDayBody = dashboardDay.result as {
      range: { days: number }
      stats: { requests: string; cost: string }
      trend: unknown[]
      trendSummary: { requests: { peakDate: string } }
    }
    expect(dashboardDayBody.range.days).toBe(1)
    expect(dashboardDayBody.trend).toHaveLength(1)
    expect(dashboardDayBody.trendSummary.requests.peakDate).toBe('12-30')
    expect(dashboardDayBody.stats.requests).toBe('184')

    const providerUsageWeek = await invoke(api, {
      method: 'GET',
      path: '/api/d/stats-provider-usage',
      query: { start: '2026-12-24', end: '2026-12-30' }
    })
    expect(providerUsageWeek.result).toMatchObject({
      summary: { requestsText: '1,284', cost: '$6.15', providerCount: 3 }
    })
    const providerTrend = (providerUsageWeek.result as {
      trendSeries: { keys: string[]; data: Record<string, Array<Record<string, string | number>>> }
    }).trendSeries
    expect(providerTrend.keys).toEqual(['OpenAI', 'Anthropic', 'DeepSeek'])
    expect(providerTrend.data.tokens?.length).toBe(7)
    expect(providerTrend.data.tokens?.every((row) => typeof row.OpenAI === 'number' && row.date !== undefined)).toBe(true)
    const modelUsageWeek = await invoke(api, {
      method: 'GET',
      path: '/api/d/stats-model-usage',
      query: { start: '2026-12-24', end: '2026-12-30' }
    })
    expect(
      (modelUsageWeek.result as { trendSeries: { keys: string[] } }).trendSeries.keys
    ).toEqual(['o4-mini', 'gpt-4o', 'Claude Sonnet 4', 'DeepSeek R1'])
    const providerUsageDay = await invoke(api, {
      method: 'GET',
      path: '/api/d/stats-provider-usage',
      query: { start: '2026-12-30', end: '2026-12-30' }
    })
    const dayBody = providerUsageDay.result as { items: Array<{ requests: string }>; summary: { requestsText: string } }
    expect(dayBody.items[0]?.requests).toBe('125')
    expect(dayBody.summary.requestsText).toBe('184')
    const availabilityWeek = await invoke(api, {
      method: 'GET',
      path: '/api/d/stats-provider-availability',
      query: { start: '2026-12-24', end: '2026-12-30' }
    })
    const availabilityBody = availabilityWeek.result as {
      summary: { requestsText: string; errorCountText: string; providerCount: number; modelCount: number }
      compare: Array<{ modelKey?: string; providerKey?: string }>
    }
    expect(availabilityBody.summary).toMatchObject({
      requestsText: '1,284',
      errorCountText: '18',
      providerCount: 3,
      modelCount: 4
    })
    expect(availabilityBody.compare[0]).toMatchObject({ modelKey: 'openai~o4-mini', providerKey: 'openai' })
    const sessionUsage = await invoke(api, {
      method: 'GET',
      path: '/api/d/stats-session-usage',
      query: { start: '2026-12-24', end: '2026-12-30', agent: 'all', model: 'all' }
    })
    const sessionBody = sessionUsage.result as {
      items: unknown[]
      summary: { sessionsText: string; projectCountText: string }
      trend: unknown[]
      modelDistribution: unknown[]
      agentDistribution: unknown[]
      agentOptions: unknown[]
      gateways: unknown[]
      providers: unknown[]
      routes: unknown[]
    }
    expect(sessionBody.items.length).toBe(6)
    expect(sessionBody.summary.sessionsText).toBe('6')
    expect(sessionBody.summary.projectCountText).toBe('4')
    expect(sessionBody.trend.length).toBe(7)
    expect(sessionBody.modelDistribution.length).toBeGreaterThan(0)
    expect(sessionBody.agentDistribution.length).toBeGreaterThan(0)
    expect(sessionBody.agentOptions.length).toBeGreaterThan(1)
    expect(sessionBody.gateways.length).toBeGreaterThan(1)
    expect(sessionBody.providers.length).toBeGreaterThan(1)
    expect(sessionBody.routes.length).toBeGreaterThan(1)

    const sessionByGateway = await invoke(api, {
      method: 'GET',
      path: '/api/d/stats-session-usage',
      query: { start: '2026-12-24', end: '2026-12-30', gateway: 'mobile-app', provider: 'openai', route: 'general-chat' }
    })
    const sessionFiltered = sessionByGateway.result as { items: Array<{ gatewayCode: string; providerCode: string; routeCode: string }>; total: number }
    expect(sessionFiltered.total).toBe(2)
    expect(
      sessionFiltered.items.every(
        (item) => item.gatewayCode === 'mobile-app' && item.providerCode === 'openai' && item.routeCode === 'general-chat'
      )
    ).toBe(true)

    const audits = await invoke(api, { method: 'GET', path: '/api/d/audit-logs', query: { operator: 'admin', resourceType: 'Route' } })
    const auditBody = audits.result as { items: Array<{ operator: string; resourceType: string }> }
    expect(auditBody.items.length).toBeGreaterThan(0)
    expect(auditBody.items.every((item) => item.operator === 'admin' && item.resourceType === 'Route')).toBe(true)
    const operators = await invoke(api, { method: 'GET', path: '/api/d/audit-operators' })
    expect((operators.result as { items: Array<{ value: string }> }).items.map((item) => item.value)).toEqual(expect.arrayContaining(['admin', 'ops']))

    const roles = await invoke(api, { method: 'GET', path: '/api/d/iam-roles', query: { input: 'aud', status: '', pageNo: 1, pageSize: 20 } })
    const rolesBody = roles.result as { items: Array<{ code: string; status: string }>; total: number }
    expect(rolesBody.total).toBe(1)
    expect(rolesBody.items[0]).toMatchObject({ code: 'auditor', status: 'ACTIVE' })

    const createdRole = await invoke(api, {
      method: 'POST',
      path: '/api/d/iam-roles',
      body: { code: 'release-manager', name: '发布管理员', description: '发布路由配置' }
    })
    const createdBody = createdRole.result as { id: string; code: string; status: string }
    expect(createdBody).toMatchObject({ code: 'release-manager', status: 'ACTIVE' })
    const patchedRole = await invoke(api, {
      method: 'PATCH',
      path: `/api/d/iam-roles/${createdBody.id}`,
      body: { status: 'DISABLED' }
    })
    expect((patchedRole.result as { status: string }).status).toBe('DISABLED')
    const deletedRole = await invoke(api, { method: 'DELETE', path: `/api/d/iam-roles/${createdBody.id}` })
    expect((deletedRole.result as { deleted: boolean }).deleted).toBe(true)

    const roleDetail = await invoke(api, { method: 'GET', path: '/api/d/iam-roles/role-platform-ops' })
    expect(roleDetail.result).toMatchObject({ code: 'platform-ops', name: '平台运维', memberCount: 2 })
    const roleCatalog = await invoke(api, { method: 'GET', path: '/api/d/iam-resources/catalog' })
    expect((roleCatalog.result as unknown[]).length).toBeGreaterThan(3)
    const roleGrants = await invoke(api, { method: 'GET', path: '/api/d/iam-roles/role-platform-ops/grants' })
    expect((roleGrants.result as Array<{ resourceKey: string }>).some((item) => item.resourceKey === 'nexmux.console.provider:view')).toBe(true)
    const savedGrants = await invoke(api, {
      method: 'PUT',
      path: '/api/d/iam-roles/role-platform-ops/grants',
      body: { grants: [{ resourceKey: 'nexmux.console.provider:view' }, { resourceKey: 'nexmux.console.model:view' }] }
    })
    expect((savedGrants.result as unknown[]).length).toBe(2)
    const roleBindings = await invoke(api, {
      method: 'GET',
      path: '/api/d/iam-bindings',
      query: { roleId: 'role-platform-ops' }
    })
    const roleBindingsBody = roleBindings.result as { items: Array<{ id: string; subjectId: string }>; total: number }
    expect(roleBindingsBody.total).toBe(2)
    const removedBinding = await invoke(api, { method: 'DELETE', path: '/api/d/iam-bindings/bind-002' })
    expect(removedBinding.result).toMatchObject({ id: 'bind-002', removed: true })
    const roleBindingsAfter = await invoke(api, {
      method: 'GET',
      path: '/api/d/iam-bindings',
      query: { roleId: 'role-platform-ops' }
    })
    expect((roleBindingsAfter.result as { total: number }).total).toBe(1)

    const operations = await invoke(api, {
      method: 'GET',
      path: '/api/d/audit-operations',
      query: { actorId: 'admin', action: '', success: '', pageNo: 1, pageSize: 20 }
    })
    const operationsBody = operations.result as {
      items: Array<{ actorId: string; action: string; resource: string; success: boolean }>
      total: number
    }
    expect(operationsBody.total).toBeGreaterThan(0)
    expect(operationsBody.items.every((item) => item.actorId === 'admin' && item.success === true)).toBe(true)
    expect(operationsBody.items[0]).toMatchObject({ action: expect.any(String), resource: expect.any(String) })
    const loginLogs = await invoke(api, {
      method: 'GET',
      path: '/api/d/audit-logins',
      query: { userId: '', success: 'false', pageNo: 1, pageSize: 20 }
    })
    const loginLogsBody = loginLogs.result as {
      items: Array<{ username: string; success: boolean; code: string }>
      total: number
    }
    expect(loginLogsBody.total).toBe(3)
    expect(loginLogsBody.items.every((item) => item.success === false)).toBe(true)

    const profile = await invoke(api, { method: 'GET', path: '/api/d/profile' })
    expect(profile.result).toMatchObject({ username: 'admin', nickname: '管理员', email: 'admin@nexmux.local' })
    const updatedProfile = await invoke(api, {
      method: 'PUT',
      path: '/api/d/profile',
      body: { nickname: '林知远', email: 'lin.zhiyuan@example.com' }
    })
    expect(updatedProfile.result).toMatchObject({ nickname: '林知远', email: 'lin.zhiyuan@example.com' })
    const changedPassword = await invoke(api, {
      method: 'PUT',
      path: '/api/d/profile/password',
      body: { currentPassword: 'admin123', newPassword: 'newpass123' }
    })
    expect(changedPassword.result).toMatchObject({ changed: true })

    const settings = await invoke(api, { method: 'PUT', path: '/api/d/service-settings', body: { logRetentionDays: 60, promptPolicy: 'full' } })
    expect(settings.result).toMatchObject({ logRetentionDays: 60, promptPolicy: 'full' })
    const quota = await invoke(api, { method: 'PUT', path: '/api/d/service-settings', body: { debugDailyQuota: -1 } })
    expect(quota.result).toMatchObject({ debugDailyQuota: -1, logRetentionDays: 60, requestTimeoutMs: 30000 })
    const read = await invoke(api, { method: 'GET', path: '/api/d/service-settings' })
    expect((read.result as { logRetentionDays: number; debugDailyQuota: number }).logRetentionDays).toBe(60)
    expect((read.result as { debugDailyQuota: number }).debugDailyQuota).toBe(-1)
  })

  it('manages users with role assignment, password reset and disable', async () => {
    const { api } = setup()
    const list = await invoke(api, { method: 'GET', path: '/api/d/iam-users', query: { input: '', status: '', pageNo: 1, pageSize: 20 } })
    const listBody = list.result as { items: Array<{ id: string; username: string; roleNames: string; status: string }>; total: number }
    expect(listBody.total).toBe(6)
    expect(listBody.items.find((item) => item.username === 'admin')).toMatchObject({
      status: 'ACTIVE',
      roleNames: '超级管理员'
    })

    const filtered = await invoke(api, { method: 'GET', path: '/api/d/iam-users', query: { status: 'DISABLED' } })
    expect((filtered.result as { items: Array<{ username: string }> }).items.map((item) => item.username)).toEqual(['viewer'])

    const roleOptions = await invoke(api, { method: 'GET', path: '/api/d/iam-role-options' })
    const optionsBody = roleOptions.result as { items: Array<{ label: string; value: string; disabled?: boolean }> }
    expect(optionsBody.items).toEqual(expect.arrayContaining([{ label: '超级管理员', value: 'role-super-admin' }]))
    expect(optionsBody.items.find((item) => item.value === 'role-viewer')?.disabled).toBe(true)

    const created = await invoke(api, {
      method: 'POST',
      path: '/api/d/iam-users',
      body: {
        username: 'release-bot',
        displayName: '发布机器人',
        email: 'release@nexmux.local',
        userType: '',
        realm: '',
        password: 'password123',
        roleIds: ['role-platform-ops']
      }
    })
    const createdBody = created.result as { id: string; username: string; userType: string; roleNames: string; passwordChangeRequired: boolean }
    expect(createdBody).toMatchObject({
      username: 'release-bot',
      userType: 'opt',
      roleNames: '平台运维',
      passwordChangeRequired: true
    })
    await expectError(
      invoke(api, {
        method: 'POST',
        path: '/api/d/iam-users',
        body: { username: 'release-bot', password: 'password123', roleIds: ['role-platform-ops'] }
      }),
      'RESOURCE.CONFLICT'
    )
    await expectError(
      invoke(api, {
        method: 'POST',
        path: '/api/d/iam-users',
        body: { username: 'short-pwd', password: '123', roleIds: ['role-platform-ops'] }
      }),
      'COMMON.VALIDATION_FAILED'
    )
    await expectError(
      invoke(api, {
        method: 'POST',
        path: '/api/d/iam-users',
        body: { username: 'no-role', password: 'password123', roleIds: [] }
      }),
      'COMMON.VALIDATION_FAILED'
    )

    const detail = await invoke(api, { method: 'GET', path: `/api/d/iam-users/${createdBody.id}` })
    expect(detail.result).toMatchObject({ id: createdBody.id, roleIds: ['role-platform-ops'] })

    const bindings = await invoke(api, { method: 'GET', path: '/api/d/iam-bindings', query: { input: 'release-bot' } })
    expect((bindings.result as { items: Array<{ subjectId: string; roleId: string }> }).items).toEqual([
      expect.objectContaining({ subjectId: createdBody.id, roleId: 'role-platform-ops' })
    ])

    const generated = await invoke(api, { method: 'POST', path: `/api/d/iam-users/${createdBody.id}/reset-password`, body: {} })
    const generatedBody = generated.result as { temporaryPassword: string; expiresAt: string; generated: boolean }
    expect(generatedBody.generated).toBe(true)
    expect(generatedBody.temporaryPassword.length).toBeGreaterThanOrEqual(8)
    expect(generatedBody.expiresAt).toMatch(/^2027-01-/)

    const manual = await invoke(api, {
      method: 'POST',
      path: `/api/d/iam-users/${createdBody.id}/reset-password`,
      body: { password: 'manualPass123' }
    })
    expect(manual.result).toMatchObject({ temporaryPassword: 'manualPass123', generated: false })
    await expectError(
      invoke(api, { method: 'POST', path: `/api/d/iam-users/${createdBody.id}/reset-password`, body: { password: 'short' } }),
      'COMMON.VALIDATION_FAILED'
    )

    const disabled = await invoke(api, { method: 'POST', path: `/api/d/iam-users/${createdBody.id}/disable` })
    expect(disabled.result).toMatchObject({ id: createdBody.id, disabled: true })
    const afterDisable = await invoke(api, { method: 'GET', path: `/api/d/iam-users/${createdBody.id}` })
    expect(afterDisable.result).toMatchObject({ status: 'DISABLED', passwordChangeRequired: true })
    await expectError(
      invoke(api, { method: 'POST', path: `/api/d/iam-users/${createdBody.id}/disable` }),
      'BUSINESS.RULE_VIOLATION'
    )
    await expectError(
      invoke(api, { method: 'POST', path: `/api/d/iam-users/${createdBody.id}/reset-password`, body: {} }),
      'BUSINESS.RULE_VIOLATION'
    )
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
    expect(monitorBody.routes.map((item) => item.code)).toContain('finance-pool')
    expect(monitorBody.routes.map((item) => item.code)).not.toContain('legacy-embed')
    expect(monitorBody.routes.map((item) => item.code)).not.toContain('code-review')
    expect(monitorBody.decisions.length).toBeGreaterThan(0)
    const rangedMonitor = await invoke(api, {
      method: 'GET',
      path: '/api/d/route-monitor',
      query: { start: '2026-12-24', end: '2026-12-30' }
    })
    const rangedBody = rangedMonitor.result as {
      range: { start: string; end: string; days: number }
      summary: { requestsText: string }
      groups: Array<{ requestsText: string }>
    }
    expect(rangedBody.range).toEqual({ start: '2026-12-24', end: '2026-12-30', days: 7 })
    expect(Number(rangedBody.summary.requestsText.replace(/,/g, ''))).toBeGreaterThan(
      Number((monitorBody as unknown as { summary: { requestsText: string } }).summary.requestsText.replace(/,/g, ''))
    )
    const focusedMonitor = await invoke(api, { method: 'GET', path: '/api/d/route-monitor', query: { route: 'finance-pool' } })
    const focusedBody = focusedMonitor.result as {
      focusRoute: {
        code: string
        tokensText: string
        healthSummary: string
        models: Array<{ modelName: string; providerName: string; sharePercent: number; requestsText: string }>
      }
      focusDecisions: Array<{ routeCode: string }>
      routeOptions: Array<{ value: string }>
    }
    expect(focusedBody.focusRoute).toMatchObject({ code: 'finance-pool' })
    expect(focusedBody.focusRoute.healthSummary).toBeTruthy()
    expect(focusedBody.focusRoute.models.map((item) => item.modelName)).toEqual(['gpt-4o', 'Claude Sonnet 4'])
    expect(focusedBody.focusRoute.models.map((item) => item.providerName)).toEqual(['OpenAI', 'Anthropic'])
    expect(focusedBody.focusRoute.models.reduce((sum, item) => sum + item.sharePercent, 0)).toBeCloseTo(100, 1)
    expect(focusedBody.focusDecisions.length).toBeGreaterThan(0)
    expect(focusedBody.focusDecisions.every((item) => item.routeCode === 'finance-pool')).toBe(true)
    expect(focusedBody.routeOptions.map((item) => item.value)).toContain('general-chat')
    expect(focusedBody.routeOptions.map((item) => item.value)).not.toContain('legacy-embed')

    const live = await invoke(api, { method: 'GET', path: '/api/d/route-monitor-live' })
    const liveBody = live.result as {
      generatedAt: string
      windowSeconds: number
      streamRange: string
      streamRanges: Array<{ value: string; label: string; countText: string; live: boolean }>
      summary: { rpm: number; activeRoutes: number; health: string }
      buckets: Array<{ requests: number }>
      routes: Array<{
        code: string
        spark: number[]
        strategyLabel: string
        strategySummary: string
        decisionRules: string[]
        models: Array<{ modelName: string; weight: number }>
      }>
      events: Array<{
        routeCode: string
        outcome: string
        ruleCode: string
        ruleName: string
        ruleSummary: string
        ruleDetail: string
        steps: string[]
      }>
    }
    expect(liveBody.generatedAt).toMatch(/^\d{2}:\d{2}:\d{2}$/)
    expect(liveBody.windowSeconds).toBe(60)
    expect(liveBody.streamRange).toBe('live')
    expect(liveBody.streamRanges[0]).toMatchObject({ value: 'live', label: '实时', live: true })
    expect(liveBody.streamRanges.length).toBeGreaterThanOrEqual(8)
    expect(liveBody.streamRanges.slice(1).every((item) => item.countText !== '')).toBe(true)
    expect(liveBody.summary.rpm).toBeGreaterThan(0)
    expect(liveBody.summary.activeRoutes).toBe(2)
    expect(['healthy', 'degraded', 'down']).toContain(liveBody.summary.health)
    expect(liveBody.buckets).toHaveLength(12)
    expect(liveBody.routes.map((item) => item.code)).toEqual(expect.arrayContaining(['general-chat', 'finance-pool']))
    expect(liveBody.routes.every((item) => item.spark.length === 12)).toBe(true)
    expect(liveBody.events.length).toBeGreaterThan(0)
    expect(liveBody.events.every((item) => ['success', 'fallback', 'failed'].includes(item.outcome))).toBe(true)
    expect(liveBody.events.every((item) => item.ruleName !== '' && item.ruleSummary !== '' && item.ruleDetail !== '')).toBe(true)
    expect(liveBody.events.every((item) => item.steps.length >= 3)).toBe(true)
    const financeLive = liveBody.routes.find((item) => item.code === 'finance-pool')
    expect(financeLive?.strategyLabel).toBeTruthy()
    expect(financeLive?.strategySummary).toBeTruthy()
    expect(financeLive?.decisionRules.length).toBeGreaterThanOrEqual(2)
    expect(financeLive?.models.map((item) => item.modelName)).toEqual(['gpt-4o', 'Claude Sonnet 4'])
    expect(financeLive?.models.reduce((sum, item) => sum + item.weight, 0)).toBe(100)

    const dayRange = liveBody.streamRanges[1]!
    const dayLive = await invoke(api, {
      method: 'GET',
      path: '/api/d/route-monitor-live',
      query: { streamRange: dayRange.value }
    })
    const dayBody = dayLive.result as {
      streamRange: string
      events: Array<{ id: string; time: string; outcome: string }>
    }
    expect(dayBody.streamRange).toBe(dayRange.value)
    expect(dayBody.events.length).toBeGreaterThan(0)
    expect(dayBody.events.every((item) => item.time.startsWith(dayRange.value.slice(5)))).toBe(true)
    expect(new Set(dayBody.events.map((item) => item.outcome))).toEqual(new Set(['success', 'fallback', 'failed']))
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
