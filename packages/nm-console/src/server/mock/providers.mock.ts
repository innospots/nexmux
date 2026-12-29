import type {
  ProviderCreateRequest,
  ProviderListResult,
  ProviderModelChipVo,
  ProviderModelGroupVo,
  ProviderModelSettingsVo,
  ProviderModelTestResultVo,
  ProviderModelsViewResult,
  ProviderRecord,
  ProviderUpdateRequest,
  PullModelRowVo
} from '../provider/domain/vo/provider.vo.js'
import type { ChipFilterItem, SelectOption } from '../shared/domain/vo/common.vo.js'
import { asRecord, paginate, requireString, splitList, str } from '../shared/query.js'
import { mockConflict, mockNotFound, mockValidation } from './mock-helpers.js'
import { DEFAULT_PROVIDER_ADVANCED, toProviderListResult, toProviderRecord } from '../provider/mapper/provider.mapper.js'
import { createProviderTemplateFixtures } from './fixtures/provider-templates.fixture.js'
import { createModel } from './models.mock.js'
import type { MockStore, ProviderModelCacheEntry } from './store.js'
import type { ModelRecord } from '../model/domain/vo/model.vo.js'

const ICONS: Record<string, string> = {
  openai: 'zap',
  anthropic: 'sparkles',
  dashscope: 'cloud',
  deepseek: 'brain',
  moonshot: 'moon',
  ollama: 'terminal'
}

const ADVANCED_KEYS = Object.keys(DEFAULT_PROVIDER_ADVANCED) as Array<keyof typeof DEFAULT_PROVIDER_ADVANCED>

function pickAdvanced(rawBody: Record<string, unknown>): Record<string, unknown> | undefined {
  const nested = asRecord(rawBody.advanced)
  const picked: Record<string, unknown> = {}
  for (const key of ADVANCED_KEYS) {
    const value = rawBody[key] !== undefined ? rawBody[key] : nested[key]
    const isStructured = typeof value === 'object' && value !== null
    if (value !== undefined && value !== null && (isStructured || String(value) !== '')) picked[key] = value
  }
  return Object.keys(picked).length > 0 ? picked : undefined
}

function maskSecret(raw: string): string {
  const secret = raw.trim()
  if (secret.length <= 8) return '••••••••'
  return `${secret.slice(0, 3)}••••••••${secret.slice(-4)}`
}

function maskApiKeys(rawApiKeys: string): string {
  const lines = rawApiKeys
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length === 0) return ''
  return `•••••••• (${lines.length} 个密钥)`
}

function keyStatusFromItems(items: unknown): { keyStatus: ProviderRecord['keyStatus']; maskedKey: string } | undefined {
  if (!Array.isArray(items)) return undefined
  const enabled = items.filter((item) => asRecord(item).enabled !== false).length
  if (items.length === 0) return { keyStatus: 'none', maskedKey: '—' }
  if (enabled === 0) return { keyStatus: 'pending', maskedKey: `•••••••• (0/${items.length} 个密钥生效)` }
  return { keyStatus: 'configured', maskedKey: `•••••••• (${enabled}/${items.length} 个密钥生效)` }
}

/** Create enabled mock models for a newly onboarded provider so its available model count is visible. */
function seedProviderModels(store: MockStore, provider: ProviderRecord, modelIds: string[]): void {
  for (const rawId of modelIds) {
    const modelId = rawId.trim()
    if (modelId === '') continue
    const modelCode = `${provider.code}/${modelId}`
    const normalized = modelCode.replace(/\//g, '~')
    if (store.state.models.some((item) => item.code === normalized)) continue
    const created = createModel(store, {
      modelCode,
      displayName: modelId,
      primaryProviderCode: provider.code,
      primaryProviderModelId: modelId,
      modelType: 'LLM',
      contextLength: 128000,
      maxOutputTokens: 8192,
      inputModalities: provider.capabilities.includes('vision') ? ['text', 'image'] : ['text'],
      outputModalities: ['text'],
      tags: [provider.family, ...provider.capabilities.slice(0, 2)]
    })
    const stored = store.state.models.find((item) => item.code === created.code)
    if (stored !== undefined) stored.status = 'enabled'
  }
}

export function listProviders(store: MockStore, query: Record<string, unknown>): ProviderListResult & { page: number; pageSize: number } {
  const result = toProviderListResult(store, query)
  const page = paginate(result.items, query, 20)
  return { ...result, items: page.items, page: page.page, pageSize: page.pageSize }
}

export function getProvider(store: MockStore, code: string): ProviderRecord {
  const found = store.state.providers.find((item) => item.code === code)
  if (!found) mockNotFound(`Provider ${code}`)
  return toProviderRecord(found, store)
}

export function listProviderOptions(store: MockStore): { items: SelectOption[] } {
  return {
    items: store.state.providers.map((item) => ({
      value: item.code,
      label: `${item.displayName}（${item.code}）`
    }))
  }
}

export function createProvider(store: MockStore, rawBody: unknown): ProviderRecord {
  store.assertOpen()
  const rawRecord = asRecord(rawBody)
  const body = rawRecord as ProviderCreateRequest
  const templateCode = str(body.templateCode).trim()
  const template =
    templateCode === '' ? undefined : createProviderTemplateFixtures().find((item) => item.code === templateCode)
  if (templateCode !== '' && template === undefined) mockValidation('templateCode', 'Unknown provider template')

  const explicitCode = template === undefined ? str(rawRecord.providerCode).trim().toLowerCase() : ''
  let displayName = str(body.displayName).trim() || template?.name || ''
  if (displayName === '') requireString(rawRecord, 'displayName')
  if (explicitCode !== '') requireString(rawRecord, 'providerCode')
  const slug = displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  let providerCode = (template?.code ?? (explicitCode || slug || 'provider')).toLowerCase()
  if (store.state.providers.some((item) => item.code === providerCode)) {
    if (explicitCode !== '') mockConflict('providerCode')
    let suffix = 2
    while (store.state.providers.some((item) => item.code === `${providerCode}-${suffix}`)) suffix += 1
    providerCode = `${providerCode}-${suffix}`
  }
  if (template !== undefined && providerCode !== template.code) {
    displayName = `${template.name} ${providerCode.slice(template.code.length + 1)}`
  }
  const baseUrl = (template?.baseUrl ?? str(body.baseUrl)).trim()
  if (baseUrl === '') mockValidation('baseUrl', 'Base URL is required')

  const now = store.now()
  const apiKey = str(body.apiKey)
  let advanced = pickAdvanced(rawRecord)
  if (apiKey !== '') {
    const existingItems = Array.isArray(advanced?.keyItems) ? advanced.keyItems : []
    advanced = {
      ...(advanced ?? {}),
      keyItems: [
        ...existingItems,
        { id: 'key-1', name: '默认密钥', masked: maskSecret(apiKey), enabled: true }
      ]
    }
  }
  const record: ProviderRecord = {
    code: providerCode,
    name: displayName,
    displayName,
    icon: template?.icon ?? (str(body.icon) || ICONS[providerCode] || 'sparkles'),
    providerType: template?.providerType ?? (str(body.providerType) || 'COMMERCIAL'),
    protocol: template?.protocol ?? (str(body.defaultProtocol) || 'openai-completions'),
    family: template?.code ?? (str(body.vendorCode) || providerCode),
    status: 'enabled',
    keyStatus: apiKey === '' ? 'pending' : 'configured',
    baseUrl,
    region: str(body.region),
    timeout: typeof body.timeoutMs === 'number' ? body.timeoutMs : 60000,
    proxy: '',
    maskedKey: apiKey === '' ? '待配置' : '•••••••• (v1)',
    lastTest: null,
    capabilities: template?.capabilities ?? splitList(body.capabilities ?? 'text'),
    routes: { total: 0, enabled: 0 },
    routeSummary: '未关联路由',
    modelCount: 0,
    enabledModelCount: 0,
    available: false,
    availableModelCount: 0,
    description: str(body.description) || template?.description || '',
    capabilityExtension: str(rawRecord.capabilityExtension),
    ...(advanced !== undefined ? { advanced } : {}),
    createdAt: now,
    updatedAt: now,
    operator: 'admin'
  }
  store.state.providers.push(record)
  const modelIds = template !== undefined ? template.models : splitList(body.models)
  seedProviderModels(store, record, modelIds)
  return toProviderRecord(record, store)
}

export function updateProvider(store: MockStore, code: string, rawBody: unknown): ProviderRecord {
  store.assertOpen()
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  const rawRecord = asRecord(rawBody)
  const body = rawRecord as ProviderUpdateRequest & { skill?: unknown }
  if (body.displayName !== undefined) {
    record.displayName = str(body.displayName) || record.displayName
    record.name = record.displayName
  }
  if (body.baseUrl !== undefined && str(body.baseUrl).trim() !== '') record.baseUrl = str(body.baseUrl).trim()
  if (body.region !== undefined) record.region = str(body.region)
  if (typeof body.timeoutMs === 'number') record.timeout = body.timeoutMs
  if (body.description !== undefined) record.description = str(body.description)
  if (body.providerType !== undefined && str(body.providerType) !== '') record.providerType = str(body.providerType)
  if (body.defaultProtocol !== undefined && str(body.defaultProtocol) !== '') record.protocol = str(body.defaultProtocol)
  if (body.icon !== undefined && str(body.icon) !== '') record.icon = str(body.icon)
  if (body.status !== undefined && (str(body.status) === 'enabled' || str(body.status) === 'disabled')) {
    record.status = str(body.status) as 'enabled' | 'disabled'
  }
  if (body.apiKey !== undefined && str(body.apiKey) !== '') {
    record.keyStatus = 'configured'
    const keyValue = str(body.apiKey)
    const existingItems = Array.isArray(record.advanced?.keyItems) ? (record.advanced.keyItems as unknown[]) : []
    record.advanced = {
      ...DEFAULT_PROVIDER_ADVANCED,
      ...(record.advanced ?? {}),
      keyItems: [
        ...existingItems,
        { id: `key-${existingItems.length + 1}`, name: '新密钥', masked: maskSecret(keyValue), enabled: true }
      ]
    }
    record.maskedKey = `•••••••• (${existingItems.length + 1} 个密钥)`
    record.secretLastRotatedAt = store.now()
  }
  const apiKeys = pickAdvanced(rawRecord)?.apiKeys
  if (typeof apiKeys === 'string' && apiKeys.trim() !== '') {
    record.keyStatus = 'configured'
    record.maskedKey = maskApiKeys(apiKeys)
    record.secretLastRotatedAt = store.now()
  }
  const extension = str(rawRecord.capabilityExtension)
  if (extension !== '') record.capabilityExtension = extension
  const advanced = pickAdvanced(rawRecord)
  if (advanced !== undefined) {
    const { apiKeys: _apiKeys, keyItems: _keyItems, ...rest } = advanced
    record.advanced = { ...DEFAULT_PROVIDER_ADVANCED, ...(record.advanced ?? {}), ...rest }
    if (_keyItems !== undefined) {
      const normalized = Array.isArray(_keyItems) ? _keyItems : []
      record.advanced.keyItems = normalized
      const keyState = keyStatusFromItems(normalized)
      if (keyState !== undefined) {
        record.keyStatus = keyState.keyStatus
        record.maskedKey = keyState.maskedKey
      }
    }
  }
  record.updatedAt = store.now()
  return toProviderRecord(record, store)
}

export function setProviderStatus(store: MockStore, code: string, enabled: boolean): ProviderRecord {
  store.assertOpen()
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  record.status = enabled ? 'enabled' : 'disabled'
  record.updatedAt = store.now()
  return toProviderRecord(record, store)
}

export function deleteProvider(store: MockStore, code: string): { ok: true } {
  store.assertOpen()
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  if (record.keyStatus === 'configured' || record.keyStatus === 'pending') {
    // Deleting a provider is a destructive mock action; keep it allowed only when unreferenced.
    const referenced = store.state.models.some((model) => model.providerCode === code)
    if (referenced) mockValidation('code', 'Provider is referenced by models and cannot be deleted')
  }
  store.state.providers = store.state.providers.filter((item) => item.code !== code)
  return { ok: true }
}

export function testProviderConnection(store: MockStore, code: string): { ok: boolean; latencyMs: number; detail: string } {
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  const ok = record.keyStatus === 'configured' && record.status === 'enabled'
  const result = ok
    ? { ok: true, latencyMs: 286, detail: '连接正常（mock）' }
    : { ok: false, latencyMs: 0, detail: record.keyStatus !== 'configured' ? '未配置 API Key' : 'Provider 已停用' }
  record.lastTest = { ...result, time: store.now() }
  return result
}

function pullCatalog(record: ProviderRecord, existingModels: ModelRecord[]): string[] {
  const existing = existingModels.filter((model) => model.providerCode === record.code).map((model) => model.primaryUpstreamId)
  const extras: Record<string, string[]> = {
    openai: ['gpt-4o', 'o4-mini', 'gpt-4.1', 'gpt-4o-mini', 'o3-mini'],
    anthropic: ['claude-sonnet-4', 'claude-haiku-4', 'claude-opus-4'],
    deepseek: ['deepseek-chat', 'deepseek-reasoner', 'deepseek-r1'],
    dashscope: ['qwen-max', 'qwen-plus', 'qwen-vl-max'],
    moonshot: ['kimi-k2-turbo-preview', 'kimi-k2-0711-preview'],
    ollama: ['llama3.3', 'qwen2.5-coder']
  }
  const catalog = [...(extras[record.code] ?? []), ...existing]
  return [...new Set(catalog.length > 0 ? catalog : ['mock-model-a', 'mock-model-b'])]
}

/**
 * Fetch the current upstream model catalog with TTL cache (5 minutes).
 * `refresh` bypasses the cache and refreshes the entry.
 */
export function pullProviderModels(
  store: MockStore,
  code: string,
  options: { refresh?: boolean } = {}
): import('../provider/domain/vo/provider.vo.js').PullProviderModelsResult {
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  const ttlSeconds = 300
  const nowMs = Date.now()
  const cached = store.state.providerModelCache[code]
  const cacheValid = cached !== undefined && cached.expiresAtMs > nowMs
  let entry: ProviderModelCacheEntry
  let cacheHit = false
  if (cacheValid && options.refresh !== true) {
    entry = cached
    cacheHit = true
  } else {
    const existing = new Set(
      store.state.models
        .filter((model) => model.providerCode === code)
        .map((model) => model.primaryUpstreamId)
    )
    const items: PullModelRowVo[] = pullCatalog(record, store.state.models).map((id) => ({
      id,
      name: id,
      local: existing.has(id) ? '已存在' : '新增',
      enabled: store.state.models.some(
        (model) => model.providerCode === code && model.primaryUpstreamId === id && model.status === 'enabled'
      )
    }))
    const fetchedAtMs = Date.now()
    entry = {
      items,
      fetchedAt: formatShortTime(fetchedAtMs),
      expiresAt: formatShortTime(fetchedAtMs + ttlSeconds * 1000),
      expiresAtMs: fetchedAtMs + ttlSeconds * 1000,
      ttlSeconds
    }
    store.state.providerModelCache[code] = entry
  }
  const selectedModelIds = Array.isArray(record.advanced?.selectedModelIds)
    ? (record.advanced?.selectedModelIds as string[])
    : []
  return {
    items: entry.items,
    total: entry.items.length,
    cached: cacheHit,
    fetchedAt: entry.fetchedAt,
    expiresAt: entry.expiresAt,
    ttlSeconds: entry.ttlSeconds,
    selectionMode: selectedModelIds.length > 0 ? 'selected' : 'all',
    selectedModelIds
  }
}

function formatShortTime(value: number): string {
  const date = new Date(value)
  const pad = (input: number): string => String(input).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/**
 * Apply pulled models to a provider.
 * Non-empty `selectedModelIds` => dynamic selection (only chosen models enabled);
 * empty => pull and enable all models from the current catalog.
 */
export function applyPulledModels(
  store: MockStore,
  code: string,
  rawBody: unknown
): import('../provider/domain/vo/provider.vo.js').ApplyPulledModelsResult {
  store.assertOpen()
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  const body = asRecord(rawBody)
  const rawSelected = Array.isArray(body.selectedModelIds)
    ? body.selectedModelIds.map((item) => String(item).trim()).filter(Boolean)
    : []
  const catalog = pullProviderModels(store, code)
  const catalogIds = catalog.items.map((item) => item.id)
  const selected = [...new Set(rawSelected)].filter((id) => catalogIds.includes(id))
  if (rawSelected.length > 0 && selected.length === 0) {
    mockValidation('selectedModelIds', 'Selected models are not in the latest catalog')
  }
  const targetIds = selected.length > 0 ? selected : catalogIds
  let created = 0
  // Pull the complete latest catalog into local models first (disabled until applied).
  for (const modelId of catalogIds) {
    const existing = store.state.models.find(
      (model) => model.providerCode === code && model.primaryUpstreamId === modelId
    )
    if (existing !== undefined) continue
    createModel(store, {
      modelCode: `${code}/${modelId}`,
      displayName: modelId,
      primaryProviderCode: code,
      primaryProviderModelId: modelId,
      modelType: 'LLM',
      contextLength: 128000,
      maxOutputTokens: 8192,
      inputModalities: ['text'],
      outputModalities: ['text'],
      tags: [record.family]
    })
    created += 1
  }
  // Dynamic selection: only chosen models enabled; no selection: enable the whole catalog.
  const enabledSet = new Set(targetIds)
  for (const model of store.state.models) {
    if (model.providerCode !== code) continue
    if (selected.length > 0) {
      model.status = enabledSet.has(model.primaryUpstreamId) ? 'enabled' : 'disabled'
    } else if (enabledSet.has(model.primaryUpstreamId)) {
      model.status = 'enabled'
    }
  }
  record.advanced = {
    ...DEFAULT_PROVIDER_ADVANCED,
    ...(record.advanced ?? {}),
    selectedModelIds: selected,
    lastPulledAt: catalog.fetchedAt
  }
  record.updatedAt = store.now()
  const enabled = store.state.models.filter(
    (model) => model.providerCode === code && model.status === 'enabled'
  ).length
  return {
    providerCode: code,
    mode: selected.length > 0 ? 'selected' : 'all',
    appliedModelIds: targetIds,
    created,
    enabled,
    cached: catalog.cached,
    selectedModelIds: selected
  }
}

function modelSeriesOf(id: string): string {
  const value = id.toLowerCase()
  if (value.startsWith('gpt-4o')) return 'GPT-4o 系列'
  if (value.startsWith('gpt-4.1')) return 'GPT-4.1 系列'
  if (/^o[134]/.test(value) || value.includes('o4-mini')) return 'o 系列'
  if (value.includes('claude')) return 'Claude 系列'
  if (value.includes('deepseek')) return 'DeepSeek 系列'
  if (value.includes('qwen')) return 'Qwen 系列'
  if (value.includes('kimi')) return 'Kimi 系列'
  if (value.includes('glm')) return 'GLM 系列'
  if (value.includes('gemini')) return 'Gemini 系列'
  if (value.includes('grok')) return 'Grok 系列'
  if (value.includes('llama')) return 'Llama 系列'
  return '其他模型'
}

function contextLabelOf(contextWindow: number): string {
  if (contextWindow >= 1_000_000) return `${Math.round(contextWindow / 1_000_000)}M`
  if (contextWindow >= 1000) return `${Math.round(contextWindow / 1000)}K`
  return String(contextWindow)
}

/**
 * Provider model catalog view (used by the redesigned model list tab).
 * Displays every fetched model grouped by series; selected models are usable.
 */
export function getProviderModelsView(
  store: MockStore,
  code: string,
  query: Record<string, unknown> = {}
): ProviderModelsViewResult {
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  const models = toProviderRecord(record, store).models ?? []
  const selectedIds = Array.isArray(record.advanced?.selectedModelIds)
    ? (record.advanced?.selectedModelIds as string[])
    : []
  const hasExplicitSelection = selectedIds.length > 0
  const configuredSettings = asRecord(record.advanced?.modelSettings)
  const rows: ProviderModelChipVo[] = models.map((model, index) => {
    const upstreamId = model.providerModelId || model.code
    const source = store.state.models.find(
      (item) => item.providerCode === code && item.primaryUpstreamId === upstreamId
    )
    const contextWindow = source?.contextWindow ?? 128000
    const selected = hasExplicitSelection ? selectedIds.includes(upstreamId) : model.status === 'ONLINE'
    const lowerId = upstreamId.toLowerCase()
    const isFree = lowerId.includes('free') || lowerId.includes('haiku') || record.providerType === 'PRIVATE'
    const isNew = lowerId.includes('4.1') || lowerId.includes('r1') || lowerId.includes('k2') || lowerId.includes('2.5') || index === 0
    const isLimited = lowerId.includes('mini') || lowerId.includes('flash') || lowerId.includes('haiku')
    const storedSettings = asRecord(configuredSettings[upstreamId])
    const settings = Object.keys(storedSettings).length > 0 ? (storedSettings as unknown as ProviderModelSettingsVo) : undefined
    return {
      id: upstreamId,
      code: model.code,
      name: model.name,
      series: modelSeriesOf(upstreamId),
      contextLabel: contextLabelOf(contextWindow),
      status: model.status === 'ONLINE' ? 'enabled' : 'disabled',
      selected,
      enabled: model.status === 'ONLINE',
      latest: false,
      isFree,
      isNew,
      isLimited,
      pricing: model.pricing,
      configured: settings !== undefined,
      ...(settings !== undefined ? { settings } : {})
    }
  })

  // Mark the first model of each series as the latest of that series.
  const seenSeries = new Set<string>()
  for (const row of rows) {
    if (!seenSeries.has(row.series)) {
      row.latest = true
      seenSeries.add(row.series)
    }
  }

  const filter = str(query.filter) || 'all'
  const keyword = str(query.keyword).trim().toLowerCase()
  const matchesKeyword = (row: ProviderModelChipVo): boolean =>
    keyword === '' ||
    [row.id, row.name, row.series].some((value) => value.toLowerCase().includes(keyword))
  const applyFilter = (row: ProviderModelChipVo): boolean => {
    if (filter === 'selected') return row.selected
    if (filter === 'latest') return row.latest
    if (filter === 'free') return row.isFree
    return true
  }

  const filtered = rows.filter((row) => applyFilter(row) && matchesKeyword(row))
  const groupMap = new Map<string, ProviderModelGroupVo>()
  for (const row of filtered) {
    const existing = groupMap.get(row.series)
    if (existing !== undefined) {
      existing.models.push(row)
    } else {
      groupMap.set(row.series, { key: row.series, label: row.series, models: [row] })
    }
  }
  const groups = [...groupMap.values()]
  const filters: ChipFilterItem[] = [
    { value: 'all', text: `全部 ${rows.length}` },
    { value: 'selected', text: `已选择 ${rows.filter((row) => row.selected).length}` }
  ]
  const cache = store.state.providerModelCache[code]
  const cacheValid = cache !== undefined && cache.expiresAtMs > Date.now()
  const lastPulledAt = typeof record.advanced?.lastPulledAt === 'string' ? record.advanced.lastPulledAt : ''
  return {
    providerCode: code,
    filters,
    groups,
    total: rows.length,
    filteredTotal: filtered.length,
    selectedCount: rows.filter((row) => row.selected).length,
    availableCount: rows.filter((row) => row.enabled).length,
    activeFilter: filter,
    keyword,
    lastPulledAt,
    cached: cacheValid,
    cacheFetchedAt: cache?.fetchedAt ?? '',
    cacheTtlSeconds: cache?.ttlSeconds ?? 300,
    ttlSeconds: 300
  }
}

/** Manually add a model ID to the provider catalog. */
export function addProviderModel(store: MockStore, code: string, rawBody: unknown): ProviderModelChipVo {
  store.assertOpen()
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  const body = asRecord(rawBody)
  const modelId = requireString(body, 'modelId')
  const existing = store.state.models.find(
    (model) => model.providerCode === code && model.primaryUpstreamId === modelId
  )
  if (existing !== undefined) {
    existing.status = 'enabled'
  } else {
    createModel(store, {
      modelCode: `${code}/${modelId}`,
      displayName: modelId,
      primaryProviderCode: code,
      primaryProviderModelId: modelId,
      modelType: 'LLM',
      contextLength: 128000,
      maxOutputTokens: 8192,
      inputModalities: ['text'],
      outputModalities: ['text'],
      tags: [record.family, 'manual']
    })
    const created = store.state.models.find(
      (model) => model.providerCode === code && model.primaryUpstreamId === modelId
    )
    if (created !== undefined) created.status = 'enabled'
  }
  const selectedIds = Array.isArray(record.advanced?.selectedModelIds)
    ? [...(record.advanced?.selectedModelIds as string[])]
    : []
  if (selectedIds.length > 0 && !selectedIds.includes(modelId)) selectedIds.push(modelId)
  record.advanced = {
    ...DEFAULT_PROVIDER_ADVANCED,
    ...(record.advanced ?? {}),
    selectedModelIds: selectedIds
  }
  const cache = store.state.providerModelCache[code]
  if (cache !== undefined && !cache.items.some((item) => item.id === modelId)) {
    cache.items.push({ id: modelId, name: modelId, local: '新增', enabled: true })
  }
  record.updatedAt = store.now()
  const view = getProviderModelsView(store, code)
  return view.groups.flatMap((group) => group.models).find((row) => row.id === modelId)!
}

/** Test the selected (or provided) models for the provider. */
export function testProviderModels(store: MockStore, code: string, rawBody: unknown): ProviderModelTestResultVo {
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  const body = asRecord(rawBody)
  const view = getProviderModelsView(store, code)
  const allRows = view.groups.flatMap((group) => group.models)
  const requested = Array.isArray(body.modelIds)
    ? body.modelIds.map((item) => String(item))
    : []
  const selectedRows = requested.length > 0
    ? allRows.filter((row) => requested.includes(row.id))
    : allRows.filter((row) => row.selected)
  const results = selectedRows.map((row, index) => {
    const configured = record.keyStatus === 'configured'
    const ok = configured && row.enabled
    const detail = !configured ? '未配置或未启用密钥' : !row.enabled ? '模型未启用（未选中）' : '调用测试通过（mock）'
    return { id: row.id, ok, latencyMs: ok ? 240 + index * 37 : 0, detail }
  })
  return {
    tested: results.length,
    passed: results.filter((item) => item.ok).length,
    failed: results.filter((item) => !item.ok).length,
    results
  }
}

/** Clear the upstream model catalog cache for a provider. */
export function clearProviderModelCache(store: MockStore, code: string): { ok: true } {
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  delete store.state.providerModelCache[code]
  return { ok: true }
}


/** Save per-model settings for a provider model (mock persistence). */
export function saveProviderModelSettings(
  store: MockStore,
  code: string,
  rawBody: unknown
): ProviderModelChipVo {
  store.assertOpen()
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  const body = asRecord(rawBody)
  const modelId = requireString(body, 'modelId')
  const model = store.state.models.find(
    (item) => item.providerCode === code && item.primaryUpstreamId === modelId
  )
  if (model === undefined) mockNotFound(`Model ${modelId}`)
  const input = asRecord(body.settings)
  const rawHeaders = Array.isArray(input.headers) ? input.headers : []
  const headers = rawHeaders
    .map((item) => asRecord(item))
    .map((item) => ({ key: str(item.key).trim(), value: str(item.value).trim() }))
    .filter((item) => item.key !== '')
  const levels = Array.isArray(input.thinkingLevels)
    ? input.thinkingLevels.map((item) => String(item)).filter(Boolean)
    : []
  const settings: ProviderModelSettingsVo = {
    displayName: str(input.displayName).trim(),
    aliasOf: str(input.aliasOf).trim(),
    contextWindow: str(input.contextWindow).trim(),
    maxOutput: str(input.maxOutput).trim(),
    reasoningEffort: str(input.reasoningEffort) || 'agent',
    priceInput: str(input.priceInput).trim(),
    priceOutput: str(input.priceOutput).trim(),
    priceCacheRead: str(input.priceCacheRead).trim(),
    priceCacheWrite: str(input.priceCacheWrite).trim(),
    priceLongContext: str(input.priceLongContext).trim(),
    supportsImage: input.supportsImage === true,
    protocol: str(input.protocol) || 'auto',
    thinkingLevels: levels,
    headers,
    systemPrompt: str(input.systemPrompt)
  }
  const currentMap = asRecord(record.advanced?.modelSettings)
  record.advanced = {
    ...DEFAULT_PROVIDER_ADVANCED,
    ...(record.advanced ?? {}),
    modelSettings: { ...currentMap, [modelId]: settings }
  }
  if (settings.displayName !== '') model.name = settings.displayName
  const contextNum = Number(settings.contextWindow)
  if (Number.isFinite(contextNum) && contextNum > 0) model.contextWindow = contextNum
  const maxOutputNum = Number(settings.maxOutput)
  if (Number.isFinite(maxOutputNum) && maxOutputNum > 0) model.maxTokens = maxOutputNum
  record.updatedAt = store.now()
  const view = getProviderModelsView(store, code)
  return view.groups.flatMap((group) => group.models).find((row) => row.id === modelId)!
}

const PROTOCOL_LABELS: Record<string, string> = {
  'openai-completions': 'OpenAI 兼容',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic 兼容',
  'google-generative-ai': 'Gemini 兼容',
  'typesafe-system-one': 'System One'
}

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname.toLowerCase()
  } catch {
    return baseUrl.toLowerCase()
  }
}

function detectProtocolForUrl(baseUrl: string): string {
  const host = hostOf(baseUrl)
  if (host.includes('anthropic')) return 'anthropic-messages'
  if (host.includes('generativelanguage') || host.includes('gemini') || host.includes('googleapis')) return 'google-generative-ai'
  if (host.includes('openai')) return 'openai-responses'
  if (host.includes('typesafe') || host.includes('systemone')) return 'typesafe-system-one'
  return 'openai-completions'
}

/** Detect the most likely upstream protocol from the Base URL (mock heuristic). */
export function detectProviderProtocol(rawBody: unknown): { protocol: string; label: string; host: string; detail: string } {
  const body = asRecord(rawBody)
  const baseUrl = str(body.baseUrl).trim()
  if (baseUrl === '') mockValidation('baseUrl', 'Base URL is required')
  const protocol = detectProtocolForUrl(baseUrl)
  return {
    protocol,
    label: PROTOCOL_LABELS[protocol] ?? protocol,
    host: hostOf(baseUrl),
    detail: `已根据 ${hostOf(baseUrl)} 识别为「${PROTOCOL_LABELS[protocol] ?? protocol}」`
  }
}

function mockModelsForUrl(baseUrl: string, protocol: string): string[] {
  const host = hostOf(baseUrl)
  if (host.includes('anthropic')) return ['claude-sonnet-4', 'claude-haiku-4', 'claude-opus-4']
  if (host.includes('generativelanguage') || host.includes('gemini')) return ['gemini-2.5-pro', 'gemini-2.5-flash']
  if (host.includes('deepseek')) return ['deepseek-chat', 'deepseek-reasoner', 'deepseek-r1']
  if (host.includes('openai')) return ['gpt-4o', 'gpt-4.1', 'o4-mini', 'gpt-4o-mini', 'o3-mini']
  if (host.includes('moonshot') || host.includes('kimi')) return ['kimi-k2-turbo-preview', 'kimi-k2-0711-preview']
  if (host.includes('bigmodel') || host.includes('zhipu')) return ['glm-4.5', 'glm-4.5-air']
  if (host.includes('x.ai')) return ['grok-4', 'grok-3-mini']
  if (host.includes('mistral')) return ['mistral-large-latest', 'codestral-latest']
  if (host.includes('openrouter')) return ['openai/gpt-4o', 'anthropic/claude-sonnet-4', 'deepseek/deepseek-r1']
  if (host.includes('siliconflow')) return ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen3-235B']
  if (host.includes('localhost') || host.includes('127.0.0.1')) return ['llama3.3', 'qwen2.5-coder']
  if (protocol === 'anthropic-messages') return ['claude-sonnet-4', 'claude-haiku-4']
  if (protocol === 'google-generative-ai') return ['gemini-2.5-pro', 'gemini-2.5-flash']
  return ['mock-model-a', 'mock-model-b']
}

/** Quickly validate Base URL, protocol, API key and (optionally) one model against a new provider (mock). */
export function quickTestProvider(rawBody: unknown): {
  ok: boolean
  protocolOk: boolean
  keyOk: boolean
  modelOk: boolean
  protocol: string
  protocolLabel: string
  model: string
  latencyMs: number
  detail: string
} {
  const body = asRecord(rawBody)
  const baseUrl = str(body.baseUrl).trim()
  const protocol = str(body.protocol) || detectProtocolForUrl(baseUrl)
  const apiKey = str(body.apiKey).trim()
  let model = str(body.model).trim()
  let urlValid = false
  try {
    const parsed = new URL(baseUrl)
    urlValid = parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    urlValid = false
  }
  const protocolOk = urlValid && PROTOCOL_LABELS[protocol] !== undefined
  const keyOk = apiKey !== '' && !apiKey.toLowerCase().includes('invalid')
  const candidates = mockModelsForUrl(baseUrl, protocol)
  if (model === '') model = candidates[0] ?? 'mock-model-a'
  const modelOk = protocolOk && keyOk && !model.toLowerCase().includes('invalid')
  const ok = protocolOk && keyOk && modelOk
  const detail = !protocolOk
    ? 'Base URL 或协议无效，无法连接上游服务'
    : !keyOk
      ? 'API Key 无效或未填写'
      : !modelOk
        ? `模型「${model}」不可用`
        : `协议、API Key 与模型「${model}」验证通过`
  return {
    ok,
    protocolOk,
    keyOk,
    modelOk,
    protocol,
    protocolLabel: PROTOCOL_LABELS[protocol] ?? protocol,
    model,
    latencyMs: ok ? 268 : 0,
    detail
  }
}

/** Discover the latest model list from a Base URL + protocol + API key (mock). */
export function discoverProviderModels(rawBody: unknown): {
  items: Array<{ id: string; name: string }>
  protocol: string
  protocolLabel: string
  detail: string
} {
  const body = asRecord(rawBody)
  const baseUrl = str(body.baseUrl).trim()
  if (baseUrl === '') mockValidation('baseUrl', 'Base URL is required')
  const protocol = str(body.protocol) || detectProtocolForUrl(baseUrl)
  const apiKey = str(body.apiKey).trim()
  if (apiKey !== '' && apiKey.toLowerCase().includes('invalid')) {
    mockValidation('apiKey', 'API Key 无效，无法获取模型列表')
  }
  const items = mockModelsForUrl(baseUrl, protocol).map((id) => ({ id, name: id }))
  return {
    items,
    protocol,
    protocolLabel: PROTOCOL_LABELS[protocol] ?? protocol,
    detail: `已从 ${hostOf(baseUrl)} 获取 ${items.length} 个模型`
  }
}

/** Resolve a built-in provider icon from the Base URL (mock favicon lookup). */
export function fetchProviderIcon(rawBody: unknown): { icon: string; label: string; host: string; detail: string } {
  const body = asRecord(rawBody)
  const baseUrl = str(body.baseUrl).trim()
  if (baseUrl === '') mockValidation('baseUrl', 'Base URL is required')
  const host = hostOf(baseUrl)
  const icon =
    ICONS[host.split('.')[0] ?? ''] ??
    (host.includes('anthropic')
      ? 'sparkles'
      : host.includes('google') || host.includes('gemini')
        ? 'globe'
        : host.includes('deepseek')
          ? 'brain'
          : host.includes('moonshot') || host.includes('kimi')
            ? 'moon'
            : host.includes('x.ai')
              ? 'rocket'
              : host.includes('openrouter') || host.includes('siliconflow')
                ? 'layers'
                : host.includes('localhost') || host.includes('127.0.0.1')
                  ? 'terminal'
                  : 'sparkles')
  return {
    icon,
    label: host,
    host,
    detail: `已从 ${host} 获取图标`
  }
}

/** Check whether a single model ID is usable for the provider (mock). */
export function checkProviderModel(
  store: MockStore,
  code: string,
  rawBody: unknown
): { id: string; ok: boolean; latencyMs: number; detail: string } {
  const record = store.state.providers.find((item) => item.code === code)
  if (!record) mockNotFound(`Provider ${code}`)
  const body = asRecord(rawBody)
  const modelId = requireString(body, 'modelId')
  const configured = record.keyStatus === 'configured'
  const lower = modelId.toLowerCase()
  const ok = configured && record.status === 'enabled' && !lower.includes('invalid')
  const detail = !configured
    ? '未配置或未启用密钥'
    : record.status !== 'enabled'
      ? '供应商已停用'
      : lower.includes('invalid')
        ? `模型「${modelId}」不可用`
        : `模型「${modelId}」测试通过`
  return { id: modelId, ok, latencyMs: ok ? 236 + (modelId.length % 7) * 23 : 0, detail }
}
