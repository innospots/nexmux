import type { ModelRecord } from '../../model/domain/vo/model.vo.js'
import type { ProviderListResult, ProviderModelRowVo, ProviderRecord } from '../domain/vo/provider.vo.js'
import type { MockStore } from '../../mock/store.js'
import { includesText, splitList } from '../../shared/query.js'
import type { ChipFilterItem } from '../../shared/domain/vo/common.vo.js'

function providerModels(store: MockStore, providerCode: string): ProviderModelRowVo[] {
  return store.state.models
    .filter((model) => model.providerCode === providerCode)
    .map((model: ModelRecord) => ({
      code: model.code,
      name: model.name,
      type: model.type,
      providerModelId: model.primaryUpstreamId,
      pricing: model.pricingSummary,
      status: model.status === 'enabled' ? 'ONLINE' : 'OFFLINE',
      routes: model.routes.total
    }))
}

/** Default advanced settings shared by every mock provider (hidden/collapsed in edit form). */
export const DEFAULT_PROVIDER_ADVANCED: Record<string, unknown> = {
  keyItems: [],
  keyStrategy: 'round_robin',
  selectedModelIds: [],
  lastPulledAt: '',
  modelSettings: {},
  contextWindow: '128k',
  maxOutput: '32k',
  maxImagesPerRequest: '8',
  imageSize: 'origin',
  compressionThreshold: '500k',
  firstTokenTimeoutMs: '',
  errorHandler: 'gateway',
  streaming: 'default',
  temperature: '0.7',
  topP: '0.95',
  maxTokensParam: '4096',
  reasoningEffort: '—',
  routeStrategy: 'weighted',
  failoverEnabled: true,
  retryCount: 0,
  retryStatusCodes: '',
  pausePolicy: 'quota_or_ratelimit',
  pauseDuration: 'provider',
  alternateUrls: '',
  connectTo: '',
  maxConcurrent: '不限制',
  maxAccount: '不限制',
  maxRpm: '不限制',
  maxSessions: '不限制',
  queueLimit: '不限',
  queueWait: '一直等',
  priceMultiplier: '1',
  rechargeDiscount: '0.01',
  billingMode: 'auto',
  timeMultipliers: [],
  freeForMe: false,
  balanceMethod: 'GET',
  balanceUrl: '',
  balanceField: 'data.balance',
  balanceInterval: '1m',
  quotaGroups: '',
  accountBalanceToken: '',
  headers: '',
  extraBody: '',
  passResponseHeaders: '',
  passRequestHeaders: '',
  proxyMode: 'global',
  proxyUrl: '',
  userAgentForProvider: true,
  privacyMasking: false
}

/** Derive dynamic model/route references for one provider. */
export function toProviderRecord(record: ProviderRecord, store: MockStore): ProviderRecord {
  const models = providerModels(store, record.code)
  const relatedRoutes = store.state.routes.filter((route) =>
    route.models.some((item) => item.modelCode.startsWith(`${record.code}~`))
  )
  const enabledRoutes = relatedRoutes.filter((route) => route.status === 'enabled').length
  const enabledModels = models.filter((model) => model.status === 'ONLINE')
  const available =
    record.status === 'enabled' &&
    record.keyStatus === 'configured' &&
    (record.lastTest === null || record.lastTest.ok !== false)
  const advanced: Record<string, unknown> = { ...DEFAULT_PROVIDER_ADVANCED, ...(record.advanced ?? {}) }
  return {
    ...record,
    models,
    modelCount: models.length,
    enabledModelCount: enabledModels.length,
    available,
    availableModelCount: available ? enabledModels.length : 0,
    advanced,
    timeMultipliersText: formatTimeMultipliers(advanced.timeMultipliers),
    routes: { total: relatedRoutes.length, enabled: enabledRoutes },
    routeSummary:
      relatedRoutes.length === 0
        ? '未关联路由'
        : `${relatedRoutes.length} 条路由引用（${enabledRoutes} 启用）`
  }
}

const DAY_LABELS: Record<string, string> = {
  mon: '周一',
  tue: '周二',
  wed: '周三',
  thu: '周四',
  fri: '周五',
  sat: '周六',
  sun: '周日'
}

function formatTimeMultipliers(raw: unknown): string {
  if (!Array.isArray(raw) || raw.length === 0) return ''
  const parts: string[] = []
  for (const item of raw) {
    if (item === null || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const days = Array.isArray(row.days)
      ? row.days.map((day) => DAY_LABELS[String(day)] ?? String(day)).join('、')
      : ''
    const period = `${days === '' ? '每天' : days} ${String(row.start ?? '')}-${String(row.end ?? '')}`
    const rate = `×${String(row.rate ?? '1')}`
    const scope = row.scope === 'models' && Array.isArray(row.modelIds) && row.modelIds.length > 0
      ? `指定模型（${row.modelIds.map(String).join('、')}）`
      : '整体'
    parts.push(`${period} ${rate} · ${scope}`)
  }
  return parts.join('；')
}

/** Derive provider list result with server-side filters, counts and chips. */
export function toProviderListResult(store: MockStore, query: Record<string, unknown>): ProviderListResult {
  const all = store.state.providers.map((item) => toProviderRecord(item, store))
  const keyword = typeof query.keyword === 'string' ? query.keyword.trim() : ''
  const statusFilter = typeof query.status === 'string' && query.status !== '' ? query.status : 'all'
  const typesFilter = splitList(query.types).map((value) => value.toLowerCase())

  const filtered = all.filter((item) => {
    if (statusFilter === 'enabled' && item.status !== 'enabled') return false
    if (statusFilter === 'disabled' && item.status !== 'disabled') return false
    if (statusFilter === 'pending' && item.keyStatus !== 'pending') return false
    if (statusFilter === 'none' && item.keyStatus !== 'none') return false
    if (typesFilter.length > 0 && !typesFilter.includes(item.family.toLowerCase())) return false
    return includesText([item.name, item.displayName, item.code, item.baseUrl, ...item.capabilities], keyword)
  })

  const enabled = all.filter((item) => item.status === 'enabled').length
  const types = new Map<string, { enabled: number; total: number }>()
  for (const item of all) {
    const current = types.get(item.family) ?? { enabled: 0, total: 0 }
    current.total += 1
    if (item.status === 'enabled') current.enabled += 1
    types.set(item.family, current)
  }
  const familyItems: ChipFilterItem[] = [...types.entries()]
    .sort((left, right) => right[1].total - left[1].total || left[0].localeCompare(right[0]))
    .map(([family, count]) => ({
      value: family,
      text: `${family} ${count.enabled}/${count.total}`,
      dot: family === 'openai' ? '#3b82f6' : family === 'anthropic' ? '#f97316' : family === 'deepseek' ? '#6366f1' : '#64748b'
    }))

  const pending = all.filter((item) => item.keyStatus === 'pending').length
  const none = all.filter((item) => item.keyStatus === 'none').length
  const disabled = all.length - enabled
  return {
    items: filtered,
    total: filtered.length,
    counts: {
      all: { enabled, total: all.length },
      status: { enabled, disabled, pending, none },
      types: Object.fromEntries(types)
    },
    filters: {
      status: [
        { value: 'all', text: `全部 ${all.length}` },
        { value: 'enabled', text: `已启用 ${enabled}`, dot: '#22c55e' },
        { value: 'disabled', text: `已停用 ${disabled}`, dot: '#94a3b8' },
        { value: 'pending', text: `待填密钥 ${pending}`, dot: '#f59e0b' },
        { value: 'none', text: `无密钥 ${none}`, dot: '#ef4444' }
      ],
      types: familyItems
    }
  }
}
