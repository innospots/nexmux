import type { RouteListResult, RouteModelRowVo, RouteRecord } from '../domain/vo/route.vo.js'
import type { ModelRecord } from '../../model/domain/vo/model.vo.js'
import type { MockStore } from '../../mock/store.js'
import { includesText, splitList } from '../../shared/query.js'
import type { ChipFilterItem } from '../../shared/domain/vo/common.vo.js'

const TYPE_LABELS: Record<string, string> = {
  single: '单模型',
  pool: '多模型池',
  conditional: '条件路由'
}
const STRATEGY_LABELS: Record<string, string> = {
  FIXED: '固定',
  WEIGHTED: '按权重',
  ROUND_ROBIN: '轮流',
  PRIORITY: '按顺序',
  HASH: '哈希',
  RANDOM: '随机',
  quota_first: '额度优先',
  sequential: '按顺序',
  use_then_switch: '用完再换',
  use_until_expire: '到期前逐个用完',
  round_robin: '轮流',
  least_used: '用量少的优先',
  expire_first: '到期前用完',
  free_first: '免费优先',
  speed_first: '速度优先',
  cheapest_first: '最便宜优先',
  free_expire_first: '免费额度先到期先用',
  free_then_cheapest: '先免费，再最便宜',
  small_context_first: '小上下文优先',
  weighted: '按权重',
  manual: '手动'
}
const STATUS_LABELS: Record<RouteRecord['status'], string> = {
  enabled: '启用',
  disabled: '停用',
  draft: '草稿'
}

export function routeTypeOf(models: RouteModelRowVo[]): { type: string; typeLabel: string } {
  const type = models.length > 1 ? 'pool' : 'single'
  return { type, typeLabel: TYPE_LABELS[type] ?? type }
}

export function toRouteRecord(record: RouteRecord): RouteRecord {
  const enabledModels = record.models.filter((model) => model.status === 'enabled')
  const weightTotal = record.models.reduce((sum, model) => sum + (model.weight || 0), 0)
  const strategyLabel = record.groupConfig?.strategyLabel || STRATEGY_LABELS[record.strategy] || record.strategy
  return {
    ...record,
    remark: record.groupConfig?.remark ?? record.remark ?? record.description,
    statusLabel: STATUS_LABELS[record.status],
    strategyLabel,
    strategySummary: `${strategyLabel} (${record.strategy})`,
    entrySummary: `${record.path} · ${record.protocol}`,
    policySummary: `${record.models.length} 成员 · ${strategyLabel}`,
    enabledModelCount: enabledModels.length,
    weightTotal
  }
}

export function toRouteListResult(store: MockStore, query: Record<string, unknown>): RouteListResult {
  const all = store.state.routes.map(toRouteRecord)
  const status = typeof query.status === 'string' && query.status !== '' ? query.status : 'all'
  const type = typeof query.type === 'string' && query.type !== '' ? query.type : 'all'
  const tags = splitList(query.tags)
  const model = typeof query.model === 'string' ? query.model.trim() : ''
  const keyword = typeof query.keyword === 'string' ? query.keyword.trim() : ''

  const filtered = all.filter((item) => {
    if (status !== 'all' && item.status !== status) return false
    if (type !== 'all' && item.type !== type) return false
    if (tags.length > 0 && !tags.every((tag) => item.tags.includes(tag))) return false
    if (model !== '' && !item.models.some((candidate) => candidate.modelCode === model)) return false
    if (
      keyword !== '' &&
      !includesText(
        [
          item.name,
          item.code,
          item.alias,
          item.typeLabel,
          item.strategyLabel,
          ...item.models.flatMap((candidate) => [candidate.modelCode, candidate.modelName])
        ],
        keyword
      )
    ) {
      return false
    }
    return true
  })

  const enabled = all.filter((item) => item.status === 'enabled').length
  const disabled = all.filter((item) => item.status === 'disabled').length
  const draft = all.filter((item) => item.status === 'draft').length
  const typeCounts = new Map<string, { enabled: number; total: number }>()
  for (const item of all) {
    const current = typeCounts.get(item.type) ?? { enabled: 0, total: 0 }
    current.total += 1
    if (item.status === 'enabled') current.enabled += 1
    typeCounts.set(item.type, current)
  }
  const tagCounts = new Map<string, number>()
  for (const item of all) {
    for (const tag of item.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
  }
  const typeFilters: ChipFilterItem[] = [
    { value: 'all', text: `全部 ${all.length}` },
    ...['single', 'pool', 'conditional'].map((value) => {
      const counts = typeCounts.get(value) ?? { enabled: 0, total: 0 }
      return { value, text: `${TYPE_LABELS[value] ?? value} ${counts.enabled}/${counts.total}` }
    })
  ]
  const tagFilters: ChipFilterItem[] = [
    { value: 'all', text: `全部 ${all.length}` },
    ...[...tagCounts.entries()].map(([value, count]) => ({ value, text: `${value} ${count}` }))
  ]
  return {
    items: filtered,
    total: filtered.length,
    counts: {
      all: { enabled, total: all.length },
      status: { enabled, disabled, draft },
      types: Object.fromEntries(typeCounts),
      tags: Object.fromEntries(tagCounts)
    },
    filters: {
      status: [
        { value: 'all', text: `全部 ${enabled}/${all.length}` },
        { value: 'enabled', text: `已启用 ${enabled}` },
        { value: 'disabled', text: `已停用 ${disabled}` },
        { value: 'draft', text: `草稿 ${draft}` }
      ],
      type: typeFilters,
      tags: tagFilters
    }
  }
}

/** Build route model rows from submitted candidates and current models. */
export function buildCandidateRows(store: MockStore, rawCandidates: unknown): RouteModelRowVo[] {
  if (!Array.isArray(rawCandidates)) return []
  return rawCandidates.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return []
    const candidate = entry as Record<string, unknown>
    const modelCode = typeof candidate.modelCode === 'string' ? candidate.modelCode : typeof candidate.model === 'string' ? candidate.model : ''
    if (modelCode === '') return []
    const model = store.state.models.find(
      (item: ModelRecord) => item.code === modelCode || item.code === modelCode.replace(/\//g, '~')
    )
    const status = candidate.status === 'disabled' || candidate.status === 'OFFLINE' ? 'disabled' : 'enabled'
    return [
      {
        modelCode: model?.code ?? modelCode.replace(/\//g, '~'),
        modelName: typeof candidate.modelName === 'string' && candidate.modelName !== '' ? candidate.modelName : (model?.name ?? modelCode),
        providerSummary: model ? `${model.providerName} · ${model.primaryUpstreamId}` : (typeof candidate.providerSummary === 'string' ? candidate.providerSummary : ''),
        weight: typeof candidate.weight === 'number' ? candidate.weight : Number(candidate.weight ?? 100) || 100,
        priority: typeof candidate.priority === 'string' && candidate.priority !== '' ? candidate.priority : 'P0',
        costRate: typeof candidate.costRate === 'number' ? candidate.costRate : null,
        billingRate: typeof candidate.billingRate === 'number' ? candidate.billingRate : null,
        status: status as 'enabled' | 'disabled'
      }
    ]
  })
}
