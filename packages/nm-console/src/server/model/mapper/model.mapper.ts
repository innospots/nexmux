import type { ModelListResult, ModelRecord } from '../domain/vo/model.vo.js'
import type { MockStore } from '../../mock/store.js'
import { includesText, splitList } from '../../shared/query.js'
import type { ChipFilterItem } from '../../shared/domain/vo/common.vo.js'

/** Recompute route refs from current mock routes. */
export function toModelRecord(record: ModelRecord, store: MockStore): ModelRecord {
  const routeRefs = store.state.routes
    .filter((route) => route.models.some((item) => item.modelCode === record.code))
    .map((route) => {
      const candidate = route.models.find((item) => item.modelCode === record.code)
      return {
        name: route.name,
        alias: route.alias,
        type: route.typeLabel,
        weight: candidate?.weight ?? 100,
        status: route.status === 'enabled' ? '启用' : route.status === 'draft' ? '草稿' : '停用',
        health: route.status === 'disabled' ? 'DEGRADED' : 'HEALTHY'
      }
    })
  const active = store.state.routes.filter(
    (route) => route.status === 'enabled' && route.models.some((item) => item.modelCode === record.code)
  ).length
  return {
    ...record,
    routes: { total: routeRefs.length, active },
    routeSummary: routeRefs.length === 0 ? '未关联路由' : `${routeRefs.length} 条路由引用（${active} 条活跃）`,
    routeRefs
  }
}

export function toModelListResult(store: MockStore, query: Record<string, unknown>): ModelListResult {
  const all = store.state.models.map((item) => toModelRecord(item, store))
  const keyword = typeof query.keyword === 'string' ? query.keyword.trim() : ''
  const typeFilter = typeof query.type === 'string' && query.type !== '' ? query.type : 'all'
  const providerFilter = splitList(query.providers)

  const filtered = all.filter((item) => {
    if (typeFilter !== 'all' && item.type.toLowerCase() !== typeFilter.toLowerCase()) return false
    if (providerFilter.length > 0 && !providerFilter.includes(item.providerCode)) return false
    return includesText([item.name, item.code, item.providerName, item.tagsText], keyword)
  })

  const typeCounts: Record<string, number> = {}
  for (const item of all) typeCounts[item.type] = (typeCounts[item.type] ?? 0) + 1
  const providerCounts: Record<string, number> = {}
  for (const item of all) providerCounts[item.providerCode] = (providerCounts[item.providerCode] ?? 0) + 1

  const typeFilters: ChipFilterItem[] = [
    { value: 'all', text: `全部 ${all.length}` },
    { value: 'LLM', text: `大语言模型 ${typeCounts.LLM ?? 0}` },
    { value: 'Embedding', text: `向量模型 ${typeCounts.Embedding ?? 0}` },
    { value: 'Image', text: `图像模型 ${typeCounts.Image ?? 0}` },
    { value: 'Audio', text: `语音模型 ${typeCounts.Audio ?? 0}` }
  ]
  const providerFilters: ChipFilterItem[] = [
    { value: 'all', text: `全部 ${all.length}` },
    ...store.state.providers
      .filter((provider) => providerCounts[provider.code] !== undefined)
      .map((provider) => ({
        value: provider.code,
        text: `${provider.displayName} ${providerCounts[provider.code] ?? 0}`,
        dot: provider.code === 'openai' ? '#3b82f6' : provider.code === 'anthropic' ? '#f97316' : '#64748b'
      }))
  ]
  return {
    items: filtered,
    total: filtered.length,
    counts: {
      all: { enabled: all.filter((item) => item.status === 'enabled').length, total: all.length },
      types: typeCounts,
      providers: providerCounts
    },
    filters: { type: typeFilters, providers: providerFilters }
  }
}
