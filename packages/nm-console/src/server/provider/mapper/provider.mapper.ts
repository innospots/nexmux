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

/** Derive dynamic model/route references for one provider. */
export function toProviderRecord(record: ProviderRecord, store: MockStore): ProviderRecord {
  const models = providerModels(store, record.code)
  const relatedRoutes = store.state.routes.filter((route) =>
    route.models.some((item) => item.modelCode.startsWith(`${record.code}~`))
  )
  const enabledRoutes = relatedRoutes.filter((route) => route.status === 'enabled').length
  return {
    ...record,
    models,
    modelCount: models.length,
    enabledModelCount: models.filter((model) => model.status === 'ONLINE').length,
    routes: { total: relatedRoutes.length, enabled: enabledRoutes },
    routeSummary:
      relatedRoutes.length === 0
        ? '未关联路由'
        : `${relatedRoutes.length} 条路由引用（${enabledRoutes} 启用）`
  }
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
