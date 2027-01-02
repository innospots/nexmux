import type {
  ProviderCredentialView,
  ProviderModel,
  ProviderModelView,
  RouteModel
} from '@nexmux/nm-core'
import { asRecord, includesText, paginate, splitList, str } from '../../shared/query.js'
import type { ChipFilterItem, LastTestVo } from '../../shared/domain/vo/common.vo.js'
import {
  DEFAULT_PROVIDER_ADVANCED,
  formatTimeMultipliers
} from '../domain/constant/provider-advanced.js'
import type {
  ProviderListResult,
  ProviderModelChipVo,
  ProviderModelsViewResult,
  ProviderModelSettingsVo,
  ProviderModelRowVo,
  ProviderRecord
} from '../domain/vo/provider.vo.js'

function metaOf(model: ProviderModel): Record<string, unknown> {
  return (model.advanced ?? {}) as Record<string, unknown>
}

function lastTestOf(model: ProviderModel): LastTestVo | null {
  const raw = metaOf(model).lastTest
  if (raw === null || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  return typeof row.detail === 'string'
    ? { ok: row.ok === true, detail: row.detail, time: str(row.time) }
    : null
}

/** Compose the advanced settings object returned by provider endpoints. */
export function providerAdvancedOf(model: ProviderModel): Record<string, unknown> {
  return { ...DEFAULT_PROVIDER_ADVANCED, ...metaOf(model) }
}

export function credentialMaskedKey(model: ProviderModel, credentials: ProviderCredentialView[]): string {
  const advanced = providerAdvancedOf(model)
  const keyItems = Array.isArray(advanced.keyItems) ? advanced.keyItems : []
  if (keyItems.length > 0) {
    const enabled = keyItems.filter(
      (item) => item !== null && typeof item === 'object' && (item as Record<string, unknown>).enabled !== false
    ).length
    return enabled === 0
      ? `•••••••• (0/${keyItems.length} 个密钥生效)`
      : `•••••••• (${enabled}/${keyItems.length} 个密钥生效)`
  }
  if (model.keyStatus === 'configured') {
    if (credentials.length > 0) {
      const enabled = credentials.filter((item) => item.status === 'ENABLED').length
      return `•••••••• (${enabled}/${credentials.length} 个密钥生效)`
    }
    return '••••••••'
  }
  return '待配置'
}

function modelRowsOf(models: ProviderModelView[], routes: RouteModel[]): ProviderModelRowVo[] {
  return models.map((model) => {
    const config = asRecord(model.config)
    const routeCount = routes.filter((route) =>
      (route.config?.members ?? []).some((member) => member.providerModelId === model.providerModelId)
    ).length
    return {
      code: `${model.providerId}:${model.upstreamModelId}`,
      name: model.displayName ?? model.upstreamModelId,
      type: str(config.modelType) || 'LLM',
      providerModelId: model.providerModelId,
      pricing: model.costPriceBookCode ?? '未定价',
      status: model.enabled ? 'ONLINE' : 'OFFLINE',
      routes: routeCount
    }
  })
}

/** Compose a transport-safe ProviderRecord from DB-backed models. */
export function toProviderRecord(
  model: ProviderModel,
  models: ProviderModelView[],
  credentials: ProviderCredentialView[],
  routes: RouteModel[]
): ProviderRecord {
  const relatedRoutes = routes.filter((route) => {
    const config = route.config
    return (config?.members ?? []).some((member) =>
      models.some((item) => item.providerModelId === member.providerModelId)
    )
  })
  const enabledRoutes = relatedRoutes.filter((route) => route.status === 'ENABLED').length
  const enabledModels = models.filter((item) => item.enabled)
  const available = model.status === 'ENABLED' && model.keyStatus === 'configured'
  const advanced = providerAdvancedOf(model)
  const meta = metaOf(model)
  const record: ProviderRecord = {
    code: model.code,
    name: model.name,
    displayName: model.name,
    icon: model.icon ?? str(meta.icon) ?? 'sparkles',
    providerType: str(meta.providerType) || model.category || 'COMMERCIAL',
    protocol: model.protocol,
    family: str(meta.family) || model.code,
    status: model.status === 'DISABLED' ? 'disabled' : 'enabled',
    keyStatus: model.keyStatus === 'none' || model.keyStatus === 'configured' ? model.keyStatus : 'pending',
    baseUrl: model.baseUrl,
    region: str(meta.region),
    timeout: Number(meta.timeoutMs ?? meta.timeout ?? 60000) || 60000,
    proxy: str(advanced.proxyUrl),
    maskedKey: credentialMaskedKey(model, credentials),
    lastTest: lastTestOf(model),
    capabilities: splitList(meta.capabilities ?? 'text'),
    routes: { total: relatedRoutes.length, enabled: enabledRoutes },
    routeSummary:
      relatedRoutes.length === 0
        ? '未关联路由'
        : `${relatedRoutes.length} 条路由引用（${enabledRoutes} 启用）`,
    models: modelRowsOf(models, routes),
    modelCount: models.length,
    enabledModelCount: enabledModels.length,
    available,
    availableModelCount: available ? enabledModels.length : 0,
    description: model.description ?? '',
    capabilityExtension: str(meta.capabilityExtension),
    advanced,
    timeMultipliersText: formatTimeMultipliers(advanced.timeMultipliers),
    createdAt: model.createdAt,
    updatedAt: model.updatedAt,
    operator: model.updatedBy
  }
  if (typeof meta.lastSecretRotatedAt === 'string') record.secretLastRotatedAt = meta.lastSecretRotatedAt
  return record
}

/** Build provider list result with server-side filters, counts and chips. */
export function toProviderListResult(
  all: ProviderRecord[],
  query: Record<string, unknown>
): ProviderListResult & { page: number; pageSize: number } {
  const keyword = str(query.keyword).trim()
  const statusFilter = str(query.status) || 'all'
  const types = splitList(query.types).map((value) => value.toLowerCase())
  const filtered = all.filter((item) => {
    if (statusFilter === 'enabled' && item.status !== 'enabled') return false
    if (statusFilter === 'disabled' && item.status !== 'disabled') return false
    if (statusFilter === 'pending' && item.keyStatus !== 'pending') return false
    if (statusFilter === 'none' && item.keyStatus !== 'none') return false
    if (types.length > 0 && !types.includes(item.family.toLowerCase())) return false
    return includesText([item.name, item.code, item.baseUrl, ...item.capabilities], keyword)
  })
  const page = paginate(filtered, query, 20)
  const counts = providerCounts(all)
  return {
    items: page.items,
    total: filtered.length,
    page: page.page,
    pageSize: page.pageSize,
    counts,
    filters: providerFilters(all, counts)
  }
}

function providerCounts(all: ProviderRecord[]): ProviderListResult['counts'] {
  const enabled = all.filter((item) => item.status === 'enabled').length
  const pending = all.filter((item) => item.keyStatus === 'pending').length
  const none = all.filter((item) => item.keyStatus === 'none').length
  const types: Record<string, { enabled: number; total: number }> = {}
  for (const item of all) {
    const current = types[item.family] ?? { enabled: 0, total: 0 }
    current.total += 1
    if (item.status === 'enabled') current.enabled += 1
    types[item.family] = current
  }
  return {
    all: { enabled, total: all.length },
    status: { enabled, disabled: all.length - enabled, pending, none },
    types
  }
}

function providerFilters(all: ProviderRecord[], counts: ProviderListResult['counts']): ProviderListResult['filters'] {
  const typeFilters: ChipFilterItem[] = Object.entries(counts.types)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([family, count]) => ({ value: family, text: `${family} ${count.enabled}/${count.total}` }))
  return {
    status: [
      { value: 'all', text: `全部 ${all.length}` },
      { value: 'enabled', text: `已启用 ${counts.status.enabled ?? 0}` },
      { value: 'disabled', text: `已停用 ${counts.status.disabled ?? 0}` },
      { value: 'pending', text: `待填密钥 ${counts.status.pending ?? 0}` },
      { value: 'none', text: `无密钥 ${counts.status.none ?? 0}` }
    ],
    types: typeFilters
  }
}

export function modelSeriesOf(id: string): string {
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

export function contextLabelOf(contextWindow: number): string {
  if (contextWindow >= 1_000_000) return `${Math.round(contextWindow / 1_000_000)}M`
  if (contextWindow >= 1000) return `${Math.round(contextWindow / 1000)}K`
  return String(contextWindow)
}

export function toProviderModelChip(
  model: ProviderModelView,
  providerCode: string,
  settings: ProviderModelSettingsVo | undefined,
  selected: boolean
): ProviderModelChipVo {
  const upstream = model.upstreamModelId
  const config = asRecord(model.config)
  const tags = Array.isArray(config.tags) ? config.tags.map(String) : splitList(config.tags ?? '')
  return {
    id: upstream,
    code: `${providerCode}~${upstream}`,
    name: model.displayName ?? upstream,
    series: model.series ?? modelSeriesOf(upstream),
    contextLabel: contextLabelOf(model.contextWindow ?? 128000),
    status: model.enabled ? 'enabled' : 'disabled',
    selected: selected && model.enabled,
    enabled: model.enabled,
    latest: false,
    isFree: tags.includes('free'),
    isNew: tags.includes('new'),
    isLimited: tags.includes('limited'),
    pricing: model.costPriceBookCode ?? '未定价',
    configured: settings !== undefined,
    ...(settings !== undefined ? { settings } : {})
  }
}

/** Build the grouped provider model catalog view. */
export function buildModelsView(
  providerCode: string,
  modelViews: ProviderModelView[],
  advanced: Record<string, unknown>,
  query: Record<string, unknown>
): ProviderModelsViewResult {
  const selectedIds = Array.isArray(advanced.selectedModelIds) ? advanced.selectedModelIds.map(String) : []
  const hasSelection = selectedIds.length > 0
  const storedSettings = (advanced.modelSettings ?? {}) as Record<string, ProviderModelSettingsVo>
  const rows = modelViews.map((model) =>
    toProviderModelChip(
      model,
      providerCode,
      storedSettings[model.upstreamModelId],
      hasSelection ? selectedIds.includes(model.upstreamModelId) : model.enabled
    )
  )
  const seen = new Set<string>()
  for (const row of rows) {
    if (!seen.has(row.series)) {
      row.latest = true
      seen.add(row.series)
    }
  }
  const filter = str(query.filter) || 'all'
  const keyword = str(query.keyword).trim().toLowerCase()
  const filtered = rows.filter((row) => {
    const matchFilter =
      filter === 'selected' ? row.selected : filter === 'latest' ? row.latest : filter === 'free' ? row.isFree : true
    const matchKeyword =
      keyword === '' || [row.id, row.name, row.series].some((value) => value.toLowerCase().includes(keyword))
    return matchFilter && matchKeyword
  })
  const groups = new Map<string, { key: string; label: string; models: ProviderModelChipVo[] }>()
  for (const row of filtered) {
    const group = groups.get(row.series) ?? { key: row.series, label: row.series, models: [] }
    group.models.push(row)
    groups.set(row.series, group)
  }
  return {
    providerCode,
    filters: [
      { value: 'all', text: `全部 ${rows.length}` },
      { value: 'selected', text: `已选择 ${rows.filter((row) => row.selected).length}` }
    ],
    groups: [...groups.values()],
    total: rows.length,
    filteredTotal: filtered.length,
    selectedCount: rows.filter((row) => row.selected).length,
    availableCount: rows.filter((row) => row.enabled).length,
    activeFilter: filter,
    keyword,
    lastPulledAt: str(advanced.lastPulledAt),
    cached: false,
    cacheFetchedAt: '',
    cacheTtlSeconds: 300,
    ttlSeconds: 300
  }
}

export function parseProviderModelSettings(input: Record<string, unknown>): ProviderModelSettingsVo {
  const rawHeaders = Array.isArray(input.headers) ? input.headers : []
  const headers = rawHeaders
    .map((item) => (item !== null && typeof item === 'object' ? (item as Record<string, unknown>) : {}))
    .map((item) => ({ key: str(item.key).trim(), value: str(item.value).trim() }))
    .filter((item) => item.key !== '')
  const levels = Array.isArray(input.thinkingLevels) ? input.thinkingLevels.map(String).filter(Boolean) : []
  return {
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
}

export function contextWindowFromLabel(label: string): number | undefined {
  const normalized = label.trim().toLowerCase()
  if (normalized === '128k') return 128000
  if (normalized === '200k') return 200000
  if (normalized === '1m') return 1000000
  const match = /^(\d+(?:\.\d+)?)(k|m)$/.exec(normalized)
  if (!match) return undefined
  const amount = Number(match[1])
  return match[2] === 'm' ? Math.round(amount * 1_000_000) : Math.round(amount * 1000)
}
