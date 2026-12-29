import type { CallLogListResult, CallLogRecord, CostListResult, CostRecord, RequestLogModelOptionsVo } from '../domain/vo/ops.vo.js'
import type { SelectOption } from '../../shared/domain/vo/common.vo.js'
import type { MockStore } from '../../mock/store.js'
import { includesText, splitList } from '../../shared/query.js'

function isAll(value: string): boolean {
  return value === '' || value === 'all' || value === 'ALL'
}

export function filterCallLogs(store: MockStore, query: Record<string, unknown>): CallLogListResult {
  const status = typeof query.status === 'string' ? query.status : 'all'
  const model = typeof query.model === 'string' ? query.model : 'all'
  const provider = typeof query.provider === 'string' ? query.provider : 'all'
  const protocol = typeof query.protocol === 'string' ? query.protocol : 'all'
  const routeGroup = typeof query.routeGroup === 'string' ? query.routeGroup : 'all'
  const email = typeof query.email === 'string' ? query.email.trim() : ''
  const appKey = typeof query.appKey === 'string' ? query.appKey.trim() : ''
  const items = store.state.callLogs.filter((log) => {
    if (!isAll(status) && log.status !== status.toLowerCase()) return false
    if (!isAll(model) && log.modelCode !== model) return false
    if (!isAll(provider) && log.providerCode !== provider) return false
    if (!isAll(protocol) && log.protocol !== protocol) return false
    if (!isAll(routeGroup) && log.routeGroup !== routeGroup) return false
    if (email !== '' && !includesText([log.userEmail], email)) return false
    if (appKey !== '' && !includesText([log.appKeyId, log.clientName], appKey)) return false
    return true
  })
  return {
    items: items satisfies CallLogRecord[],
    total: items.length,
    filteredText: `共 ${items.length} 条日志`
  }
}

export function requestLogModelOptions(store: MockStore): RequestLogModelOptionsVo {
  const models = new Map<string, SelectOption>()
  const providers = new Map<string, SelectOption>()
  for (const log of store.state.callLogs) {
    if (log.modelCode !== '' && !models.has(log.modelCode)) {
      models.set(log.modelCode, { value: log.modelCode, label: `${log.modelName}（${log.modelCode}）` })
    }
    if (log.providerCode !== '' && !providers.has(log.providerCode)) {
      providers.set(log.providerCode, { value: log.providerCode, label: log.providerName })
    }
  }
  return { items: [...models.values()], providers: [...providers.values()] }
}

export function filterCosts(store: MockStore, query: Record<string, unknown>): CostListResult {
  const application = typeof query.application === 'string' ? query.application.trim() : ''
  const appKey = typeof query.appKey === 'string' ? query.appKey.trim() : ''
  const alias = typeof query.alias === 'string' ? query.alias.trim() : ''
  const model = typeof query.model === 'string' && !isAll(query.model) ? query.model : ''
  const provider = typeof query.provider === 'string' && !isAll(query.provider) ? query.provider : ''
  const modelFilter = splitList(model)
  const providerFilter = splitList(provider)
  const items = store.state.costs.filter((cost) => {
    if (application !== '' && !includesText([cost.application], application)) return false
    if (appKey !== '' && !includesText([cost.appKeyId, cost.clientName], appKey)) return false
    if (alias !== '' && !includesText([cost.alias], alias)) return false
    if (modelFilter.length > 0 && !modelFilter.some((item) => cost.modelName.toLowerCase().includes(item.toLowerCase()))) return false
    if (providerFilter.length > 0 && !providerFilter.some((item) => cost.providerName.toLowerCase().includes(item.toLowerCase()))) return false
    return true
  })
  return { items: items satisfies CostRecord[], total: items.length }
}
